// test/model-log.test.js
// 📒 model-loads.log: every load and unload gets a dated line, also the ones llama-server
// does by itself, and nothing private ends up in it.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const log = require('../src/local/model-log');

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'abc-log-'));
const nobody = () => 'http://127.0.0.1:9'; // nothing listens there
const open = (dir, url = nobody) => log.start({ userData: dir, version: '1.2.3', url });
const read = (dir) => fs.readFileSync(path.join(dir, log.NAME), 'utf8');
const events = (dir) => read(dir).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/^\S+ \S+ \S+ {2}/, '').replace(/ {2,}/g, ' | '));
async function until(ok) {
  for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 25)); }
  assert.fail('waited 5 seconds');
}

test('a line starts with the PC\'s own date and time', () => {
  const dir = folder();
  open(dir);
  log.close();
  assert.match(read(dir), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} [+-]\d\d:\d\d {2}NEKO STARTED {8,}v1\.2\.3$/m);
});

test('load, idle unload, reload, asked unload, failed load', () => {
  const dir = folder();
  open(dir);
  for (const s of ['loading', 'loading', 'loaded', 'sleeping', 'loading', 'loaded']) log.seen('A', s);
  log.unloadAsked('you clicked Unload');
  log.seen('A', 'unloaded');
  log.seen('B', 'unloaded'); // never loaded: nothing to say
  log.seen('B', 'loading');
  log.seen('B', 'unloaded', { exitCode: 1 });
  log.close();
  const e = events(dir);
  assert.deepStrictEqual(e.map((l) => l.split(' | ')[0]), ['NEKO STARTED', 'LOADING', 'LOADED', 'UNLOADED', 'LOADING', 'LOADED', 'UNLOAD ASKED', 'UNLOADED', 'LOADING', 'LOAD FAILED', 'NEKO CLOSED']);
  assert.match(e[3], /by itself/);
  assert.match(e[7], /Neko asked: you clicked Unload/);
});

test('after a crash the next start says so; after a normal close or a PC shutdown it does not', () => {
  const dir = folder();
  open(dir);
  log.seen('A', 'loading');
  fs.appendFileSync(path.join(dir, log.NAME), '\0\0\0'); // what a power loss can leave behind
  open(dir);
  assert.match(events(dir).at(-1), /^NEKO STARTED.*did not end normally/);
  log.close();
  open(dir);
  assert.doesNotMatch(events(dir).at(-1), /did not end/);
  log.shutdown();
  open(dir);
  assert.doesNotMatch(events(dir).at(-1), /did not end/);
  log.close();
});

test('closing names the models that go with it, but not those in a server you run yourself', () => {
  for (const [ours, want] of [[true, /this unloads: A, memory/], [false, /this unloads: memory; still loaded.*: A/]]) {
    const dir = folder();
    open(dir);
    log.seen('A', 'loaded');
    log.seen('memory', 'loaded', { own: true });
    log.close(ours);
    assert.match(events(dir).at(-1), want);
  }
});

test('one entry stays one line, and a full log starts again', () => {
  const dir = folder();
  open(dir);
  log.write('X', 'a\nb', 'c\r\nd');
  assert.strictEqual(events(dir).at(-1), 'X | a b | (c d)');
  fs.appendFileSync(path.join(dir, log.NAME), 'x'.repeat(log.MAX_BYTES) + '\n');
  log.write('AFTER');
  log.close();
  assert.ok(fs.existsSync(path.join(dir, 'model-loads.old.log')));
  assert.deepStrictEqual(events(dir).map((l) => l.split(' | ')[0]), ['AFTER', 'NEKO CLOSED']);
});

// The messages below are copied from a real llama-server (build 13636).
test('listens to llama-server, and notices when it is gone', async () => {
  const dir = folder();
  let stream;
  const server = http.createServer((q, r) => {
    if (q.url === '/models/sse') { stream = r; r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.flushHeaders(); return; }
    r.end(JSON.stringify({ data: [{ id: 'early', status: { value: 'loaded', args: ['--api-key', 'FAKE-SECRET'] } }, { id: 'A', status: { value: 'unloaded' } }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  open(dir, () => `http://127.0.0.1:${port}`);
  await until(() => stream && /early/.test(read(dir)));
  stream.write('data: {"model":"A","event":"model_status","data":{"status":"loading"}}\n\ndata: {"model":"A","event":"status_change","data":{"status":"load');
  stream.write('ed","info":{"note":"PRIVATE"}}}\n\ndata: {"model":"A","event":"status_change","data":{"status":"unloaded","exit_code":0}}\n\n');
  await until(() => /UNLOADED/.test(read(dir)));
  server.close();
  server.closeAllConnections();
  await until(() => /UNLOADED +early/.test(read(dir)));
  log.close();
  assert.deepStrictEqual(events(dir).map((l) => l.split(' | ').slice(0, 2).join(' ')), ['NEKO STARTED v1.2.3', 'LOADED early', 'LOADING A', 'LOADED A', 'UNLOADED A', 'UNLOADED early', 'NEKO CLOSED (no model was loaded)']);
  assert.doesNotMatch(read(dir), /FAKE-SECRET|PRIVATE/);
});

test('an old llama-server without live messages is asked every few seconds instead', async () => {
  const dir = folder();
  const server = http.createServer((q, r) => {
    if (q.url === '/models/sse') { r.writeHead(404); return r.end('{}'); }
    r.end(JSON.stringify({ data: [{ id: 'A', status: { value: 'loaded' } }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  open(dir, () => `http://127.0.0.1:${port}`);
  await until(() => /LOADED {2,}A/.test(read(dir)));
  log.close();
  server.close();
  server.closeAllConnections();
});

// The memory-search model has its own small server: started = loading, ended = unloaded.
test('the memory-search model is logged too', { skip: process.platform === 'win32' }, async () => {
  const dir = folder();
  const exe = path.join(dir, 'llama-server');
  fs.writeFileSync(exe, `#!${process.execPath}
const a = process.argv;
require('http').createServer((q, r) => r.end('{"status":"ok"}')).listen(Number(a[a.indexOf('--port') + 1]), '127.0.0.1');
`, { mode: 0o755 });
  const llamaServer = require('../src/local/llama-server');
  llamaServer.configure({ userData: dir });
  open(dir);
  try {
    await llamaServer.ensureEmbed({ speed: {}, llamacpp: { exePath: exe, embedUrl: 'http://127.0.0.1:19942' } });
    await until(() => / LOADED .*memory search/.test(read(dir)));
  } finally { await llamaServer.stop(); }
  await until(() => /UNLOADED .*memory search.*Neko stopped its server/.test(read(dir)));
  log.close();
  assert.strictEqual(events(dir).length, 5);
});
