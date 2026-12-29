// petcursor.js
// ------------------------------------------------------------
// 🐾 Cat cursor mode: your buddy turns into a small 3D cat (or skunk) that runs after your mouse.
//
//   switch on  ─► the buddy shrinks into a puff of smoke ─► the cat hops out
//                        │
//                        ▼   60 times a second while it moves, 12 while it rests
//   pointer place ─► brain.js decides ─► the small see-through window moves there
//                                    └─► the page (src/petcursor/) gets "walk", "swat", "sleep"…
//                        │
//   switch off ─► the cat runs home ─► puff ─► the buddy is back
//
// Clicks go straight through the cat. The page is on the same locked address as the nook
// (abc3d://app/petcursor/…): no Node.js, no internet, and it can't ask the app for anything.
// ------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const { app, screen } = require('electron');
const preview3d = require('./preview3d');
const mousewatch = require('./local/mousewatch');
const { isInside } = require('./local/safepath');
const { createBrain } = require('./petcursor/brain');

const PAGE = path.join(__dirname, 'petcursor');
const BOX = 240;              // window size for size 1
const MIDDLE = 0.6;           // the animal's middle is this far down the window
const SIZE = { min: 0.6, max: 2 };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary' };

let ctx = { settings: null, buddy: { box: () => null, home: () => null, hide() {}, show() {} }, onChange() {} };
let win = null, brain = null, timer = null, sent = '', lastTick = 0, leaving = false, ready = false;

function configure(options) { ctx = { ...ctx, ...options }; }
const prefs = () => ctx.settings.load().petCursor;
const isOn = () => !!win && !win.isDestroyed() && !leaving;
const animal = () => { const p = prefs().animal; return p === 'cat' || p === 'skunk' ? p : ctx.settings.load().character === 'skunk' ? 'skunk' : 'cat'; };
const size = () => Math.min(SIZE.max, Math.max(SIZE.min, Number(prefs().size) || 1));
const px = (v) => Math.round(Number(v)) || 0; // Electron refuses -0, NaN and decimals

// ---------- The page ----------

function contentPolicy(html) {
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html);
  const hash = require('crypto').createHash('sha256').update(map[1]).digest('base64');
  return ["default-src 'none'", `script-src 'self' 'sha256-${hash}'`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "connect-src 'self' data: blob:", "base-uri 'none'", "form-action 'none'"].join('; ');
}
async function answer(parts) {
  const file = path.resolve(PAGE, ...parts), type = TYPES[path.extname(file)];
  if (!isInside(PAGE, file) || !type) return new Response('', { status: 403 });
  const data = await fs.promises.readFile(file);
  const headers = { 'content-type': type };
  if (file.endsWith('.html')) headers['content-security-policy'] = contentPolicy(String(data));
  return new Response(data, { headers });
}
preview3d.serveArea('petcursor', answer);

const tellPage = (call, ...args) => (win && !win.isDestroyed() ? win.webContents.executeJavaScript(`window.pet && window.pet.${call}(${args.map((a) => JSON.stringify(a)).join(',')})`).catch(() => {}) : Promise.resolve());

// ---------- Moving ----------

function place(x, y) {
  const s = px(BOX * size());
  win.setBounds({ x: px(x - s / 2), y: px(y - s * MIDDLE), width: s, height: s }); // always the size too: some screens change it when only the place is set
}

function tick() {
  clearTimeout(timer);
  if (!win || win.isDestroyed() || !brain) return;
  const now = Date.now();
  const s = brain.step(Math.min(250, now - lastTick), screen.getCursorScreenPoint());
  lastTick = now;
  place(s.x, s.y);
  // Tell the page only when something it can show has changed.
  const r = (v) => Math.round(v * 12) / 12;
  const next = JSON.stringify({ move: s.move, count: s.count, rate: r(s.rate), face: r(s.face), x: r(s.look.x), y: r(s.look.y) });
  if (next !== sent) { sent = next; tellPage('go', JSON.parse(next)); }
  if (s.home) { finish(); return; }
  timer = setTimeout(tick, s.asleep ? 160 : s.still ? 50 : 15);
}

function onMouse(what, dir) {
  if (!brain || leaving) return;
  if (what === 'down') brain.press(screen.getCursorScreenPoint());
  if (what === 'up') brain.release();
  if (what === 'wheel') brain.wheel(dir);
  if (what === 'right' || what === 'middle') brain.press(screen.getCursorScreenPoint(), what);
  if (what === 'paw failed') console.error('[cat cursor] Windows did not take the paw pointer');
  if (['down', 'right', 'middle', 'wheel'].includes(what)) tick();
}

// The paw picture has to be a normal file for Windows, not one inside the packed app.
function pawFile() {
  const to = path.join(app.getPath('userData'), 'paw-pointer.cur');
  fs.writeFileSync(to, fs.readFileSync(path.join(PAGE, 'paw.cur')));
  return to;
}
function watchMouse() {
  const { reactions, paw } = prefs(), needed = process.platform === 'win32' ? reactions || paw : reactions;
  if (needed && !mousewatch.running()) mousewatch.start(onMouse);
  if (!needed) mousewatch.stop();
  if (process.platform === 'win32') { try { mousewatch.setPaw(paw ? pawFile() : ''); } catch (e) { console.error('[cat cursor] paw pointer:', e.message); } }
}

// ---------- On and off ----------

function remember(on) { if (prefs().on !== on) ctx.settings.save({ petCursor: { on } }); }

function show() {
  if (isOn()) return;
  if (win) destroy(); // it was just leaving
  leaving = false; ready = false; sent = '';
  const box = ctx.buddy.box(); // where the buddy stands now (null = not showing)
  const p = screen.getCursorScreenPoint();
  const from = box ? { x: box.x + box.width / 2, y: box.y + box.height * 0.6 } : { x: p.x - 90, y: p.y + 30 };
  const s = px(BOX * size());
  win = preview3d.lockedWindow('petcursor', {
    x: px(from.x - s / 2), y: px(from.y - s * MIDDLE), width: s, height: s,
    title: 'Cat cursor', icon: ctx.icon, frame: false, transparent: true, resizable: false, maximizable: false, fullscreenable: false, movable: false,
    hasShadow: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false
  }, { backgroundThrottling: false });
  const mine = win;
  mine.setAlwaysOnTop(true, 'screen-saver');
  mine.setIgnoreMouseEvents(true); // you click through the cat
  mine.on('closed', () => { if (win === mine) { win = null; brain = null; clearTimeout(timer); } });
  mine.webContents.on('render-process-gone', () => { if (win === mine) hide({ now: true }); });
  brain = createBrain({ animal: animal(), size: size(), reactions: prefs().reactions, ...from });
  mine.webContents.once('did-finish-load', async () => {
    const ok = await mine.webContents.executeJavaScript('window.petReady').catch(() => false);
    if (win !== mine || leaving) return;
    if (!ok) { console.error('[cat cursor] the 3D animal could not be drawn'); hide({ now: true }); return; }
    mine.showInactive();
    ready = true;
    ctx.buddy.hide(); // it shrinks while the smoke grows
    await tellPage('appear');
    if (win !== mine || leaving) return;
    lastTick = Date.now();
    brain.hop();
    tick();
    watchMouse();
    if (doing === 'thinking') { tellPage('think', true); brain.think(true); }
  });
  mine.loadURL(`${preview3d.SCHEME}://app/petcursor/index.html?animal=${animal()}`);
  remember(true);
  ctx.onChange();
}

function destroy() {
  clearTimeout(timer);
  mousewatch.stop();
  const old = win;
  win = null; brain = null; ready = false;
  if (old && !old.isDestroyed()) old.destroy();
}

// now = no run home, no smoke (quitting, or something broke)
function hide({ now = false, keep = false } = {}) {
  if (!win) return;
  if (!keep) remember(false);
  if (leaving && !now) return;
  leaving = true;
  mousewatch.stop(); // also puts your arrow back
  const box = ctx.buddy.home(); // where the buddy will stand (null = the chat window is open, so it won't)
  if (now || !ready) { destroy(); leaving = false; if (!keep) ctx.buddy.show(); ctx.onChange(); return; }
  if (box) brain.goHome({ x: box.x + box.width / 2, y: box.y + box.height * 0.6 });
  else brain.goHome(brain.at, 1);
  tick();
  ctx.onChange();
}
async function finish() {
  const mine = win;
  await tellPage('vanish'); // answers when the smoke is thickest
  if (win !== mine) return;
  ctx.buddy.show();
  setTimeout(() => { if (win === mine) { destroy(); leaving = false; } }, 650);
}

const toggle = () => { if (isOn()) hide(); else show(); return isOn(); };

// Settings were saved.
function applySettings(before, next) {
  if (before.on !== next.on) { if (next.on) show(); else hide(); return; }
  if (!isOn()) return;
  if (before.animal !== next.animal) { characterChanged(); return; }
  brain?.set({ size: size(), reactions: next.reactions });
  if (before.size !== next.size && ready) tick();
  if (ready && (before.reactions !== next.reactions || before.paw !== next.paw)) watchMouse();
}
// Another animal: the new one takes over on the same spot.
function characterChanged() {
  if (!isOn() || !ready) return;
  const { x, y } = brain.at;
  brain = createBrain({ animal: animal(), size: size(), reactions: prefs().reactions, x, y });
  tellPage('become', animal());
}

// The cat shows what the app is doing: a thought bubble, then a hop when the answer is there.
let doing = 'idle';
function react(state) {
  if (state === doing) return;
  if ((state === 'thinking') !== (doing === 'thinking')) { tellPage('think', state === 'thinking'); brain?.think(state === 'thinking'); }
  const finished = state === 'idle';
  doing = state;
  if (finished && isOn() && ready) { brain.hop(); tick(); }
}

module.exports = { configure, animal, show, hide, toggle, isOn, applySettings, characterChanged, react, answer, window: () => win, _brain: () => brain };
