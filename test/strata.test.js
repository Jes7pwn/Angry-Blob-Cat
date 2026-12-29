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
const PORT = 19941;
const LLAMA = 19942;
strata.configure({ userData: dir });

fs.writeFileSync(path.join(dir, 'server.js'), `
let loaded = true, log = [];
require('http').createServer((q, r) => { let b = ''; q.on('data', (d) => b += d).on('end', () => {
  if (q.url === '/health') return r.end(JSON.stringify({ service: 'strata', model: 'qwen4-served', loaded, images: true, max_context: 65536 }));
  if (q.url === '/log') return r.end(JSON.stringify(log));
  if (q.url === '/quit') { r.end(); process.exit(0); }
  log.push({ url: q.url, body: JSON.parse(b || '{}') });
  if (q.url.startsWith('/v1/unload')) { loaded = false; return r.end('{}'); }
  loaded = true;
  r.end('data: {"choices":[{"delta":{"content":"Hi from Strata"}}]}\\n\\n: keep-alive\\n\\ndata: [DONE]\\n\\n');
}); }).listen(${PORT}, '127.0.0.1');`);
fs.writeFileSync(exe, `#!${process.execPath}
const a = process.argv.slice(2), fs = require('fs');
fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
if (a.includes('--plan')) { console.log(JSON.stringify({ ok: true, plan: { download: { gb: 0.9, text: 'About 0.9 GB' }, warnings: ['This engine does not list --idle-unload.', 'may run slower'] } })); process.exit(); }
if (a.includes('--stop')) fetch('http://127.0.0.1:${PORT}/quit').catch(() => {});
else if (a.includes('Broken')) { console.log('    Downloading 10%'); console.error('strata: There is not enough free disk space.'); process.exitCode = 5; }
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
