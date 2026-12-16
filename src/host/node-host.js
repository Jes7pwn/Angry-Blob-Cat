// node-host.js
// ------------------------------------------------------------
// 🦀 Stage 1 of the Rust plan: the hidden Node.js helper.
//
// The Tauri app (Rust) starts this file with Node.js. It loads the same
// main.js the Electron app uses, with a pretend "electron" (electron-shim.js),
// and talks to Rust with one JSON message per line:
//
//   Rust ──stdin──►  { t:'hello' }   monitors, paths, the safeStorage key
//                    { t:'invoke' }  a window called window.assistant.something
//                    { t:'ask' }     Rust needs the app during an answer (run a tool…)
//                    { t:'reply' }   the answer to one of our calls
//                    { t:'event' }   a window moved, a tray item was clicked…
//   Rust ◄─stdout──  { t:'call' }    please do this (show a window, open a dialog…)
//                    { t:'reply' }   the answer to an invoke
//
// console.log goes to stderr, so it can never mix with the messages.
// ------------------------------------------------------------

const Module = require('module');
const path = require('path');
const readline = require('readline');

const shim = require('./electron-shim');

// 1. Our messages use the real stdout; everything else printed goes to stderr (Rust logs it).
const writeOut = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(process.stderr);
const send = (msg) => writeOut(`${JSON.stringify(msg)}\n`);

// 2. require('electron') gets the shim. electron-updater needs the real Electron,
//    so it gets the shim's autoUpdater (Rust: tauri-plugin-updater).
const realLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'electron') return shim;
  if (request === 'electron-updater') return { autoUpdater: shim.autoUpdater };
  return realLoad.call(this, request, parent, isMain);
};

// 3. Calls to Rust, each with an id so the answer finds its way back.
let nextId = 1;
const waiting = new Map();
function call(op, args = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    send({ t: 'call', id, op, args });
  });
}

const host = { call, send, hello: null };

// A page asked for an address of a scheme main.js serves itself (abc3d://…).
async function onProtocol({ id, req }) {
  try {
    send({ t: 'reply', id, ok: true, value: await shim._protocolRequest(req) });
  } catch (e) {
    send({ t: 'reply', id, ok: true, value: { status: 500, headers: {}, body: Buffer.from(String(e?.message || e)).toString('base64') } });
  }
}

// Rust asks the app's own code something during an answer (src/host/rust.js handlers).
async function onAsk({ id, kind, data }) {
  try {
    send({ t: 'reply', id, ok: true, value: (await require('./rust').answer(kind, data)) ?? null });
  } catch (e) {
    send({ t: 'reply', id, ok: false, error: e?.name === 'AbortError' ? 'AbortError' : String(e?.message || e) });
  }
}

async function onInvoke({ id, label, channel, args }) {
  try {
    const value = await shim.ipcMain._invoke(label, channel, args || []);
    send({ t: 'reply', id, ok: true, value: shim._encode(value) });
  } catch (e) {
    send({ t: 'reply', id, ok: false, error: `Error invoking remote method '${channel}': ${e?.message || e}` });
  }
}

let started = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.t === 'hello' && !started) {
    started = true;
    host.hello = msg;
    if (msg.argv) process.argv.push(...msg.argv);
    shim._attach(host);
    require(path.join(__dirname, '..', 'main.js'));
    shim._ready(); // app.whenReady() resolves now
    send({ t: 'ready' });
  } else if (msg.t === 'invoke') onInvoke(msg);
  else if (msg.t === 'protocol') onProtocol(msg);
  else if (msg.t === 'ask') onAsk(msg);
  else if (msg.t === 'reply') {
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.ok) w.resolve(msg.value); else w.reject(new Error(msg.error || 'failed'));
  } else if (msg.t === 'event') shim._onHostEvent(msg.name, msg.data);
});

// Rust closed our stdin: the app is gone, so we go too.
process.stdin.on('end', () => shim.app.quit());
process.on('uncaughtException', (e) => console.error('[host] uncaught:', e));
process.on('unhandledRejection', (e) => console.error('[host] unhandled:', e));
