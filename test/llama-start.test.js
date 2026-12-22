// test/llama-start.test.js
// 🦙 llama-server must start even when "Your own models folder" is gone, and when it does
// stop, the app says why instead of only "code 1".
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const llamaServer = require('../src/local/llama-server');
const { serverReason } = require('../src/local/model-errors');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-start-'));
const gone = path.join(dir, 'snapshots', '3260a77d');
const S = (llamacpp) => ({ model: 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS', speed: {}, llamacpp });

test('a models folder that exists is passed on; a missing one (or a file) is left out', () => {
  const file = path.join(dir, 'a.gguf');
  fs.writeFileSync(file, '');
  assert.ok(llamaServer.args(S({ modelsDir: dir }), 'p.ini').includes('--models-dir'));
  for (const modelsDir of [gone, file, '']) {
    assert.ok(!llamaServer.args(S({ modelsDir }), 'p.ini').includes('--models-dir'));
    assert.deepStrictEqual(llamaServer.scanModels(modelsDir), []);
  }
});

test('the folder coming back counts as a change, so Save restarts the server', () => {
  const s = S({ modelsDir: path.join(dir, 'later') });
  const before = llamaServer.configKey(s);
  fs.mkdirSync(s.llamacpp.modelsDir);
  assert.notStrictEqual(llamaServer.configKey(s), before);
});

test('the reason comes from the newest error line of the log', () => {
  const log = [
    '0.00.111.711 I srv  server_run_r: starting server in router mode.',
    "0.00.173.919 E srv  server_run_r: failed to initialize router models: error: 'D:\\x' does not exist or is not a directory", ''
  ].join('\r\n');
  assert.strictEqual(serverReason(log), "failed to initialize router models: error: 'D:\\x' does not exist or is not a directory");
  assert.strictEqual(serverReason('0.00.1 I srv  main: Everything is fine'), '');
  assert.strictEqual(serverReason(''), '');
});

test('an mmproj file is never used as a helper model', () => {
  for (const model of ['D:\\hub\\snap\\mmproj-BF16.gguf', 'mmproj-F16.gguf', '/m/mmproj.gguf']) {
    assert.doesNotMatch(llamaServer.presetText(S({ draft: { mode: 'model', model } })), /model-draft|spec-/);
  }
  assert.match(llamaServer.presetText(S({ draft: { mode: 'model', model: '/mmproj-tests/small.gguf' } })), /model-draft/);
});

// A stand-in that behaves like the real one did: it quits with code 1 if --models-dir is missing.
test('start: runs with the folder gone, and a real failure is explained', { skip: process.platform === 'win32' }, async () => {
  const exe = path.join(dir, 'llama-server');
  fs.writeFileSync(exe, `#!${process.execPath}
const a = process.argv, at = (f) => a[a.indexOf(f) + 1];
if (a.includes('--bad-flag')) { console.log('0.00.1 E srv  main: invalid argument: --bad-flag'); process.exit(1); }
if (a.includes('--models-dir') && !require('fs').existsSync(at('--models-dir'))) { console.log("0.00.1 E srv  server_run_r: '" + at('--models-dir') + "' does not exist"); process.exit(1); }
require('http').createServer((q, r) => r.end('{"status":"ok"}')).listen(Number(at('--port')), '127.0.0.1');
`, { mode: 0o755 });
  llamaServer.configure({ userData: dir });
  const cfg = { url: 'http://127.0.0.1:19931', exePath: exe, modelsDir: gone, embedServer: false };
  try {
    assert.strictEqual((await llamaServer.start(S(cfg))).ok, true);
    await llamaServer.stop();
    const r = await llamaServer.start(S({ ...cfg, extraArgs: '--bad-flag' }));
    assert.strictEqual(r.ok, false);
    assert.match(r.message, /stopped: invalid argument: --bad-flag/);
  } finally { await llamaServer.stop(); }
});
