// test/strata.test.js
// ⚡ Strata as the chat engine: a stand-in "strata" program and server (same commands, same answers
// as the real 0.2.46), next to a stand-in llama-server that remembers what it was asked.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const strata = require('../src/local/strata-server');
const providers = require('../src/providers');
const llamaServer = require('../src/local/llama-server');
const slots = require('../src/model-slots');
const fitchat = require('../src/fitchat');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-strata-'));
const exe = path.join(dir, 'strata');
const calls = path.join(dir, 'calls.log');
const PORT = 19961;
const LLAMA = 19962;
strata.configure({ userData: dir });

fs.writeFileSync(path.join(dir, 'server.js'), `
let loaded = true, log = [], mode = {}, now = 0, peak = 0;
require('http').createServer((q, r) => { let b = ''; q.on('data', (d) => b += d).on('end', () => {
  if (q.url.startsWith('/mode?')) { mode = JSON.parse(decodeURIComponent(q.url.slice(6))); peak = 0; return r.end(); }
  if (q.url === '/peak') return r.end(String(peak));
  if (q.url === '/health') return void setTimeout(() => r.end(JSON.stringify({ service: 'strata', model: 'qwen4-served', loaded, images: true, max_context: 65536 })), mode.slowHealth || 0);
  if (q.url === '/log') return r.end(JSON.stringify(log));
  if (q.url === '/quit') { r.end(); process.exit(0); }
  log.push({ url: q.url, body: JSON.parse(b || '{}') });
  if (q.url.startsWith('/v1/unload') && mode.busy) { r.statusCode = 409; return r.end('{}'); }
  if (q.url.startsWith('/v1/unload')) { loaded = false; return r.end('{}'); }
  loaded = true; now++; peak = Math.max(peak, now);
  if (mode.poolFull > 0) { mode.poolFull--; now--; return r.end('data: {"error":{"message":"shared_kv_pool: out of physical pages (23741/32768 used, need 9893; increase STRATA_SHARED_KV_CELLS)"}}\\n\\n'); }
  setTimeout(() => { now--; r.end('data: {"choices":[{"delta":{"content":"Hi from Strata"}}]}\\n\\n: keep-alive\\n\\ndata: [DONE]\\n\\n'); }, mode.think || 0);
}); }).listen(${PORT}, '127.0.0.1');`);
fs.writeFileSync(exe, `#!${process.execPath}
const a = process.argv.slice(2), fs = require('fs');
fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
if (a.includes('--plan')) { console.log(JSON.stringify({ ok: true, plan: { download: { gb: 0.9, text: 'About 0.9 GB' }, warnings: ['This engine does not list --idle-unload.', 'may run slower'] } })); process.exit(); }
if (a.includes('--stop') && fs.existsSync(${JSON.stringify(path.join(dir, 'wont-stop'))})) { console.log('Could not stop angry-blob-cat: leftover_process_not_ended.'); process.exitCode = 1; }
else if (a.includes('--stop')) fetch('http://127.0.0.1:${PORT}/quit').catch(() => {});
else if (a.includes('Broken')) { console.log('    Downloading 10%'); console.error('strata: There is not enough free disk space.'); process.exitCode = 5; }
else if (a.includes('Stuck')) { console.log('    Downloading 1%'); setInterval(() => {}, 1000); }
else {
  console.log('    Loading the model');
  require('child_process').spawn(process.execPath, [${JSON.stringify(path.join(dir, 'server.js'))}], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] }).unref();
  const up = () => fetch('http://127.0.0.1:${PORT}/health').then(() => process.exit(0), () => setTimeout(up, 50)); up();
}`, { mode: 0o755 });

const S = (over = {}) => ({ model: 'strata:qwen4-35b-a3b/Balanced', speed: { keepAlive: '30m' }, routing: {},
  llamacpp: { url: `http://127.0.0.1:${LLAMA}`, contextSize: 16384 },
  strata: { on: true, model: 'qwen4-35b-a3b/Balanced', modelPath: '', dataDir: '', contextSize: 65536, port: PORT, exePath: exe, ...over } });

test('the command: this PC only, our own name, your files and idle time', () => {
  const a = strata.launchArgs(S({ modelPath: 'D:\\hf cache\\UD-Q4_K_XL', dataDir: 'D:\\s' })).join('|');
  assert.match(a, /--access\|local/);
  assert.match(a, /--model-path\|D:\\hf cache\\UD-Q4_K_XL\|--data-dir\|D:\\s\|--set\|idle-unload=1800/);
  assert.match(a, /--save-preset\|Angry Blob Cat\|--restart$/);
  assert.strictEqual(strata._test.idleSeconds('-1'), 0);
  assert.doesNotMatch(strata.launchArgs(S(), { plan: true }).join(' '), /save-preset|restart/); // a plan changes nothing
});

test('Qwen4 files llama.cpp already downloaded are offered', () => {
  const at = path.join(dir, 'models--unsloth--Qwen4-35B-A3B-GGUF', 'snapshots', 'abc', 'UD-Q4_K_XL');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf'), '');
  fs.writeFileSync(path.join(at, '..', 'mmproj-BF16.gguf'), '');
  assert.deepStrictEqual(strata.localFiles(dir).map((m) => [m.id, m.path]), [['qwen4-35b-a3b/UD-Q4_K_XL', at]]);
  assert.deepStrictEqual(strata.localFiles(path.join(dir, 'gone')), []);
});

test('names: never sent to llama.cpp, short in the chat', () => {
  assert.strictEqual(providers.parseSpec('strata:qwen4-35b-a3b/Balanced').provider, 'strata');
  assert.ok(!providers.isLocal('strata:x/y') && !providers.isCloud('strata:x/y'));
  assert.strictEqual(slots.short('strata:qwen4-35b-a3b/Balanced'), 'qwen4-35b-a3b/Balanced');
  assert.deepStrictEqual(llamaServer.draftPreset({ ...S(), llamacpp: { draft: { mode: 'mtp' } } }).sections, []);
  assert.strictEqual(providers.contextSize(S(), S().model), 65536);
  assert.strictEqual(providers.contextSize(S(), 'unsloth/x'), 16384);
});

test('a quick llama.cpp model rests while Strata is Main', () => {
  const pick = (quickModel) => providers.chooseModel({ ...S(), routing: { quickModel } }, { text: 'hi' });
  assert.strictEqual(pick('unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL'), S().model);
  assert.strictEqual(pick('claude:claude-haiku-5-5'), 'claude:claude-haiku-5-5');
});

test('its "too long" answers are understood', () => {
  const a = 'request exceeds the context window: prompt (20412 tokens) leaves no room to answer in the context (16384); requests are never truncated';
  const b = 'request exceeds the context window: the prompt (15900 tokens) leaves 484 of the 16384-token context, fewer than the 512 an answer needs';
  for (const [t, prompt] of [[a, 20412], [b, 15900]]) {
    assert.ok(fitchat.isOverflow(t));
    assert.deepStrictEqual(fitchat.overflowNumbers(t), { prompt, limit: 16384 });
  }
});

test('chat: starts Strata, the two engines take turns on the card, and only ours is stopped', { skip: process.platform === 'win32' }, async (t) => {
  let held = 'loaded';
  const asked = [];
  const llama = http.createServer((q, r) => {
    asked.push(q.url);
    if (q.url.startsWith('/models/unload')) held = 'unloaded';
    r.end(q.url === '/models' ? JSON.stringify({ data: [{ id: 'big', status: { value: held } }] })
      : q.url.startsWith('/v1/chat') ? 'data: {"choices":[{"delta":{"content":"Hi from llama"}}]}\n\n' : '{}');
  }).listen(LLAMA, '127.0.0.1');
  t.after(async () => { llama.closeAllConnections(); llama.close(); await fetch(`http://127.0.0.1:${PORT}/quit`).catch(() => {}); });
  const s = S();
  const ask = (spec) => providers.chat({ s, spec, messages: [{ role: 'user', content: 'hello' }], think: 'medium', onToken() {} });

  assert.deepStrictEqual(await strata.check(s), { gb: 0.9, text: 'About 0.9 GB', warnings: ['may run slower'] });
  assert.ok(!(await strata.health(s)).up);

  assert.strictEqual((await ask(s.model)).content, 'Hi from Strata');
  assert.ok(asked.includes('/models/unload?wait=1'), 'llama.cpp gave the card back first');
  assert.strictEqual((await strata.status(s))[0].status, 'loaded');

  assert.strictEqual((await ask('big')).content, 'Hi from llama');
  assert.strictEqual((await strata.status(s))[0].status, 'unloaded');
  const log = await (await fetch(`http://127.0.0.1:${PORT}/log`)).json();
  assert.strictEqual(log[0].body.model, 'qwen4-served');
  assert.strictEqual(log[0].body.reasoning_effort, 'medium');
  assert.match(log[1].url, /^\/v1\/unload/);

  await ask(s.model); // comes back without a second start
  const runs = () => fs.readFileSync(calls, 'utf8').trim().split('\n');
  assert.strictEqual(runs().filter((l) => /--save-preset/.test(l)).length, 1);
  await strata.stop(s);
  assert.strictEqual(runs().at(-1), 'launch --stop --preset Angry Blob Cat');
});

test('a start that fails says why; without the program it says how to get it', { skip: process.platform === 'win32' }, async () => {
  await assert.rejects(strata.start(S({ model: 'qwen4-35b-a3b/Broken' })), /could not start: There is not enough free disk space/);
  const home = process.env.HOME; const was = process.env.PATH;
  process.env.HOME = dir; process.env.PATH = '';
  try { await assert.rejects(strata.start(S({ exePath: '' })), /not installed yet/); } finally { process.env.HOME = home; process.env.PATH = was; }
  const off = S({ on: false });
  await assert.rejects(providers.chat({ s: off, spec: off.model, messages: [], onToken() {} }), /switched off/);
  assert.deepStrictEqual(await strata.status(off), []);
});

// ---------- One engine on the card at a time, also when something goes wrong ----------
const posix = { skip: process.platform === 'win32' };
const runs = () => fs.readFileSync(calls, 'utf8').trim().split('\n');
const starts = () => runs().filter((l) => /--save-preset/.test(l)).length;
const mode = (m) => fetch(`http://127.0.0.1:${PORT}/mode?${encodeURIComponent(JSON.stringify(m))}`);
const ask = (s, spec, more = {}) => providers.chat({ s, spec, messages: [{ role: 'user', content: 'hello' }], think: 'off', onToken() {}, ...more });
function fakeLlama(t, { stuck = false } = {}) {
  const seen = { asked: [], answering: 0 };
  let held = stuck ? 'loaded' : 'unloaded';
  const srv = http.createServer((q, r) => {
    seen.asked.push(q.url);
    if (q.url.startsWith('/models/unload') && !stuck) held = 'unloaded';
    if (!q.url.startsWith('/v1/chat')) { r.end(q.url === '/models' ? JSON.stringify({ data: [{ id: 'big', status: { value: held } }] }) : '{}'); return; }
    held = 'loaded'; seen.answering++;
    setTimeout(() => { seen.answering--; r.end('data: {"choices":[{"delta":{"content":"Hi from llama"}}]}\n\n'); }, 300);
  }).listen(LLAMA, '127.0.0.1');
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return seen;
}

test('Strata keeps its model: llama.cpp loads nothing next to it, and says why', posix, async (t) => {
  const seen = fakeLlama(t);
  const s = S();
  t.after(() => strata.stop(s));
  await ask(s, s.model);
  await mode({ busy: true });
  await assert.rejects(ask(s, 'big'), /Strata still has its model on the graphics card because it is answering/);
  assert.ok(!seen.asked.some((u) => u.startsWith('/v1/chat')));
  await mode({});
  assert.strictEqual((await ask(s, 'big')).content, 'Hi from llama');
});

test('llama.cpp keeps its model: unloading says so instead of going on', posix, async (t) => {
  fakeLlama(t, { stuck: true });
  await assert.rejects(require('../src/llamacpp').unloadAll(`http://127.0.0.1:${LLAMA}`, { wait: 300 }), /still has big on the graphics card/);
});

test('asked at the same moment, the engines take turns', posix, async (t) => {
  const seen = fakeLlama(t);
  const s = S();
  t.after(() => strata.stop(s));
  await ask(s, s.model);
  let together = false;
  const a = ask(s, 'big');
  while (!seen.answering) await new Promise((r) => setTimeout(r, 10)); // llama.cpp is writing its answer
  const b = ask(s, s.model, { onToken() { together ||= seen.answering > 0; } });
  assert.deepStrictEqual((await Promise.all([a, b])).map((r) => r.content), ['Hi from llama', 'Hi from Strata']);
  assert.ok(!together);
  assert.ok(seen.asked.lastIndexOf('/models/unload?wait=1') > seen.asked.indexOf('/v1/chat/completions'), 'llama.cpp left the card in between');
});

test('four helpers: two at a time; a full memory pool is tried once more, alone', posix, async (t) => {
  fakeLlama(t);
  const s = S();
  t.after(() => strata.stop(s));
  await ask(s, s.model);
  await mode({ think: 150 });
  await Promise.all([1, 2, 3, 4].map(() => ask(s, s.model)));
  assert.strictEqual(await (await fetch(`http://127.0.0.1:${PORT}/peak`)).text(), '2');
  await mode({ poolFull: 1 });
  assert.strictEqual((await ask(s, s.model)).content, 'Hi from Strata');
  await mode({ poolFull: 9 });
  await assert.rejects(ask(s, s.model), /ran out of chat memory. Start a new chat/);
});

test('a slow health answer is not a reason to start again', posix, async (t) => {
  fakeLlama(t);
  const s = S();
  t.after(() => strata.stop(s));
  await ask(s, s.model);
  const before = starts();
  await mode({ slowHealth: 3300 });
  assert.strictEqual((await ask(s, s.model)).content, 'Hi from Strata');
  assert.strictEqual(starts(), before);
  await mode({});
});

test('Strata does not stop: said out loud, and llama.cpp still makes it leave the card', posix, async (t) => {
  fakeLlama(t);
  const s = S();
  await ask(s, s.model);
  fs.writeFileSync(path.join(dir, 'wont-stop'), '');
  await assert.rejects(strata.stop(s), /Could not stop angry-blob-cat/);
  assert.ok(strata.inUse());
  await ask(S({ on: false }), 'big');
  assert.strictEqual((await strata.health(s)).loaded, false);
  fs.rmSync(path.join(dir, 'wont-stop'));
  await strata.stop(s);
  assert.ok(!strata.inUse() && !(await strata.health(s)).up);
});

test('a stuck start: Cancel ends it, and so does a long silence; a chat can start again after', posix, async (t) => {
  fakeLlama(t);
  const stuck = S({ model: 'qwen4-35b-a3b/Stuck' });
  const going = assert.rejects(strata.start(stuck), /Starting Strata was canceled/);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(await strata.cancel());
  await going;
  assert.match(runs().at(-1), /--stop/); // its server may be up already
  assert.ok(!strata.isStarting() && !strata.inUse() && !(await strata.cancel()));
  await assert.rejects(strata.start(stuck, { quiet: 400 }), /printed nothing for too long/);
  assert.match(runs().at(-1), /--stop/);
  const s = S();
  assert.strictEqual((await ask(s, s.model)).content, 'Hi from Strata');
  await strata.stop(s);
});

test('waiting for a turn: Stop works, and a stuck Strata start does not block llama.cpp for ever', async () => {
  const turns = require('../src/local/card-turns').create({ patience: 40 });
  const release = await turns.take('strata');
  const stop = new AbortController();
  const waiting = assert.rejects(turns.take('llamacpp', { signal: stop.signal }), { name: 'AbortError' });
  stop.abort();
  await waiting;
  await assert.rejects(turns.take('llamacpp', { giveUp: () => 'still starting' }), /still starting/);
  const next = turns.take('llamacpp');
  release(); release(); // twice changes nothing
  (await next)();
  assert.strictEqual(turns.running('llamacpp'), 0);
});
