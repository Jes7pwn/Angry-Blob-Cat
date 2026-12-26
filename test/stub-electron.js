// test/stub-electron.js
// ------------------------------------------------------------
// The tests run in plain Node.js, not inside Electron, so
// require('electron') would fail. This file swaps in a pretend
// "electron" that does nothing, so our modules can load.
//
//   test file ─► require('./stub-electron') ─► require('../src/tools')
//                     (fake electron ready)       (loads fine now)
// ------------------------------------------------------------
const Module = require('module');
const os = require('os');

const noop = () => {};
// Any property you ask for is a do-nothing function (that also has do-nothing properties).
const anything = () => new Proxy(noop, { get: () => anything(), apply: () => undefined });

// A pretend lock in the shape of the real one ("v10" + scrambled bytes). Tests can switch it off.
const flip = (buf) => Buffer.from(buf.map((b) => b ^ 0x5a));
const safeStorage = {
  available: true,
  isEncryptionAvailable: () => safeStorage.available,
  encryptString: (text) => Buffer.concat([Buffer.from('v10'), flip(Buffer.from(text, 'utf8'))]),
  decryptString: (buf) => flip(buf.subarray(3)).toString('utf8')
};

const fakeElectron = new Proxy({}, {
  get: (_target, key) => {
    if (key === 'app') return { getPath: () => os.tmpdir(), isPackaged: false, on: noop, getVersion: () => '0.0.0' };
    if (key === 'safeStorage') return safeStorage;
    return anything();
  }
});

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.call(this, request, ...rest);
};
