// webview-bridge.js
// ------------------------------------------------------------
// 🦀 Stage 1 of the Rust plan: preload.js, unchanged, inside a Tauri window.
//
// Rust runs this file in every app window before the page's own scripts,
// followed by the text of src/preload.js. preload.js asks for
// require('electron'); this file hands it a pretend ipcRenderer that
// talks to Rust, so window.assistant works exactly as in Electron:
//
//   page ─ window.assistant.listModels() ─► ipcRenderer.invoke('models:list')
//        ─► Tauri invoke('abc_invoke') ─► Rust ─► Node helper ─► main.js
//
//   main.js webContents.send('chat:token', piece) ─► Rust ─► window.__abcEmit(...)
//        ─► every ipcRenderer.on('chat:token') listener
// ------------------------------------------------------------
(function () {
  if (window.__abcBridge) return; // once per page
  const listeners = new Map(); // channel → Set of functions

  // { __abcBytes: base64 } from the helper turns back into bytes.
  const decode = (v) => {
    if (Array.isArray(v)) return v.map(decode);
    if (v && typeof v === 'object') {
      if (typeof v.__abcBytes === 'string') return Uint8Array.from(atob(v.__abcBytes), (c) => c.charCodeAt(0));
      const out = {};
      for (const k of Object.keys(v)) out[k] = decode(v[k]);
      return out;
    }
    return v;
  };
  // Bytes going the other way (rare: a pasted picture) become the same shape.
  const encode = (v) => {
    if (v instanceof ArrayBuffer) v = new Uint8Array(v);
    if (ArrayBuffer.isView(v)) {
      let s = '';
      const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      return { __abcBytes: btoa(s) };
    }
    if (Array.isArray(v)) return v.map(encode);
    if (v && typeof v === 'object' && !(v instanceof Date)) { const o = {}; for (const k of Object.keys(v)) if (typeof v[k] !== 'function') o[k] = encode(v[k]); return o; }
    return v;
  };

  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const event = { sender: null };
  const ipcRenderer = {
    invoke: (channel, ...args) => invoke('abc_invoke', { channel, args: encode(args) }).then(decode, (e) => { throw new Error(typeof e === 'string' ? e : e?.message || String(e)); }),
    send: (channel, ...args) => { invoke('abc_invoke', { channel, args: encode(args) }).catch(() => {}); },
    on(channel, fn) { if (!listeners.has(channel)) listeners.set(channel, new Set()); listeners.get(channel).add(fn); return ipcRenderer; },
    once(channel, fn) { const w = (...a) => { ipcRenderer.removeListener(channel, w); fn(...a); }; return ipcRenderer.on(channel, w); },
    removeListener(channel, fn) { listeners.get(channel)?.delete(fn); return ipcRenderer; },
    off(channel, fn) { return ipcRenderer.removeListener(channel, fn); },
    removeAllListeners(channel) { listeners.delete(channel); return ipcRenderer; }
  };
  // Rust calls this for every webContents.send aimed at this window.
  window.__abcEmit = (channel, args) => {
    const set = listeners.get(channel);
    if (!set) return;
    const values = decode(args || []);
    for (const fn of [...set]) { try { fn(event, ...values); } catch (e) { console.error('[bridge]', channel, e); } }
  };

  // Electron shows no right-click menu unless the app makes one; WebView2 shows
  // Back / Refresh / Print. Turn that off (the page's own right-click code still runs).
  // Text boxes keep it: there it shows spelling fixes and Cut / Copy / Paste.
  window.addEventListener('contextmenu', (e) => {
    if (!e.target.closest?.('textarea, input')) e.preventDefault();
  });

  const contextBridge = { exposeInMainWorld: (name, api) => { window[name] = api; } };
  // WebView2 doesn't give a dropped file's path; part 2 of Stage 1 brings it from Tauri's drop event.
  // Files dragged onto the window. Tauri catches the drop to learn the real paths
  // (Rust: drop_into_page), then we replay dragenter / dragover / drop / dragleave
  // on the element under the mouse, with dataTransfer.files = [{ name, path }].
  window.__abcDrop = (kind, files, x, y) => {
    const ratio = window.devicePixelRatio || 1;
    const at = x >= 0 ? document.elementFromPoint(x / ratio, y / ratio) : null;
    const target = at || window.__abcDropTarget || document.body;
    if (kind === 'dragenter' || kind === 'dragover') window.__abcDropTarget = target;
    if (kind === 'dragenter') window.__abcDropFiles = files;
    const list = kind === 'drop' ? files : (window.__abcDropFiles || []);
    const ev = new Event(kind, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: list, items: [], types: list.length ? ['Files'] : [], dropEffect: 'copy' } });
    target.dispatchEvent(ev);
    if (kind === 'drop' || kind === 'dragleave') { window.__abcDropTarget = null; window.__abcDropFiles = null; }
  };

  const webUtils = { getPathForFile: (file) => (file && file.path) || '' };
  window.__abcBridge = { require: (m) => { if (m === 'electron') return { ipcRenderer, contextBridge, webUtils }; throw new Error(`Cannot find module '${m}'`); } };
})();
