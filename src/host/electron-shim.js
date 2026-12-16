// electron-shim.js
// ------------------------------------------------------------
// 🦀 Stage 1 of the Rust plan: a pretend "electron" for the Tauri app.
//
// main.js (and friends) were written for Electron. In the Tauri app they run
// in a hidden Node.js helper instead, and every Electron call they make is
// handled here: either right here in Node, or passed to the Rust shell.
//
//   main.js ── require('electron') ──► this file
//                                        │
//        app paths, ipcMain, safeStorage │ answered here (Node)
//        windows, tray, dialogs, links   │ ──► host.call('win.show', …) ──► Rust (Tauri)
//                                        │ ◄── host events (closed, moved, page loaded)
//
// What isn't done yet answers with a friendly "not in the preview yet" instead
// of crashing, so one missing piece never stops the rest of the app.
// ------------------------------------------------------------

const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Bitmap } = require('./bitmap');

const ROOT = path.join(__dirname, '..', '..'); // the app folder (has package.json)
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

let host = null; // set by node-host.js: { call(op, args) → Promise, send(msg), hello }
const later = []; // things to do once the host is connected
// 🦙 Stage 2: the llama-servers are started and stopped by Rust (src-tauri/src/procs.rs).
const serverProcs = require('../local/procs');
const rust = require('./rust'); // 💬 Stage 3: Rust asks llama.cpp for answers
function attach(h) { host = h; serverProcs.useHost(h); rust.use(h); later.splice(0).forEach((fn) => fn()); }
// Fire and forget a call to Rust (logs instead of throwing).
function tell(op, args) {
  if (!host) { later.push(() => tell(op, args)); return; }
  host.call(op, args).catch((e) => console.error(`[shim] ${op} failed:`, e.message));
}
const notYet = (what) => () => { console.warn(`[shim] ${what} is not in the Tauri preview yet`); return undefined; };
// Any property is a do-nothing function, so unknown Electron bits never crash a module at load time.
const stub = (name) => new Proxy(function () {}, {
  get: (_t, k) => (k === 'then' ? undefined : stub(`${name}.${String(k)}`)),
  apply: () => { console.warn(`[shim] ${name}() is not in the Tauri preview yet`); return undefined; }
});

// ---------- app ----------
const paths = {};
function defaultPath(name) {
  const home = os.homedir();
  const appData = process.env.APPDATA || (process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
  switch (name) {
    case 'home': return home;
    case 'appData': return appData;
    case 'userData': return path.join(appData, PKG.productName || PKG.name);
    case 'temp': return os.tmpdir();
    case 'exe': return process.execPath;
    case 'documents': return path.join(home, 'Documents');
    case 'downloads': return path.join(home, 'Downloads');
    case 'pictures': return path.join(home, 'Pictures');
    case 'music': return path.join(home, 'Music');
    case 'videos': return path.join(home, 'Videos');
    case 'desktop': return path.join(home, 'Desktop');
    case 'logs': return path.join(module.exports.app.getPath('userData'), 'logs');
    case 'sessionData': return module.exports.app.getPath('userData');
    default: throw new Error(`app.getPath: unknown name "${name}"`);
  }
}

class App extends EventEmitter {
  constructor() {
    super();
    this.isPackaged = process.env.ABC_PACKAGED === '1';
    this.commandLine = { appendSwitch: () => {}, hasSwitch: () => false, getSwitchValue: () => '' };
    this.name = PKG.productName || PKG.name;
    this._ready = new Promise((resolve) => { this._setReady = resolve; });
  }
  getPath(name) { return paths[name] || defaultPath(name); }
  setPath(name, value) { paths[name] = value; }
  getVersion() { return PKG.version; }
  get version() { return PKG.version; }
  getName() { return this.name; }
  getAppPath() { return ROOT; }
  getLocale() { return Intl.DateTimeFormat().resolvedOptions().locale || 'en-US'; }
  whenReady() { return this._ready; }
  isReady() { return !!host; }
  requestSingleInstanceLock() { return true; } // Rust keeps one copy (tauri-plugin-single-instance)
  setAppUserModelId() {}
  // Start with Windows (Rust: tauri-plugin-autostart, always with --hidden).
  setLoginItemSettings(opts) {
    this._autostart = !!opts?.openAtLogin;
    host?.call('app.autostart', { on: this._autostart }).then((on) => { this._autostart = !!on; }).catch((e) => console.error('[shim] autostart:', e.message));
  }
  getLoginItemSettings() { return { openAtLogin: this._autostart ?? !!host?.hello?.autostart }; }
  disableHardwareAcceleration() {}
  getAppMetrics() { return [{ pid: process.pid, type: 'Node' }, ...(host?.hello?.pid ? [{ pid: host.hello.pid, type: 'Browser' }] : [])]; }
  getGPUFeatureStatus() { return {}; }
  getGPUInfo() { return Promise.resolve({}); }
  focus() {}
  quit() {
    const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    this.emit('before-quit', ev);
    if (ev.defaultPrevented) return;
    this.emit('will-quit', ev);
    if (ev.defaultPrevented) return;
    this.emit('quit');
    // Give shut-down work (stopping llama-server, MCP) a moment, then leave
    // (or, after "Update now", run the new installer, which closes us itself).
    setTimeout(() => {
      if (!this._installUpdate) return this.exit(0);
      host.call('update.install', {}).catch((e) => { console.error('[shim] update install:', e.message); this.exit(0); });
    }, 1500);
  }
  exit(code = 0) { tell('app.exit', { code }); setTimeout(() => process.exit(code), 300); }
  relaunch() { tell('app.relaunch', {}); }
}
const app = new App();

// ---------- ipcMain ----------
// The Tauri bridge in each window calls host → invoke(channel, args); we answer here.
const handlers = new Map();
const ipcMain = new EventEmitter();
ipcMain.handle = (channel, fn) => {
  if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
  handlers.set(channel, fn);
};
ipcMain.handleOnce = (channel, fn) => ipcMain.handle(channel, async (...a) => { handlers.delete(channel); return fn(...a); });
ipcMain.removeHandler = (channel) => handlers.delete(channel);
ipcMain._invoke = async (label, channel, args) => {
  const w = windows.get(label);
  const event = { sender: w?.webContents || null, senderFrame: null, processId: 0, frameId: 0 };
  const fn = handlers.get(channel);
  if (fn) return fn(event, ...args);
  if (ipcMain.listenerCount(channel)) { ipcMain.emit(channel, event, ...args); return undefined; }
  throw new Error(`No handler registered for '${channel}'`);
};

// ---------- safeStorage ----------
// Same format as Electron on Windows ("v10" + nonce + AES-256-GCM), with the same key
// (Rust reads it from userData\Local State with Windows DPAPI). So keys saved by the
// Electron app (Claude, GitHub, Google, Discord, Meshy) still open in the Tauri app.
const safeStorage = {
  isEncryptionAvailable: () => !!host?.hello?.osCryptKey,
  encryptString(text) {
    const key = Buffer.from(host.hello.osCryptKey, 'base64');
    const nonce = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
    const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
    return Buffer.concat([Buffer.from('v10'), nonce, body, c.getAuthTag()]);
  },
  decryptString(buf) {
    const key = Buffer.from(host.hello.osCryptKey, 'base64');
    if (buf.subarray(0, 3).toString() !== 'v10') throw new Error('safeStorage: not a v10 string');
    const nonce = buf.subarray(3, 15);
    const tag = buf.subarray(buf.length - 16);
    const d = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(buf.subarray(15, buf.length - 16)), d.final()]).toString('utf8');
  },
  getSelectedStorageBackend: () => 'dpapi'
};

// ---------- screen ----------
// Rust sends the monitors at start and when they change; the cursor is asked for in the background.
let cursor = { x: 0, y: 0 };
const displays = () => (host?.hello?.displays?.length ? host.hello.displays : [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }]);
const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
const screen = new EventEmitter();
screen.getAllDisplays = () => displays();
screen.getPrimaryDisplay = () => displays().find((d) => d.primary) || displays()[0];
screen.getDisplayNearestPoint = (p) => displays().find((d) => inside(p, d.bounds)) || screen.getPrimaryDisplay();
screen.getDisplayMatching = (r) => screen.getDisplayNearestPoint({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
screen.getCursorScreenPoint = () => {
  host?.call('screen.cursor', {}).then((p) => { if (p) cursor = p; }).catch(() => {});
  return { ...cursor };
};

// ---------- windows ----------
const windows = new Map(); // label → BrowserWindow
let nextWin = 1;

// A file inside the app folder (or anywhere, for userData pictures) as a URL the webview can load.
function fileUrl(file) {
  const abs = path.resolve(file);
  const rel = path.relative(ROOT, abs);
  const tail = !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : `__abs/${abs}`;
  return { protocol: tail.split(path.sep).join('/') };
}

class WebContents extends EventEmitter {
  constructor(win) { super(); this._win = win; this.id = win.id; this._loading = true; this._openHandler = null; }
  send(channel, ...args) { if (!this._win._destroyed) this._win._do('win.emit', { channel, args: encode(args) }); }
  isLoading() { return this._loading; }
  isDestroyed() { return this._win._destroyed; }
  setWindowOpenHandler(fn) { this._openHandler = fn; }
  // Rust runs the code in the page and sends back its value (a promise is awaited).
  executeJavaScript(code) { return this._win._call('win.eval', { code: String(code) }); }
  openDevTools() { tell('win.devtools', { label: this._win._label }); }
  getURL() { return this._win._url || ''; }
  setZoomFactor() {} setAudioMuted() {} setBackgroundThrottling() {}
  get session() { return this._win._session; }
}

class BrowserWindow extends EventEmitter {
  static getAllWindows() { return [...windows.values()].filter((w) => !w._destroyed); }
  static getFocusedWindow() { return BrowserWindow.getAllWindows().find((w) => w._focused) || null; }
  static fromWebContents(wc) { return wc?._win || null; }
  constructor(opts = {}) {
    super();
    this.id = nextWin++;
    this._label = `w${this.id}`;
    this._opts = opts;
    this._destroyed = false;
    this._visible = false;
    this._focused = false;
    this._minimized = false;
    this._maximized = false;
    const primary = screen.getPrimaryDisplay().workArea;
    const width = opts.width || 800;
    const height = opts.height || 600;
    this._bounds = {
      x: opts.x ?? Math.round(primary.x + (primary.width - width) / 2),
      y: opts.y ?? Math.round(primary.y + (primary.height - height) / 2),
      width, height
    };
    const prefs = opts.webPreferences || {};
    this._session = prefs.session || session.fromPartition(prefs.partition || '');
    this.webContents = new WebContents(this);
    windows.set(this._label, this);
    this._created = host
      ? host.call('win.create', {
        label: this._label,
        title: opts.title || app.name,
        ...this._bounds,
        minWidth: opts.minWidth, minHeight: opts.minHeight,
        decorations: opts.frame !== false,
        transparent: !!opts.transparent,
        resizable: opts.resizable !== false,
        alwaysOnTop: !!opts.alwaysOnTop,
        skipTaskbar: !!opts.skipTaskbar,
        focusable: opts.focusable !== false,
        shadow: opts.hasShadow !== false,
        backgroundColor: opts.backgroundColor || null,
        icon: opts.icon || null,
        bridge: !!opts.webPreferences?.preload,
        partition: this._session.partition || null,
        userAgent: this._session.getUserAgent() || null,
        autoplay: opts.webPreferences?.autoplayPolicy === 'no-user-gesture-required'
      }).catch((e) => console.error('[shim] window failed:', e.message))
      : Promise.resolve();
    if (opts.show === true || opts.show === undefined) this._created.then(() => this.show());
  }
  // Calls for one window go to Rust one after another, in the order main.js made them.
  _call(op, extra = {}) {
    if (this._destroyed) return Promise.resolve();
    const run = this._created.then(() => host.call(op, { label: this._label, ...extra }));
    this._created = run.catch(() => {});
    return run;
  }
  _do(op, extra) { this._call(op, extra).catch((e) => console.error(`[shim] ${op}:`, e.message)); }
  loadFile(file, options = {}) {
    this._url = fileUrl(file);
    if (options.hash) this._url.hash = options.hash;
    if (options.query) this._url.query = options.query;
    this.webContents._loading = true;
    return this._call('win.load', { url: this._url });
  }
  loadURL(url) { this._url = { external: String(url) }; this.webContents._loading = true; return this._call('win.load', { url: this._url }); }
  show() { this._visible = true; this._minimized = false; this._do('win.show', { focus: true }); }
  showInactive() { this._visible = true; this._do('win.show', { focus: false }); }
  hide() { this._visible = false; this._do('win.hide'); }
  focus() { this._focused = true; this._do('win.focus'); }
  blur() {}
  close() {
    const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    this.emit('close', ev);
    if (!ev.defaultPrevented) this.destroy();
  }
  destroy() {
    if (this._destroyed) return;
    this._do('win.destroy');
    this._destroyed = true;
    this._visible = false;
    windows.delete(this._label);
    this.emit('closed');
  }
  isDestroyed() { return this._destroyed; }
  isVisible() { return this._visible && !this._minimized; }
  isFocused() { return this._focused; }
  isMinimized() { return this._minimized; }
  isMaximized() { return this._maximized; }
  minimize() { this._minimized = true; this._do('win.minimize'); }
  restore() { this._minimized = false; this._do('win.restore'); }
  maximize() { this._maximized = true; this._do('win.maximize'); }
  unmaximize() { this._maximized = false; this._do('win.unmaximize'); }
  getBounds() { return { ...this._bounds }; }
  getPosition() { return [this._bounds.x, this._bounds.y]; }
  getSize() { return [this._bounds.width, this._bounds.height]; }
  getContentBounds() { return this.getBounds(); }
  setBounds(b) { Object.assign(this._bounds, b); this._do('win.bounds', this._bounds); }
  setPosition(x, y) { this.setBounds({ x, y }); }
  setSize(width, height) { this.setBounds({ width, height }); }
  setContentSize(width, height) { this.setBounds({ width, height }); }
  center() { this._do('win.center'); }
  setAlwaysOnTop(on) { this._do('win.alwaysOnTop', { on: !!on }); }
  setSkipTaskbar(on) { this._do('win.skipTaskbar', { on: !!on }); }
  setTitle(title) { this._do('win.title', { title: String(title) }); }
  setIgnoreMouseEvents(on) { this._do('win.ignoreMouse', { on: !!on }); }
  setProgressBar(fraction) { this._do('win.progress', { fraction: Number(fraction) }); }
  setBackgroundColor(color) { this._do('win.background', { color: String(color) }); }
  setBackgroundMaterial(material) { this._do('win.material', { material: String(material) }); }
  setOpacity(o) { this._opacity = o; this._do('win.opacity', { opacity: Number(o) }); }
  getOpacity() { return this._opacity ?? 1; }
  setThumbnailToolTip() {} setMenuBarVisibility() {} setAutoHideMenuBar() {} removeMenu() {} setIcon() {} flashFrame() {}
  setResizable(on) { this._do('win.resizable', { on: !!on }); }
  isAlwaysOnTop() { return !!this._opts.alwaysOnTop; }

  // Events from Rust about this window.
  _event(name, data = {}) {
    if (data.bounds) Object.assign(this._bounds, data.bounds);
    switch (name) {
      case 'loaded':
        this.webContents._loading = false;
        this.webContents.emit('did-finish-load');
        this.webContents.emit('dom-ready');
        if (!this._shownOnce) { this._shownOnce = true; this.emit('ready-to-show'); }
        break;
      case 'close-requested': this.close(); break;
      case 'focus': this._focused = true; this.emit('focus'); break;
      case 'blur': this._focused = false; this.emit('blur'); break;
      case 'moved': this.emit('move'); this.emit('moved'); break;
      case 'resized': this.emit('resize'); this.emit('resized'); break;
      case 'minimize': {
        this._minimized = true;
        const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        this.emit('minimize', ev);
        break;
      }
      case 'maximize': this._maximized = true; this.emit('maximize'); break;
      case 'unmaximize': this._maximized = false; this.emit('unmaximize'); break;
      case 'navigate': {
        // App windows: the page tried to leave (Rust stopped it): main.js decides, usually "open it in the browser".
        // Web windows (music): the page already went (navigated: true); if main.js says no, go back.
        const wc = this.webContents;
        const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        if (data.newWindow) {
          if (wc._openHandler) wc._openHandler({ url: data.url });
          else if (/^https?:/i.test(data.url)) shell.openExternal(data.url);
          break;
        }
        if (wc.listenerCount('will-navigate')) wc.emit('will-navigate', ev, data.url);
        else if (!data.navigated) {
          if (wc._openHandler) wc._openHandler({ url: data.url });
          else if (/^https?:/i.test(data.url)) shell.openExternal(data.url);
        }
        if (data.navigated && ev.defaultPrevented && this._url) this._call('win.load', { url: this._url }).catch(() => {});
        break;
      }
      default: break;
    }
  }
}

// ---------- Tray and menus ----------
let nextItem = 1;
const menuClicks = new Map(); // item id → click function
function serialize(template = [], ids = []) {
  return template.map((item) => {
    const id = `m${nextItem++}`;
    ids.push(id);
    if (typeof item.click === 'function') menuClicks.set(id, item);
    return {
      id,
      type: item.type || (item.submenu ? 'submenu' : 'normal'),
      label: item.label || '',
      enabled: item.enabled !== false,
      visible: item.visible !== false,
      checked: !!item.checked,
      submenu: item.submenu ? serialize(Array.isArray(item.submenu) ? item.submenu : item.submenu.items, ids) : undefined
    };
  });
}
class Menu {
  static buildFromTemplate(template) { return new Menu(template); }
  static setApplicationMenu() {}
  constructor(template = []) { this.items = template; }
  // A menu at the mouse, over one window. Electron calls `callback` once the menu
  // closes; on Windows Rust answers when it closes, and the click arrives just after.
  popup(opts = {}) {
    const win = opts.window || BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const ids = [];
    const items = serialize(this.items, ids);
    const done = () => setTimeout(() => { ids.forEach((id) => menuClicks.delete(id)); opts.callback?.(); }, 300);
    if (!host || !win) { done(); return; }
    host.call('menu.popup', { label: win._label, items }).then(done, (e) => { console.error('[shim] menu.popup failed:', e.message); done(); });
  }
}
class Tray extends EventEmitter {
  constructor(image) {
    super();
    this._icon = typeof image === 'string' ? image : image?._path || null;
    tray = this;
    this._queue = Promise.resolve();
    this._do('tray.create', { icon: this._icon });
  }
  // Tray calls run in order (the menu can't be set before the tray exists).
  _do(op, args) {
    this._queue = this._queue.then(() => (host ? host.call(op, args) : null)).catch((e) => console.error(`[shim] ${op} failed:`, e.message));
  }
  setToolTip(text) { this._do('tray.tooltip', { text: String(text) }); }
  setContextMenu(menu) {
    (this._ids || []).forEach((id) => menuClicks.delete(id)); // forget the old tray menu only
    this._ids = [];
    this._do('tray.menu', { items: serialize(menu?.items || [], this._ids) });
  }
  setImage(image) { this._do('tray.icon', { icon: typeof image === 'string' ? image : image?._path || null }); }
  setTitle() {}
  displayBalloon() {}
  destroy() { this._do('tray.destroy', {}); }
}
let tray = null;

// ---------- nativeImage ----------
function makeImage(file, buf) {
  return {
    _path: file || null,
    isEmpty: () => !file && !buf?.length,
    toPNG: () => buf || (file ? fs.readFileSync(file) : Buffer.alloc(0)),
    toDataURL: () => `data:image/png;base64,${(buf || (file ? fs.readFileSync(file) : Buffer.alloc(0))).toString('base64')}`,
    getSize: () => ({ width: 0, height: 0 }),
    resize() { return this; },
    setTemplateImage() {}
  };
}
const nativeImage = {
  createFromPath: (file) => makeImage(file),
  createFromBuffer: (buf) => makeImage(null, buf),
  createFromDataURL: (url) => makeImage(null, Buffer.from(String(url).split(',')[1] || '', 'base64')),
  createEmpty: () => makeImage(null, null)
};

// ---------- shell, clipboard, dialog, globalShortcut ----------
const shell = {
  openExternal: (url) => host.call('shell.openUrl', { url: String(url) }).then(() => undefined),
  openPath: (p) => host.call('shell.openPath', { path: String(p) }).then(() => '').catch((e) => e.message),
  showItemInFolder: (p) => tell('shell.reveal', { path: String(p) }),
  beep: () => {},
  trashItem: notYet('shell.trashItem')
};

let clip = ''; // the last text we wrote (readText is sync in Electron)
const clipboard = {
  writeText: (text) => { clip = String(text); tell('clipboard.writeText', { text: clip }); },
  readText: () => { host?.call('clipboard.readText', {}).then((t) => { if (typeof t === 'string') clip = t; }).catch(() => {}); return clip; },
  readImage: () => makeImage(null, null),
  writeImage: notYet('clipboard.writeImage'),
  availableFormats: () => ['text/plain']
};

const dialog = {
  showMessageBox: async (parent, opts) => {
    if (!(parent instanceof BrowserWindow)) opts = parent;
    const res = await host.call('dialog.message', {
      title: opts.title || app.name, message: [opts.message, opts.detail].filter(Boolean).join('\n\n'),
      buttons: opts.buttons || ['OK'], type: opts.type || 'info'
    });
    return { response: res?.response ?? (opts.cancelId ?? 0), checkboxChecked: false };
  },
  showMessageBoxSync: notYet('dialog.showMessageBoxSync'),
  showErrorBox: (title, content) => tell('dialog.message', { title, message: content, buttons: ['OK'], type: 'error' }),
  showOpenDialog: async (parent, opts) => {
    if (!(parent instanceof BrowserWindow)) opts = parent;
    const props = opts.properties || [];
    const files = await host.call('dialog.open', {
      title: opts.title || null, defaultPath: opts.defaultPath || null, filters: opts.filters || [],
      directory: props.includes('openDirectory'), multiple: props.includes('multiSelections')
    });
    return { canceled: !files?.length, filePaths: files || [] };
  },
  showSaveDialog: async (parent, opts) => {
    if (!(parent instanceof BrowserWindow)) opts = parent;
    const file = await host.call('dialog.save', { title: opts.title || null, defaultPath: opts.defaultPath || null, filters: opts.filters || [] });
    return { canceled: !file, filePath: file || undefined };
  }
};

const shortcuts = new Map(); // accelerator → function
const globalShortcut = {
  register(accelerator, fn) {
    if (!accelerator) return false;
    shortcuts.set(accelerator, fn);
    host?.call('shortcut.register', { accelerator }).catch((e) => { shortcuts.delete(accelerator); console.warn('[shim] hotkey', accelerator, e.message); });
    return true; // Electron answers at once; a refused key is logged instead
  },
  unregister(accelerator) { shortcuts.delete(accelerator); tell('shortcut.unregister', { accelerator }); },
  unregisterAll() { shortcuts.clear(); tell('shortcut.unregisterAll', {}); },
  isRegistered: (accelerator) => shortcuts.has(accelerator)
};

// ---------- Sessions and page schemes ----------
//
//   session.fromPartition('persist:ytmusic')  → its own saved browser profile (Rust: data folder)
//   ses.protocol.handle('abc3d', fn)          → Rust asks us for every abc3d:// address
//
const powerMonitor = Object.assign(new EventEmitter(), { isOnBatteryPower: () => false, getSystemIdleTime: () => 0, getSystemIdleState: () => 'active' });
const schemes = new Map(); // scheme → (Request) => Response
const protocolApi = {
  handle: (scheme, fn) => { schemes.set(String(scheme), fn); },
  unhandle: (scheme) => { schemes.delete(String(scheme)); },
  isProtocolHandled: (scheme) => schemes.has(String(scheme)),
  registerSchemesAsPrivileged: () => {} // Rust registers abc3d when the app starts (main.rs)
};
class Session {
  constructor(partition) {
    this.partition = partition;
    this._ua = '';
    this.protocol = protocolApi;
    // Anything this session can't do yet just does nothing (with a note in the log).
    return new Proxy(this, { get: (t, k) => (k in t || typeof k === 'symbol' || k === 'then' ? t[k] : stub(`session.${String(k)}`)) });
  }
  getUserAgent() { return this._ua; }
  setUserAgent(ua) { this._ua = String(ua || ''); }
  setPermissionRequestHandler() {}
  setPermissionCheckHandler() {}
  setDevicePermissionHandler() {}
  async clearCache() {}
  async clearStorageData() {}
}
const sessions = new Map();
const session = {
  defaultSession: new Session(''),
  fromPartition: (p = '') => {
    const key = String(p);
    if (!key) return session.defaultSession;
    if (!sessions.has(key)) sessions.set(key, new Session(key));
    return sessions.get(key);
  }
};
const protocol = protocolApi;

// Rust → here: { method, url, headers, body (base64) } → main.js's handler → { status, headers, body }.
async function protocolRequest(req) {
  const scheme = String(req.url).split(':')[0];
  const fn = schemes.get(scheme);
  if (!fn) return { status: 404, headers: {}, body: '' };
  const hasBody = req.body && !/^(GET|HEAD)$/i.test(req.method || 'GET');
  const request = new Request(req.url, { method: req.method || 'GET', headers: req.headers || {}, body: hasBody ? Buffer.from(req.body, 'base64') : undefined });
  const res = await fn(request);
  const headers = {};
  res.headers?.forEach?.((v, k) => { headers[k] = v; });
  return { status: res.status || 200, headers, body: Buffer.from(await res.arrayBuffer()).toString('base64') };
}

// ---------- Screenshots ----------
// Rust grabs the screens or windows (xcap) into raw files; they become pictures here.
const desktopCapturer = {
  async getSources({ types = ['screen'], thumbnailSize } = {}) {
    let list = [];
    try {
      list = await host.call('capture.sources', { types });
    } catch (e) {
      console.warn('[shim] screenshots failed:', e.message);
      return [];
    }
    return list.map((src) => {
      let thumbnail = new Bitmap(0, 0, Buffer.alloc(0));
      try {
        if (src.file) thumbnail = new Bitmap(src.width, src.height, fs.readFileSync(src.file)).fitInside(thumbnailSize);
      } catch (e) { console.warn('[shim] screenshot file:', e.message); }
      try { if (src.file) fs.unlinkSync(src.file); } catch { /* already gone */ }
      return { id: src.id, name: src.name, display_id: String(src.display_id ?? ''), thumbnail, appIcon: null };
    });
  }
};

// ---------- Updates (stands in for electron-updater's autoUpdater) ----------
//
//   checkForUpdates ─► Rust update.check (latest-tauri.json on the newest Release, signature checked)
//        └─ found ─► update.download (progress events) ─► 'update-downloaded'
//   quitAndInstall ─► normal quit (llama-server stops) ─► update.install (installer reopens the app)
const autoUpdater = Object.assign(new EventEmitter(), {
  autoDownload: true,
  autoInstallOnAppQuit: false, // the Tauri installer reopens the app, so only on "Update now"
  logger: null,
  async checkForUpdates() {
    this.emit('checking-for-update');
    try {
      const info = await host.call('update.check', {});
      if (!info) { this.emit('update-not-available', {}); return null; }
      this.emit('update-available', info);
      if (this.autoDownload) this.downloadUpdate().catch(() => {});
      return { updateInfo: info };
    } catch (e) {
      this.emit('error', e);
      throw e;
    }
  },
  async downloadUpdate() {
    try {
      const info = await host.call('update.download', {});
      this.emit('update-downloaded', info);
    } catch (e) { this.emit('error', e); }
  },
  checkForUpdatesAndNotify() { return this.checkForUpdates(); },
  quitAndInstall() { app._installUpdate = true; app.quit(); },
  setFeedURL() {}
});

// ---------- Notifications ----------
class Notification extends EventEmitter {
  static isSupported() { return !!host; }
  constructor(opts = {}) { super(); this.opts = opts; }
  show() {
    // Windows toasts from Tauri can't report a click yet, so 'click' never fires.
    tell('notify', { title: String(this.opts.title || app.name), body: String(this.opts.body || '') });
    this.emit('show');
  }
  close() {}
}

// ---------- Values that cross to the webview ----------
// Buffers and typed arrays become { __abcBytes: base64 } (the page turns them back into Uint8Array).
function encode(value) {
  if (value === undefined) return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { __abcBytes: Buffer.from(value).toString('base64') };
  if (value instanceof ArrayBuffer) return { __abcBytes: Buffer.from(value).toString('base64') };
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return { message: value.message };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    if (typeof value.toJSON === 'function') return encode(value.toJSON());
    const out = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined && typeof v !== 'function') out[k] = encode(v);
    return out;
  }
  return typeof value === 'function' ? null : value;
}

// Events Rust sends to the host about the app as a whole.
function onHostEvent(name, data = {}) {
  switch (name) {
    case 'window': windows.get(data.label)?._event(data.name, data); break;
    case 'menu': {
      const item = menuClicks.get(data.id);
      if (item) { if (item.type === 'checkbox') item.checked = !item.checked; item.click(item, null, {}); }
      break;
    }
    case 'tray': tray?.emit(data.name, {}, tray?._bounds || {}); break;
    case 'shortcut': shortcuts.get(data.accelerator)?.(); break;
    case 'displays': if (host?.hello) host.hello.displays = data.displays; screen.emit('display-metrics-changed'); break;
    case 'second-instance': app.emit('second-instance', {}, data.argv || [], data.cwd || ''); break;
    case 'quit': app.quit(); break;
    case 'proc-exit': serverProcs.onExit(data); break;
    case 'chat-token': rust.onEvent(name, data); break;
    case 'update-progress': autoUpdater.emit('download-progress', { percent: data.percent || 0, transferred: data.transferred || 0, total: data.total || 0 }); break;
    default: break;
  }
}

module.exports = {
  app, ipcMain, BrowserWindow, Menu, Tray, nativeImage, shell, clipboard, dialog, globalShortcut, screen,
  safeStorage, powerMonitor, session, protocol, desktopCapturer, Notification, autoUpdater,
  // for node-host.js
  _attach: attach, _onHostEvent: onHostEvent, _protocolRequest: protocolRequest, _encode: encode, _ready: () => app._setReady()
};
