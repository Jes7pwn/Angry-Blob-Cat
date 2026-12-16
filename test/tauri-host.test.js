// test/tauri-host.test.js
// 🦀 Stage 1 of the Rust plan: the hidden Node helper that the Tauri app runs.
// This test plays the part of Rust (Tauri): it starts src/host/node-host.js,
// says hello, answers its calls, and checks that window.assistant calls work.
//
//   test (pretend Rust) ──hello / invoke──► node-host.js ──► main.js
//   test (pretend Rust) ◄──call / reply───  node-host.js
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

function startHost() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-host-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'host', 'node-host.js')], {
    env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), XDG_CONFIG_HOME: path.join(home, '.config') },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  child.stdin.on('error', () => {}); // the helper may already be gone when the test ends
  const write = (msg) => { if (!child.killed && child.stdin.writable) child.stdin.write(`${JSON.stringify(msg)}\n`); };
  const calls = [];
  const replies = new Map();
  let ready;
  const readyP = new Promise((r) => { ready = r; });
  let log = '';
  child.stderr.on('data', (d) => { log += d; });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line); // every stdout line must be a message (console.log goes to stderr)
    if (msg.t === 'ready') ready();
    if (msg.t === 'call') {
      calls.push(msg);
      // The cat's click menu: pretend the user picks "Chat here (small)", then the menu closes.
      if (msg.op === 'menu.popup') {
        const item = msg.args.items.find((i) => /Chat here/.test(i.label));
        if (item) write({ t: 'event', name: 'menu', data: { id: item.id } });
      }
      write({ t: 'reply', id: msg.id, ok: true, value: msg.op === 'win.create' ? true : null });
    }
    if (msg.t === 'reply') replies.get(msg.id)?.(msg);
  });
  let nextId = 1;
  const invoke = (channel, args = [], label = 'w1') => new Promise((resolve) => {
    const id = nextId++;
    replies.set(id, resolve);
    write({ t: 'invoke', id, label, channel, args });
  });
  const key = crypto.randomBytes(32).toString('base64');
  write({ t: 'hello', pid: 1, osCryptKey: key, displays: [], argv: ['--hidden'] });
  return { child, calls, invoke, ready: readyP, home, log: () => log };
}

test('the Node helper loads main.js and answers window.assistant calls', { timeout: 60000 }, async (t) => {
  const h = startHost();
  t.after(async () => {
    const gone = new Promise((r) => h.child.once('exit', r));
    h.child.kill();
    await gone;
    fs.rmSync(h.home, { recursive: true, force: true });
  });
  await h.ready;

  // getSettings → settings:get
  const settings = await h.invoke('settings:get');
  assert.strictEqual(settings.ok, true, h.log());
  assert.strictEqual(typeof settings.value, 'object');
  assert.ok('services' in settings.value);

  // A channel nobody answers fails the same way Electron does.
  const missing = await h.invoke('nope:nothing');
  assert.strictEqual(missing.ok, false);
  assert.match(missing.error, /Error invoking remote method 'nope:nothing'/);

  // main.js opened its windows (chat + floating cat) and the tray through Rust.
  const ops = h.calls.map((c) => c.op);
  assert.ok(ops.filter((o) => o === 'win.create').length >= 2, `windows: ${ops.join(', ')}`);
  assert.ok(ops.includes('win.load'));
  assert.ok(ops.includes('tray.create'));
  // Every window asks for the bridge, so window.assistant exists there.
  assert.ok(h.calls.filter((c) => c.op === 'win.create').every((c) => c.args.bridge === true));

  // Clicking the floating cat shows its own menu (not the browser one), and the pick comes back.
  const clicked = await h.invoke('buddy:clicked', [], 'w2');
  assert.strictEqual(clicked.ok, true, h.log());
  assert.strictEqual(clicked.value, 'mini');
  const popup = h.calls.find((c) => c.op === 'menu.popup');
  assert.ok(popup && popup.args.label, 'menu.popup names the window it opens over');
});

test('safeStorage in the helper reads and writes Electron\'s "v10" format', () => {
  // Load the shim on its own with a known key.
  const shim = require('../src/host/electron-shim');
  const key = crypto.randomBytes(32);
  shim._attach({ hello: { osCryptKey: key.toString('base64') }, call: async () => null });
  const box = shim.safeStorage.encryptString('sk-test-123');
  assert.strictEqual(box.subarray(0, 3).toString(), 'v10');
  assert.strictEqual(shim.safeStorage.decryptString(box), 'sk-test-123');
  // Made the way Chromium does it (nonce 12, AES-256-GCM, tag at the end): still opens.
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const chromium = Buffer.concat([Buffer.from('v10'), nonce, c.update('ghp_abc', 'utf8'), c.final(), c.getAuthTag()]);
  assert.strictEqual(shim.safeStorage.decryptString(chromium), 'ghp_abc');
});
