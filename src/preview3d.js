// preview3d.js
// ------------------------------------------------------------
// 🧊 3D preview windows.
//
// The cat can open a little window that shows something in 3D, that you
// can spin, pan and zoom with the mouse. Two ways to fill it:
//
//   1. preview_3d_scene  the model WRITES a small three.js scene
//                        ("show me a low-poly planet with a moon")
//   2. preview_3d_file   it OPENS a 3D file from your allowed PC folders
//                        (.glb .gltf .obj .stl .ply .fbx .3mf)
//
// Whole web pages (sliders, shaders, canvas) are src/pagepreview.js. It uses this
// file's window, private address and graphics chip choice.
//
// You can also drop a 3D file onto any preview window yourself.
//
//   ┌──────────── model ────────────┐
//   │ tool call: preview_3d_scene   │
//   │   { title, code: "...js..." } │
//   └──────────────┬────────────────┘
//                  ▼
//   ┌──────────── this file (main process) ─────────────────────┐
//   │ opens a locked-down window: abc3d://app/viewer.html        │
//   │  • no Node.js, sandboxed, own session                      │
//   │  • no internet (Content-Security-Policy), no navigation    │
//   │  • files only from YOUR allowed folders (pc.checkPath)     │
//   └──────────────┬────────────────────────────────────────────┘
//                  ▼
//   ┌──────────── src/preview3d/viewer.js (the window) ─────────┐
//   │ three.js + mouse controls; runs the scene code, reports    │
//   │ any error back, so the model can fix its code and retry.   │
//   └────────────────────────────────────────────────────────────┘
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { app, BrowserWindow, protocol, session, shell } = require('electron');
const pc = require('./local/pc');
const { isInside } = require('./local/safepath');

const SCHEME = 'abc3d';
const PARTITION = 'preview3d';
const MAX_WINDOWS = 4;                       // oldest preview closes when a 5th opens
const MAX_FILE_BYTES = 200 * 1024 * 1024;    // biggest 3D file we will open
const MAX_CODE_CHARS = 60000;
const FORMATS = ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf'];

// What the viewer page may load: our own page files and three.js.
// three.js add-ons live in examples/jsm, and the installer builder always
// leaves "examples" folders out of the app. So package.json copies them next
// to the app as resources/three-addons (that was why v0.38-0.39 viewers failed).
const ROOTS = {
  viewer: path.join(__dirname, 'preview3d'),
  three: path.join(__dirname, '..', 'node_modules', 'three'),
  addons: app.isPackaged && process.resourcesPath
    ? path.join(process.resourcesPath, 'three-addons')
    : path.join(__dirname, '..', 'node_modules', 'three', 'examples', 'jsm')
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2', '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.mtl': 'text/plain', '.obj': 'text/plain'
};

let ctx = { icon: undefined, extraFolders: () => [] }; // extraFolders: the cat's own 3D folder (Blender / Meshy results)
const windows = [];                 // open preview windows, oldest first
const fileTokens = new Map();       // token -> folder of a file the cat was asked to open
const saveTokens = new Map();       // token -> where ✥ moved objects are saved (Blender workshop)
const MAX_EDIT_BYTES = 512 * 1024;
const readySessions = new Set();
const areas = new Map();            // abc3d://app/<area>/... pages another file serves (src/pagepreview.js, src/nook.js)
// fn(['rest', 'of', 'path'], request) -> Response. asks: true = it also answers POST.
function serveArea(name, fn, { asks = false } = {}) { areas.set(name, { fn, asks }); }

function configure(options) { ctx = { ...ctx, ...options }; }

// A file may be shown when it is inside your allowed PC folders, or inside the
// cat's own 3D folder (where Blender and Meshy save what they make).
function checkFile(p) {
  const full = path.resolve(String(p || ''));
  for (const dir of ctx.extraFolders() || []) {
    if (!dir) continue;
    try { if (isInside(fs.realpathSync(dir), fs.realpathSync(full))) return full; } catch { /* not there */ }
  }
  return pc.checkPath(full);
}

// Must run BEFORE the app is ready (main.js calls it at the top).
// Makes abc3d:// behave like a normal secure website origin.
function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
  ]);
}

// ---------- 🎮 Which graphics chip draws the 3D ----------
//
// The chat model fills the graphics card's memory, so 3D windows can fail
// there. Electron has ONE graphics process for the whole app, so we pick
// the chip for the whole app (the app's own windows are light anyway;
// llama-server is a separate program and keeps the graphics card).
//
//   'igpu'   (default) the graphics built into the CPU (Radeon / Intel)
//   'nvidia' the big graphics card, whatever its brand (the saved word is older than AMD support)
//
// (There is no "CPU only" choice: forcing the whole app into software
// drawing left the main window blank on Windows. The CPU is still used
// automatically, for 3D only, when a chip can't draw: see the safety net.)
//
// Two switches, because Windows needs both to really listen:
//   1. Chromium flag  --force_low_power_gpu / --force_high_performance_gpu
//   2. Windows' own   Settings → Display → Graphics → "Power saving"
//      (a registry value for this .exe; Windows reads it when the app starts)
//
// A CPU safety net is always on: if the chip can't draw, WebGL falls back to
// SwiftShader (software) instead of failing.
const GPU_CHOICES = ['igpu', 'nvidia'];
const GPU_PREFS_KEY = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences';
let gpuChoice = 'igpu';

const normalizeGpu = (choice) => (GPU_CHOICES.includes(choice) ? choice : 'igpu');
// Windows' value: 1 = power saving (built-in graphics), 2 = high performance (the big card).
const windowsGpuValue = (choice) => `GpuPreference=${normalizeGpu(choice) === 'nvidia' ? 2 : 1};`;

// Must run BEFORE the app is ready (main.js calls it at the top).
function applyGpuChoice(choice) {
  gpuChoice = normalizeGpu(choice);
  app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // CPU safety net
  if (process.platform === 'linux') return; // 🐧 the desktop picks the chip there; these flags are for Windows
  if (gpuChoice === 'igpu') app.commandLine.appendSwitch('force_low_power_gpu');
  if (gpuChoice === 'nvidia') app.commandLine.appendSwitch('force_high_performance_gpu');
  setWindowsGpuPreference(gpuChoice).catch(() => {});
}

// Write Windows' per-app graphics choice for this .exe (only if it changed).
// Resolves true when it changed: that takes effect the next time the app starts.
function setWindowsGpuPreference(choice) {
  if (process.platform !== 'win32') return Promise.resolve(false);
  const exe = process.execPath;
  const want = windowsGpuValue(choice);
  const reg = (args) => new Promise((resolve) => execFile('reg', args, { windowsHide: true }, (err, out) => resolve(err ? '' : String(out))));
  return reg(['query', GPU_PREFS_KEY, '/v', exe]).then((out) => {
    if (out.includes(want)) return false;
    return reg(['add', GPU_PREFS_KEY, '/v', exe, '/t', 'REG_SZ', '/d', want, '/f']).then(() => true);
  });
}

// ---------- Small helpers (exported for the tests) ----------

// Models often paste a whole module. Imports aren't needed (THREE and the
// add-ons are handed in), so drop them, plus a leading ```js fence.
function cleanCode(code) {
  let text = String(code || '').trim();
  const fence = text.match(/^```[a-z]*\s*\n([\s\S]*?)\n?```\s*$/i);
  if (fence) text = fence[1];
  return text
    .replace(/^\s*import\s+[\s\S]*?from\s*['"][^'"]+['"]\s*;?[ \t]*$/gm, '')
    .replace(/^\s*import\s*['"][^'"]+['"]\s*;?[ \t]*$/gm, '')
    .trim();
}

// Turn  abc3d://app/<area>/<rest>  into a real file path, or null if it
// would step outside its folder (../../ tricks).
function resolveRequest(urlString) {
  let url;
  try { url = new URL(urlString); } catch { return null; }
  if (url.protocol !== `${SCHEME}:` || url.host !== 'app') return null;
  const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
  const area = parts.shift();
  if (area === 'file') {
    const dir = fileTokens.get(parts.shift());
    if (!dir || !parts.length) return null;
    const full = path.resolve(dir, ...parts);
    if (!isInside(dir, full)) return null;
    try { return checkFile(full); } catch { return null; } // still inside your allowed folders?
  }
  const root = ROOTS[area];
  if (!root) return null;
  const full = path.resolve(root, ...parts);
  return isInside(root, full) && full !== root ? full : null;
}

// The viewer's import map is an inline <script>; allow exactly that one by its hash.
let viewerHtml = null;
function viewerPage() {
  if (viewerHtml) return viewerHtml;
  const html = fs.readFileSync(path.join(ROOTS.viewer, 'viewer.html'), 'utf8');
  const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  const hash = map ? `'sha256-${crypto.createHash('sha256').update(map[1]).digest('base64')}'` : '';
  viewerHtml = { html, csp: contentPolicy(hash) };
  return viewerHtml;
}

// No internet at all: only our own page, three.js, and files you allowed.
function contentPolicy(extraScript = '') {
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-eval' ${extraScript}`.trim(), // unsafe-eval: runs the model's scene code
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ');
}

// 💾 The window sends the objects you moved: POST abc3d://app/edits/<token>.
// Only a window that was opened WITH a save target has a token.
async function handleEdits(token, text) {
  const save = saveTokens.get(token);
  if (!save) return { status: 403, body: { ok: false, message: 'This window can\'t save.' } };
  if (String(text || '').length > MAX_EDIT_BYTES) return { status: 413, body: { ok: false, message: 'Too many changes at once.' } };
  let edits;
  try { edits = JSON.parse(text).edits; } catch { return { status: 400, body: { ok: false, message: 'Bad data.' } }; }
  try {
    return { status: 200, body: { ok: true, message: await save(edits) } };
  } catch (err) {
    return { status: 200, body: { ok: false, message: err.message } };
  }
}

// partition: a window's own storage, so the 3D previews and the nook can't see each other's.
function lockedSession(partition = PARTITION) {
  const ses = session.fromPartition(partition);
  if (readySessions.has(partition)) return ses;
  readySessions.add(partition);
  ses.protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    const edits = url.host === 'app' && /^\/edits\/([0-9a-f]{24})$/.exec(url.pathname);
    if (edits && request.method === 'POST') {
      const out = await handleEdits(edits[1], await request.text());
      return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'content-type': MIME['.json'] } });
    }
    if (url.host === 'app' && (url.pathname === '/' || url.pathname === '/viewer.html')) {
      const page = viewerPage();
      return new Response(page.html, { headers: { 'content-type': MIME['.html'], 'content-security-policy': page.csp } });
    }
    const [area, ...rest] = url.host === 'app' ? url.pathname.split('/').filter(Boolean).map((x) => decodeURIComponent(x)) : [];
    if (areas.has(area) && (request.method === 'GET' || areas.get(area).asks)) {
      try { return await areas.get(area).fn(rest, request); } catch { return new Response('Not found', { status: 404 }); }
    }
    const file = resolveRequest(request.url);
    if (!file) return new Response('Not allowed', { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      const headers = { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' };
      // A live page runs in a locked iframe with no address of its own, so it needs this to import
      // three.js. Only our library folders: never the files you opened.
      if (area === 'three' || area === 'addons') headers['access-control-allow-origin'] = '*';
      return new Response(data, { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  // No camera, mic, notifications... nothing. Only full screen and holding the mouse (for games).
  const fine = (p) => p === 'fullscreen' || p === 'pointerLock';
  ses.setPermissionRequestHandler((_wc, p, cb) => cb(fine(p)));
  ses.setPermissionCheckHandler((_wc, p) => fine(p));
  // The page rules (CSP) already block the internet. This is the second lock.
  ses.webRequest?.onBeforeRequest?.({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  return ses;
}

// ---------- The window ----------

// A window that can't reach Node.js, the internet, other pages or the app's own functions.
function lockedWindow(partition, options, webPreferences = {}) {
  const w = new BrowserWindow({
    ...options,
    webPreferences: {
      session: lockedSession(partition),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      ...webPreferences
    }
  });
  w.on('page-title-updated', (e) => e.preventDefault()); // keep our title
  // The page can't open other windows or go anywhere else. Web links open in your browser.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  return w;
}

// live: a page that animates by itself, so keep its real speed when it's behind another window.
function openWindow(title, { icon = '🧊', live = false } = {}) {
  while (windows.length >= MAX_WINDOWS) {
    const old = windows.shift();
    if (old && !old.isDestroyed()) old.close();
  }
  const w = lockedWindow(PARTITION, {
    width: 900,
    height: 680,
    minWidth: 360,
    minHeight: 280,
    title: `${icon} ${title} · Angry Blob Cat`,
    icon: ctx.icon,
    autoHideMenuBar: true,
    backgroundColor: '#15161c'
  }, { backgroundThrottling: !live });
  windows.push(w);
  w.on('closed', () => { const i = windows.indexOf(w); if (i >= 0) windows.splice(i, 1); });
  // Keep the page's own error lines, so a failure can say what went wrong.
  w.pageProblems = [];
  w.webContents.on('console-message', (e, level, message) => {
    const lvl = e?.level ?? level; const msg = e?.message ?? message;
    if ((lvl === 'error' || lvl === 3) && w.pageProblems.length < 5) w.pageProblems.push(String(msg).slice(0, 300));
  });
  w.webContents.on('render-process-gone', (_e, d) => w.pageProblems.push(`the window's process stopped (${d?.reason})`));
  return w;
}

const loadViewer = (w) => loadPage(w, `viewer.html?gpu=${gpuChoice}`);
function loadPage(w, address) {
  return new Promise((resolve, reject) => {
    w.webContents.once('did-finish-load', resolve);
    w.webContents.once('did-fail-load', (_e, _code, desc) => reject(new Error(`the 3D window did not load (${desc})`)));
    w.loadURL(`${SCHEME}://app/${address}`);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// What Chromium says about 3D on this PC: which chip is active and whether WebGL works.
async function gpuReport() {
  const parts = [];
  try {
    const status = app.getGPUFeatureStatus?.() || {};
    if (status.webgl) parts.push(`WebGL: ${status.webgl}`);
    const info = await app.getGPUInfo('basic');
    const active = (info.gpuDevice || []).find((d) => d.active) || (info.gpuDevice || [])[0];
    if (active) parts.push(`active GPU: ${active.deviceString || `vendor 0x${Number(active.vendorId).toString(16)} device 0x${Number(active.deviceId).toString(16)}`}`);
  } catch { /* GPU info not available */ }
  parts.push(`chosen in Settings: ${gpuChoice === 'nvidia' ? 'graphics card' : 'built-in graphics'}`);
  return parts.join(', ');
}

// Ask the page to do something, wait for its answer { ok, error, info }.
async function inPage(w, call, name = 'preview') {
  // viewer.js loads as a module (three.js is big), so give it time: a busy PC
  // running a 26B model can be slow. boot.js answers instead if it failed.
  for (let i = 0; i < 200; i++) {
    if (w.isDestroyed()) throw new Error('the 3D window was closed.');
    if (await w.webContents.executeJavaScript(`!!(window.${name} && window.${name}.ready)`, true).catch(() => false)) break;
    await sleep(100);
  }
  try {
    return await w.webContents.executeJavaScript(call, true);
  } catch (err) {
    const seen = (w.pageProblems || []).join(' | ');
    throw new Error(`the 3D window could not start its viewer${seen ? ` (${seen})` : ''}. ${await gpuReport()}. Tell the user this exact message.`);
  }
}

// After a scene starts, give its animation a moment, then collect late errors.
async function report(w, result, what) {
  if (/could not start 3D graphics|did not start/.test(result?.error || '')) {
    const other = gpuChoice === 'nvidia' ? 'Built-in graphics' : 'Graphics card';
    return `Error: ${result.error}. ${await gpuReport()}. Tell the user this, and that they can try ⚙ Settings → Services → 🧊 3D previews → "Draw 3D with" → ${other}, then restart the app.`;
  }
  if (!result?.ok) return `Error in the 3D ${what}: ${result?.error || 'unknown error'}. The window shows the error. Fix it and call the tool again.`;
  await sleep(1200);
  const late = w.isDestroyed() ? [] : await w.webContents.executeJavaScript('window.preview.errors()', true).catch(() => []);
  const info = result.info ? ` (${result.info}${result.gpu ? `; drawn on: ${result.gpu}` : ''})` : '';
  if (late.length) return `The 3D window opened${info}, but the animation threw: ${late.join(' | ')}. Fix it and call the tool again.`;
  return `The 3D preview window is open${info}. The user can drag to spin it, right-drag to pan, scroll to zoom.`;
}

// ---------- Tools ----------

async function showScene({ code, title = '3D preview', background } = {}) {
  const body = cleanCode(code);
  if (!body) throw new Error('give the three.js code for the scene in "code".');
  if (body.length > MAX_CODE_CHARS) throw new Error(`the scene code is too long (${body.length} characters, max ${MAX_CODE_CHARS}).`);
  const name = String(title || '3D preview').slice(0, 80);
  const w = openWindow(name);
  await loadViewer(w);
  const result = await inPage(w, `window.preview.runScene(${JSON.stringify({ code: body, title: name, background: background || null })})`);
  return report(w, result, 'scene code');
}

// onSave (optional): (edits) => Promise<message>. Turns on 💾 Save in the window.
async function showFile({ path: p, title, onSave } = {}) {
  const full = checkFile(p);
  const ext = path.extname(full).slice(1).toLowerCase();
  if (!FORMATS.includes(ext)) throw new Error(`I can show ${FORMATS.map((f) => '.' + f).join(' ')} files, not .${ext || '?'}`);
  const stat = await fs.promises.stat(full).catch(() => null);
  if (!stat || !stat.isFile()) throw new Error(`"${p}" is not a file.`);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`that file is ${(stat.size / 1e6).toFixed(0)} MB; the most I open is ${MAX_FILE_BYTES / 1e6} MB.`);

  // A one-time token lets the window fetch this file (and the textures next to it) and nothing else.
  const token = crypto.randomBytes(12).toString('hex');
  fileTokens.set(token, path.dirname(full));
  const url = `${SCHEME}://app/file/${token}/${encodeURIComponent(path.basename(full))}`;
  const name = String(title || path.basename(full)).slice(0, 80);
  const w = openWindow(name);
  let saveUrl = null;
  if (typeof onSave === 'function') {
    const saveToken = crypto.randomBytes(12).toString('hex');
    saveTokens.set(saveToken, onSave);
    saveUrl = `${SCHEME}://app/edits/${saveToken}`;
    w.on('closed', () => saveTokens.delete(saveToken));
  }
  w.on('closed', () => fileTokens.delete(token));
  await loadViewer(w);
  const result = await inPage(w, `window.preview.openUrl(${JSON.stringify({ url, name: path.basename(full), title: name, saveUrl })})`);
  return report(w, result, 'file');
}

function closeAll() {
  for (const w of windows.splice(0)) if (!w.isDestroyed()) w.close();
  return 'Closed every preview window.';
}

module.exports = { serveArea, lockedWindow, openWindow, loadPage, inPage, configure, checkFile, registerScheme, applyGpuChoice, setWindowsGpuPreference, windowsGpuValue, normalizeGpu, showScene, showFile, closeAll, cleanCode, handleEdits, _saveTokens: saveTokens, resolveRequest, contentPolicy, FORMATS, SCHEME };
