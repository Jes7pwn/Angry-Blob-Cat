// nook.js
// ------------------------------------------------------------
// 🏠 The nook: a small 3D room in a see-through window on your desktop.
//
//   you click the jukebox ─► your character walks to it
//          │
//          ▼
//   the room sends ONE WORD: "music"          (that is all it can ask for)
//          │
//          ▼
//   this file looks the word up in OPENS ─► not on the list? nothing happens
//          │                             ─► service switched off? opens Settings
//          ▼
//   music window, chat window or Settings opens
//
// The room is a web page (src/nook/) on the same locked address as the 3D viewer
// (src/preview3d.js): no Node.js, no internet, no window.assistant. It reaches this
// file only through  abc3d://app/nook/<secret>/…  and the secret changes each time.
//
// Saved in  %APPDATA%\desktop-assistant\nook\
//   design.json   your rooms, colors and edges (design.json.bak = the one before)
//   files\        pictures, GIFs, videos and .glb models you added
//   templates\    guides to draw on (copied there when you press the button)
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, screen, shell } = require('electron');
const preview3d = require('./preview3d');
const { isInside } = require('./local/safepath');
const { writeWhole } = require('./secrets');

const PAGE = path.join(__dirname, 'nook');
const PANEL = 400;                          // width of the decorate panel next to the nook
const HEIGHT = { min: 520, max: 1600, normal: 760 };
const MAX_DESIGN = 1024 * 1024;
const MAX_FILE = 64 * 1024 * 1024;
const FILE_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', glb: 'model/gltf-binary', gltf: 'model/gltf+json'
};
const PAGE_TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  png: 'image/png', gif: 'image/gif', webp: 'image/webp', woff2: 'font/woff2'
};
// The app's own files that draw the cat, the skunk and your SVG design, so the nook shows the same one.
const APP_FILES = {
  'buddy.js': path.join(__dirname, 'renderer', 'buddy.js'),
  'buddy.css': path.join(__dirname, 'renderer', 'buddy.css'),
  'theme.js': path.join(__dirname, 'renderer', 'theme.js'),
  'purify.min.js': path.join(__dirname, '..', 'node_modules', 'dompurify', 'dist', 'purify.min.js')
};
const CHARACTER_TYPES = { ...FILE_TYPES, apng: 'image/apng', svg: 'image/svg+xml' };

// ---------- What each word opens ----------
//   service   must be switched on (⚙ Settings → Services), or Settings opens instead
//   settings  the Settings tab to show
//   run       one of the functions main.js hands over in configure({ run })
//   ask       opens the chat with this text ready in the box. You finish it and press Enter,
//             so nothing is sent by itself and Neko's Yes/No questions still appear.
const OPENS = {
  chat: { run: 'chat' },
  models: { settings: 'models' },
  music: { service: 'music', run: 'music' },
  mymusic: { service: 'localmusic', ask: 'Play from my own music: ' },
  memory: { service: 'obsidian', ask: 'Search my notes for ' },
  files: { service: 'pc', ask: 'Find in my files: ' },
  images: { service: 'images', ask: 'Draw ' },
  three: { service: 'preview3d', ask: 'Show me in 3D: ' },
  google: { service: 'google', ask: 'What is on my calendar and to-do list today?' },
  web: { service: 'web', ask: 'Search the web for ' },
  learn: { service: 'learn', ask: 'Quiz me with my flashcards.' },
  actions: { service: 'actions', settings: 'general' },
  agents: { service: 'agents', ask: 'Use your helpers to ' },
  rest: { run: 'rest' },
  code: { service: 'code', ask: 'Help me with this code: ' },
  github: { service: 'github', ask: 'Show my open GitHub issues and pull requests.' },
  system: { service: 'system', ask: 'How is my PC doing right now?' },
  settings: { settings: 'general' },
  none: {}
};

let ctx = { settings: null, icon: undefined, run: {}, character: () => ({ kind: 'neko' }), onChange: () => {}, labels: {} };
let win = null;
let secret = '';
let ratio = 0.57;       // window width ÷ height; the page sends the exact number for your frame
let spot = null;        // where the nook itself is (without the decorate panel)
let editing = false;
let side = 'right';     // which side of the nook the panel is on
let dragFrom = null;
let mood = { state: 'idle', music: false, asleep: false };

function configure(options) { ctx = { ...ctx, ...options }; }

const px = (v) => Math.round(Number(v)) || 0; // Electron refuses -0, NaN and decimals
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isOpen = () => !!win && !win.isDestroyed();
const prefs = () => ctx.settings.load().nook;
const home = () => path.join(app.getPath('userData'), 'nook');
const filesDir = () => path.join(home(), 'files');

// ---------- Opening features ----------

async function openFeature(word) {
  const what = Object.hasOwn(OPENS, String(word)) ? OPENS[word] : null;
  if (!what) return { ok: false, note: 'That isn\'t on the list of things I can open.' };
  if (what.service && !ctx.settings.load().services[what.service]) {
    ctx.run.settings('services');
    return { ok: false, note: `${ctx.labels[what.service] || what.service} is switched off. Turn it on in Settings, Services.` };
  }
  if (what.settings) ctx.run.settings(what.settings);
  if (what.ask) ctx.run.ask(what.ask);
  if (what.run) await ctx.run[what.run]();
  return { ok: true, note: '' };
}

// ---------- Your design and files ----------

function readDesign() {
  const file = path.join(home(), 'design.json');
  for (const f of [file, `${file}.bak`]) {
    try {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && typeof d === 'object' && !Array.isArray(d)) return d;
    } catch { /* missing or broken: try the backup */ }
  }
  return null;
}

function saveDesign(text) {
  const d = JSON.parse(text);
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not a design');
  const file = path.join(home(), 'design.json');
  if (readDesign()) { try { fs.copyFileSync(file, `${file}.bak`); } catch { /* no backup this time */ } }
  writeWhole(file, JSON.stringify(d));
}

// Files are saved as  <id>~<your name for it>.<type>, so the list needs no extra index.
const FILE_NAME = /^(f[a-z0-9]{6,24})~(.+)\.([a-z0-9]{3,4})$/;
function listFiles() {
  let names = [];
  try { names = fs.readdirSync(filesDir()); } catch { /* none yet */ }
  return names.map((n) => FILE_NAME.exec(n)).filter((m) => m && FILE_TYPES[m[3]])
    .map((m) => ({ id: m[1], name: `${m[2]}.${m[3]}`, type: FILE_TYPES[m[3]], file: path.join(filesDir(), m[0]) }));
}

function addFile(name, data) {
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  if (!FILE_TYPES[ext]) throw new Error(`I can use ${Object.keys(FILE_TYPES).join(', ')} files, not .${ext || '?'}`);
  if (data.length > MAX_FILE) throw new Error(`that file is ${Math.round(data.length / 1e6)} MB; the most is ${Math.round(MAX_FILE / 1e6)} MB`);
  const label = path.basename(String(name), path.extname(String(name))).replace(/[^\p{L}\p{N} ()_-]+/gu, '_').slice(0, 60) || 'file';
  const id = `f${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  writeWhole(path.join(filesDir(), `${id}~${label}.${ext}`), data);
  return id;
}

async function openTemplates() {
  const from = path.join(PAGE, 'templates');
  const to = path.join(home(), 'templates');
  fs.mkdirSync(to, { recursive: true });
  // One by one, with read + write: fs.cp can't read from inside the packed app file (asar).
  for (const name of fs.readdirSync(from)) fs.writeFileSync(path.join(to, name), fs.readFileSync(path.join(from, name)));
  await shell.openPath(to);
}

// ---------- The window's place and size ----------
//
//   normal                 decorating
//   ┌──────┐               ┌──────┬─────────┐
//   │ nook │               │ nook │  panel  │   no space on the right? the panel goes left
//   └──────┘               └──────┴─────────┘

function nookSize() {
  const height = px(clamp(Number(prefs().height) || HEIGHT.normal, HEIGHT.min, HEIGHT.max));
  return { width: px(height * ratio), height };
}

// Keep at least part of it on a screen (a monitor may have been unplugged).
function onScreen(b) {
  const { workArea: a } = screen.getDisplayMatching(b);
  return { ...b, x: px(clamp(b.x, a.x - b.width + 120, a.x + a.width - 120)), y: px(clamp(b.y, a.y, Math.max(a.y, a.y + a.height - 120))) };
}

function startSpot() {
  const { x, y } = prefs();
  const size = nookSize();
  if (Number.isFinite(x) && Number.isFinite(y)) return onScreen({ x, y, ...size });
  const { workArea: a } = screen.getPrimaryDisplay();
  return { x: px(a.x + a.width - size.width - 180), y: px(Math.max(a.y, a.y + a.height - size.height)), ...size };
}

// New size: the bottom middle stays where it is.
function resizeSpot() {
  const size = nookSize();
  spot = onScreen({ x: px(spot.x + (spot.width - size.width) / 2), y: px(spot.y + spot.height - size.height), ...size });
}

function layout() {
  if (!isOpen()) return;
  if (!editing) { win.setBounds({ ...spot }); return; }
  const { workArea: a } = screen.getDisplayMatching(spot);
  side = spot.x + spot.width + PANEL <= a.x + a.width || spot.x - PANEL < a.x ? 'right' : 'left';
  win.setBounds({ ...spot, x: px(spot.x - (side === 'left' ? PANEL : 0)), width: px(spot.width + PANEL) });
}

function savePlace() { ctx.settings.save({ nook: { x: px(spot.x), y: px(spot.y) } }); }

function moveWindow({ phase, dx, dy }) {
  if (phase === 'start') { dragFrom = { ...spot }; return; }
  if (!dragFrom) return;
  spot = { ...dragFrom, x: px(dragFrom.x + clamp(Number(dx) || 0, -20000, 20000)), y: px(dragFrom.y + clamp(Number(dy) || 0, -20000, 20000)) };
  if (phase === 'end') { dragFrom = null; spot = onScreen(spot); savePlace(); }
  layout();
}

// ---------- What the page may ask for ----------

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const none = (status) => new Response('', { status });

function pageHeaders(file) {
  const headers = { 'content-type': PAGE_TYPES[path.extname(file).slice(1)] || 'application/octet-stream' };
  if (!file.endsWith('.html')) return headers;
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(fs.readFileSync(file, 'utf8'));
  const hash = crypto.createHash('sha256').update(map[1]).digest('base64');
  headers['content-security-policy'] = [
    "default-src 'none'", `script-src 'self' 'sha256-${hash}'`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self' data: blob:", "base-uri 'none'", "form-action 'none'"
  ].join('; ');
  return headers;
}

const ASKS = {
  design: async (req) => {
    const text = await req.text();
    if (text.length > MAX_DESIGN) return none(413);
    saveDesign(text);
    return json({ ok: true });
  },
  file: async (req) => {
    const name = new URL(req.url).searchParams.get('name') || '';
    return json({ ok: true, id: addFile(name, Buffer.from(await req.arrayBuffer())) });
  },
  open: async (req) => json(await openFeature((await req.json()).word)),
  move: async (req) => { moveWindow(await req.json()); return json({ ok: true }); },
  // The page tells us how wide its frame is, so the window fits around it.
  fit: async (req) => {
    const next = clamp(Number((await req.json()).ratio) || ratio, 0.3, 1.2);
    if (Math.abs(next - ratio) > 0.001) { ratio = next; resizeSpot(); layout(); }
    return json({ ok: true });
  },
  size: async (req) => {
    const height = px(clamp(Number((await req.json()).height) || HEIGHT.normal, HEIGHT.min, HEIGHT.max));
    ctx.settings.save({ nook: { height } });
    resizeSpot(); savePlace(); layout();
    return json({ height });
  },
  edit: async (req) => { editing = !!(await req.json()).on; layout(); return json({ side }); },
  templates: async () => { await openTemplates(); return json({ ok: true }); },
  folder: async () => { fs.mkdirSync(filesDir(), { recursive: true }); await shell.openPath(home()); return json({ ok: true }); },
  hide: async () => { setImmediate(() => hide()); return json({ ok: true }); }
};

// abc3d://app/nook/<secret>/<rest>. preview3d.js calls this for every address under /nook/.
async function answer([key, ...rest], request) {
  if (!secret || key !== secret) return none(403);
  const what = rest.join('/');
  if (request.method === 'POST') {
    if (!Object.hasOwn(ASKS, what)) return none(404);
    try { return await ASKS[what](request); } catch (err) { return json({ ok: false, error: err.message }, 400); }
  }
  if (what === 'data') {
    return json({ design: readDesign(), files: listFiles().map(({ file, ...f }) => f), height: nookSize().height, limits: HEIGHT, mood });
  }
  // Who lives here: your character pack, your picture, or a drawn one (main.js: nookCharacter).
  if (rest[0] === 'who') {
    const { files = {}, ...who } = ctx.character();
    if (rest.length === 1) return json({ ...who, files: Object.keys(files) });
    const file = Object.hasOwn(files, rest[1]) ? files[rest[1]] : null;
    const type = file && CHARACTER_TYPES[path.extname(file).slice(1).toLowerCase()];
    return type ? new Response(await fs.promises.readFile(file), { headers: { 'content-type': type } }) : none(404);
  }
  if (rest[0] === 'app') {
    const file = Object.hasOwn(APP_FILES, rest[1] || '') ? APP_FILES[rest[1]] : null;
    return file ? new Response(await fs.promises.readFile(file), { headers: pageHeaders(file) }) : none(404);
  }
  if (rest[0] === 'file') {
    const f = listFiles().find((x) => x.id === rest[1]);
    return f ? new Response(await fs.promises.readFile(f.file), { headers: { 'content-type': f.type } }) : none(404);
  }
  const file = path.resolve(PAGE, ...rest);
  if (!isInside(PAGE, file) || file === PAGE) return none(403);
  return new Response(await fs.promises.readFile(file), { headers: pageHeaders(file) });
}
preview3d.serveArea('nook', answer, { asks: true });

// ---------- The window ----------

function show() {
  if (isOpen()) { win.show(); win.focus(); return; }
  secret = crypto.randomBytes(18).toString('hex');
  editing = false;
  dragFrom = null;
  spot = startSpot();
  win = preview3d.lockedWindow('nook', {
    ...spot,
    title: 'The nook',
    icon: ctx.icon,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: !!prefs().onTop,
    show: false
  });
  const mine = win;
  mine.once('ready-to-show', () => { if (!mine.isDestroyed()) mine.showInactive(); });
  mine.on('closed', () => { if (win === mine) { win = null; secret = ''; ctx.onChange(); } });
  mine.loadURL(`${preview3d.SCHEME}://app/nook/${secret}/index.html`);
  remember(true);
  ctx.onChange();
}

function remember(open) { if (prefs().open !== open) ctx.settings.save({ nook: { open } }); }

// Really closes it, so the graphics chip has nothing left to draw.
function hide() {
  remember(false);
  if (isOpen()) win.destroy();
}

const toggle = () => (isOpen() ? hide() : show());

// Settings were saved: follow the "in front" switch.
function applySettings() { if (isOpen()) win.setAlwaysOnTop(!!prefs().onTop); }

// You picked another character, picture, pack or theme: the nook shows it right away.
function characterChanged() {
  if (isOpen()) win.webContents.executeJavaScript('window.nook && window.nook.character()').catch(() => {});
}

// The character in the nook does what the app is doing: thinking, talking, dancing, sleeping.
function react(change) {
  const next = { ...mood, ...change };
  if (change.state && change.state !== 'idle') next.asleep = false;
  if (JSON.stringify(next) === JSON.stringify(mood)) return;
  mood = next;
  if (isOpen()) win.webContents.executeJavaScript(`window.nook && window.nook.mood(${JSON.stringify(mood)})`).catch(() => {});
}

module.exports = { configure, show, hide, toggle, isOpen, applySettings, react, characterChanged, openFeature, answer, OPENS, FILE_TYPES, window: () => win, _setSecret: (s) => { secret = s; } };
