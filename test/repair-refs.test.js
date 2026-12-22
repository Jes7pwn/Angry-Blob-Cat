// 🩹 A blank refs/main (PC crashed while saving it) is repaired before llama-server starts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const llamaServer = require('../src/local/llama-server');
const modelErrors = require('../src/local/model-errors');

const A = '3260a77d6f04ad2a5b227b1915b6a1d148140fad';
const B = 'c099eb48e663fd284577b04978a94ffccb261841';
const NULS = Buffer.alloc(40); // what was really on David's disk, 2026-12-22

// snapshots: { commit: ['file', …] }. Returns { cacheDir, ref }.
function cache({ ref, snapshots, hub = false }) {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-refs-'));
  const dir = path.join(cacheDir, hub ? 'hub' : '', 'models--unsloth--Qwen4-35B-A3B-GGUF');
  fs.mkdirSync(path.join(dir, 'refs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'snapshots'));
  const refFile = path.join(dir, 'refs', 'main');
  if (ref !== undefined) fs.writeFileSync(refFile, ref);
  for (const [commit, files] of Object.entries(snapshots)) {
    for (const f of files) {
      const p = path.join(dir, 'snapshots', commit, f);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'GGUF');
    }
  }
  return { cacheDir, ref: refFile };
}
const MODEL = ['mmproj-BF16.gguf', 'UD-IQ4_XS/Qwen4-00001-of-00002.gguf'];

test('🩹 40 zero bytes or an empty file become the snapshot folder\'s name', () => {
  for (const [ref, hub] of [[NULS, false], ['', false], [NULS, true]]) {
    const c = cache({ ref, hub, snapshots: { [A]: MODEL } });
    assert.deepEqual(llamaServer.repairRefs(c), ['models--unsloth--Qwen4-35B-A3B-GGUF']);
    assert.equal(fs.readFileSync(c.ref, 'utf8'), A);
    assert.deepEqual(llamaServer.repairRefs(c), []); // nothing left to do
  }
});

test('🩹 anything uncertain is left alone', () => {
  const same = (opts) => {
    const c = cache(opts);
    assert.deepEqual(llamaServer.repairRefs(c), []);
    assert.deepEqual(fs.readFileSync(c.ref), Buffer.from(opts.ref));
  };
  same({ ref: B, snapshots: { [A]: MODEL } });                 // has text
  same({ ref: NULS, snapshots: { [A]: MODEL, [B]: MODEL } });  // which one?
  same({ ref: NULS, snapshots: { [A]: ['mmproj-BF16.gguf'] } }); // no model in it
  same({ ref: NULS, snapshots: { 'not-a-commit': MODEL } });
  const none = cache({ snapshots: { [A]: MODEL } });           // no refs/main at all
  assert.deepEqual(llamaServer.repairRefs(none), []);
  assert.equal(fs.existsSync(none.ref), false);
  assert.deepEqual(llamaServer.repairRefs({ cacheDir: '/no/such/folder' }), []);
  assert.deepEqual(llamaServer.repairRefs({}), []);
});

test('🩹 the repair is done by the time llama-server runs', { skip: process.platform === 'win32' }, async () => {
  const c = cache({ ref: NULS, snapshots: { [A]: MODEL } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-start-'));
  const seen = path.join(dir, 'seen');
  const exePath = path.join(dir, 'llama-server');
  fs.writeFileSync(exePath, `#!/bin/sh\ncat "$LLAMA_CACHE"/models--*/refs/main > "${seen}"\nexit 1\n`, { mode: 0o755 });
  const free = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => free.once('listening', r));
  const { port } = free.address();
  await new Promise((r) => free.close(r));
  llamaServer.configure({ userData: dir });
  await llamaServer.start({ model: '', routing: {}, speed: {}, llamacpp: { url: `http://127.0.0.1:${port}`, exePath, cacheDir: c.cacheDir, embedServer: false } });
  assert.equal(fs.readFileSync(seen, 'utf8'), A);
});

test('🩺 the log of that failure → "can\'t find its file"', () => {
  const name = 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS';
  const log = [
    `5.00.481.644 I srv          load: spawning server instance with name=${name} on port 54685`,
    `[54685] 0.00.125.084 I srv    load_model: loading model ''`,
    '[54685] 0.00.125.205 E llama_model_load_from_file_impl: exactly one out metadata, path_model, and file must be defined',
    `[54685] 0.00.125.206 E srv    load_model: failed to load model, ''`,
    '[54685] 0.00.126.310 E srv  server_run_i: exiting due to model loading error'
  ].join('\n');
  assert.match(modelErrors.diagnose(log, name), /can't find its file.*start it again/);
});
