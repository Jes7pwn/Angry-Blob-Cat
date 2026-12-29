// test/llamacpp.test.js
// 🦙 llama.cpp as the Local AI: model list, chat, thinking, pictures, memory search,
// unloading for ComfyUI, and starting/stopping llama-server.
//
//   test ─► providers / localai / llama-server ─► fake llama-server (fixtures/fake-llama-server.js)
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeServer } = require('./fixtures/fake-llama-server');
const llamacpp = require('../src/llamacpp');
const providers = require('../src/providers');
const localAi = require('../src/localai');
const llamaServer = require('../src/local/llama-server');

let fake;
let url;
let s;
test.before(async () => {
  fake = makeServer();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${fake.server.address().port}`;
  s = { llamacpp: { url, manage: false }, speed: { device: 'auto', keepAlive: '30m' },
    memory: { embedModel: 'embeddinggemma' } };
  localAi.configure({ settings: { load: () => s } });
});
test.after(() => fake.server.close());

test('the model list marks pictures and memory-search models', async () => {
  const infos = await llamacpp.listModelInfo(url);
  const by = Object.fromEntries(infos.map((m) => [m.name, m.capabilities]));
  assert.deepStrictEqual(by['Qwen3-8B-Q4_K_M'], ['completion', 'tools']);
  assert.ok(by['Qwen3-VL-8B-Instruct-Q4_K_M'].includes('vision'));
  assert.deepStrictEqual(by['embeddinggemma-300M-Q8_0'], ['embedding']);
  const all = await providers.listAll(s);
  assert.ok(all.every((m) => m.provider === 'llamacpp' && m.id === m.name));
  assert.strictEqual(await providers.canUseTools(s, 'embeddinggemma-300M-Q8_0'), false);
  assert.strictEqual(await providers.canUseTools(s, 'Qwen3-8B-Q4_K_M'), true);
});

test('short and old Ollama-style names find the closest llama.cpp model', () => {
  const models = [
    { name: 'Qwen3-8B-Q4_K_M', capabilities: ['completion', 'tools'] },
    { name: 'Qwen3-VL-8B-Instruct-Q4_K_M', capabilities: ['completion', 'tools', 'vision'] },
    { name: 'embeddinggemma-300M-Q8_0', capabilities: ['embedding'] }
  ];
  assert.strictEqual(llamacpp.pickModel(models, 'qwen3-vl:8b', 'vision'), 'Qwen3-VL-8B-Instruct-Q4_K_M');
  assert.strictEqual(llamacpp.pickModel(models, 'embeddinggemma', 'embedding'), 'embeddinggemma-300M-Q8_0');
  assert.strictEqual(llamacpp.pickModel(models, 'nomic-embed-text', 'embedding'), 'embeddinggemma-300M-Q8_0'); // any embedder
  assert.strictEqual(llamacpp.pickModel(models, 'Qwen3-8B-Q4_K_M'), 'Qwen3-8B-Q4_K_M');
  assert.strictEqual(llamacpp.pickModel([], 'x', 'vision'), '');
});

test('chat streams text, reads tool calls, and sends thinking on/off', async () => {
  let typed = '';
  const r = await providers.chat({ s, spec: 'Qwen3-8B-Q4_K_M', think: 'off', onToken: (t) => { typed += t; },
    messages: [{ role: 'user', content: 'hi' }] });
  assert.strictEqual(r.content, 'Hello');
  assert.strictEqual(typed, 'Hello');
  assert.strictEqual(r.thinking, 'hmm');
  const sent = fake.seen.filter((x) => x.url === '/v1/chat/completions').pop().body;
  assert.strictEqual(sent.model, 'Qwen3-8B-Q4_K_M');
  assert.strictEqual(sent.reasoning_effort, 'none');
  assert.deepStrictEqual(sent.chat_template_kwargs, { enable_thinking: false });

  const t = await providers.chat({ s, spec: 'Qwen3-8B-Q4_K_M', think: 'high', onToken: () => {},
    tools: [{ type: 'function', function: { name: 'weather_get', parameters: {} } }],
    messages: [{ role: 'user', content: 'weather?' }] });
  assert.deepStrictEqual(t.toolCalls, [{ id: 'c1', function: { name: 'weather_get', arguments: { place: 'Oslo' } } }]);
  assert.strictEqual(fake.seen.filter((x) => x.url === '/v1/chat/completions').pop().body.reasoning_effort, 'high');
});

test('a template that refuses the thinking setting gets asked again without it', async () => {
  fake.state.rejectReasoning = true;
  try {
    const r = await providers.chat({ s, spec: 'Qwen3-8B-Q4_K_M', think: 'low', onToken: () => {}, messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(r.content, 'Hello');
    assert.ok(!('reasoning_effort' in fake.seen.filter((x) => x.url === '/v1/chat/completions').pop().body));
  } finally { fake.state.rejectReasoning = false; }
});

test('the vision model gets the picture as an image part', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
  const text = await localAi.describe({ model: 'qwen3-vl:8b', prompt: 'what is it?', imageB64: png });
  assert.strictEqual(text, 'Hello');
  const sent = fake.seen.filter((x) => x.url === '/v1/chat/completions').pop().body;
  assert.strictEqual(sent.model, 'Qwen3-VL-8B-Instruct-Q4_K_M');
  const [txt, img] = sent.messages[0].content;
  assert.deepStrictEqual(txt, { type: 'text', text: 'what is it?' });
  assert.strictEqual(img.image_url.url, `data:image/png;base64,${png}`);
});

test('memory search uses the embedding model, in order', async () => {
  const vecs = await localAi.embed('embeddinggemma', ['a', 'b']);
  assert.deepStrictEqual(vecs, [[0, 1, 0], [1, 1, 0]]);
  assert.strictEqual(fake.seen.filter((x) => x.url === '/v1/embeddings').pop().body.model, 'embeddinggemma-300M-Q8_0');
});

test('freeing the graphics card unloads only the loaded models', async () => {
  await localAi.unloadAll();
  const unloaded = fake.seen.filter((x) => x.url.startsWith('/models/unload')).map((x) => x.body.model).sort();
  assert.deepStrictEqual(unloaded, ['Qwen3-8B-Q4_K_M', 'embeddinggemma-300M-Q8_0']);
  assert.strictEqual(await localAi.online(), true);
});

test('llama-server settings: models folder, presets, flags', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-models-'));
  fs.writeFileSync(path.join(dir, 'Qwen3-8B-Q4_K_M.gguf'), '');
  fs.writeFileSync(path.join(dir, 'embeddinggemma-300M-Q8_0.gguf'), '');
  fs.writeFileSync(path.join(dir, 'mmproj-stray.gguf'), '');
  fs.writeFileSync(path.join(dir, 'Big-00001-of-00002.gguf'), '');
  fs.writeFileSync(path.join(dir, 'Big-00002-of-00002.gguf'), '');
  fs.mkdirSync(path.join(dir, 'gemma-3-4b-it'));
  fs.writeFileSync(path.join(dir, 'gemma-3-4b-it', 'gemma-3-4b-it-Q4_K_M.gguf'), '');
  assert.deepStrictEqual(llamaServer.scanModels(dir).sort(),
    ['Big-00001-of-00002', 'Qwen3-8B-Q4_K_M', 'embeddinggemma-300M-Q8_0', 'gemma-3-4b-it'].sort());

  const cfg = { speed: { device: 'ram', keepAlive: '30m' },
    llamacpp: { url: 'http://127.0.0.1:8099', modelsDir: dir, contextSize: 8192, modelsMax: 2, extraArgs: '--flash-attn on --alias "my model"' } };
  const ini = llamaServer.presetText(cfg);
  assert.match(ini, /\[\*\]\nn-gpu-layers = 0\nc = 8192\nsleep-idle-seconds = 1800/);
  assert.match(ini, /\[embeddinggemma-300M-Q8_0\]\nembeddings = true/);
  // 🧠 Memory search is no longer a router preset (the router never downloaded it).
  assert.doesNotMatch(ini, /hf-repo|dedup-cache-models/);
  // ...it runs in its own small server next door instead.
  assert.strictEqual(llamaServer.embedUrl(cfg), 'http://127.0.0.1:8100');
  assert.strictEqual(llamaServer.embedUrl({ llamacpp: {} }), 'http://127.0.0.1:9932');
  assert.strictEqual(llamaServer.embedUrl({ llamacpp: { embedUrl: 'http://127.0.0.1:7000/' } }), 'http://127.0.0.1:7000');
  assert.deepStrictEqual(llamaServer.embedArgs(cfg), ['--host', '127.0.0.1', '--port', '8100', '-hf', 'unsloth/embeddinggemma-2-GGUF:Q8_0',
    '--alias', 'embeddinggemma', '--embeddings', '--no-mmproj', '-c', '0', '-b', '2048', '-ub', '2048', '--device', 'none', '--threads', String(llamaServer.embedThreads())]);
  assert.ok(llamaServer.embedArgs({ ...cfg, llamacpp: { ...cfg.llamacpp, embedRepo: 'ggml-org/embeddinggemma-300M-GGUF:Q8_0' } })
    .includes('ggml-org/embeddinggemma-300M-GGUF:Q8_0'));
  assert.ok(llamaServer.embedArgs({ ...cfg, llamacpp: { ...cfg.llamacpp, embedRepo: 'not a repo' } }).includes('unsloth/embeddinggemma-2-GGUF:Q8_0'));
  // 📁 Download folder: an HF_HOME-style folder (with "hub" inside) means its hub folder.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-hf-'));
  assert.deepStrictEqual(llamaServer.cacheEnv({ cacheDir: home }), { LLAMA_CACHE: home });
  fs.mkdirSync(path.join(home, 'hub'));
  assert.deepStrictEqual(llamaServer.cacheEnv({ cacheDir: home }), { LLAMA_CACHE: path.join(home, 'hub') });
  assert.deepStrictEqual(llamaServer.cacheEnv({}), {});
  assert.doesNotMatch(ini, /\[Qwen3/);
  assert.doesNotMatch(llamaServer.presetText({ ...cfg, speed: { device: 'gpu', keepAlive: '-1' } }), /n-gpu-layers|sleep-idle/);
  assert.deepStrictEqual(llamaServer.args(cfg, 'p.ini'), ['--host', '127.0.0.1', '--port', '8099', '--models-preset', 'p.ini',
    '--models-max', '2', '--models-dir', dir, '--flash-attn', 'on', '--alias', 'my model']);
  assert.strictEqual(llamaServer.keepAliveSeconds('2h'), 7200);
  assert.strictEqual(llamaServer.keepAliveSeconds('-1'), -1);
});

test('the app starts llama-server, sees it answer, and stops it', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-llama-'));
  const exe = path.join(dir, 'llama-server');
  const argsFile = path.join(dir, 'args.json');
  fs.writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${path.join(__dirname, 'fixtures', 'fake-llama-server.js')}" "$@"\n`);
  fs.chmodSync(exe, 0o755);
  process.env.FAKE_LLAMA_ARGS = argsFile;
  llamaServer.configure({ userData: dir });
  const port = 18000 + Math.floor(Math.random() * 1000);
  const cfg = { speed: { device: 'gpu', keepAlive: '30m' },
    llamacpp: { url: `http://127.0.0.1:${port}`, manage: true, exePath: exe, modelsMax: 3, embedServer: false } };
  try {
    const r = await llamaServer.start(cfg);
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.ours, true);
    assert.strictEqual(llamaServer.status().running, true);
    assert.ok(fs.existsSync(path.join(dir, 'llama-presets.ini')));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(argsFile, 'utf8')).slice(0, 4), ['--host', '127.0.0.1', '--port', String(port)]);
    // Same settings again: no restart. "Start llama-server for me" switched off: it stops.
    await llamaServer.applySettings(cfg);
    assert.strictEqual(llamaServer.status().running, true);
    await llamaServer.applySettings({ ...cfg, llamacpp: { ...cfg.llamacpp, manage: false } });
    assert.strictEqual(llamaServer.status().running, false);
    // Not ours to start: "manage" off.
    assert.strictEqual((await llamaServer.start({ ...cfg, llamacpp: { ...cfg.llamacpp, manage: false } })).ok, false);
  } finally {
    await llamaServer.stop();
  }
});

test('a missing llama-server says how to install it', async () => {
  llamaServer.configure({ userData: fs.mkdtempSync(path.join(os.tmpdir(), 'abc-llama-')) });
  const saved = process.env.PATH;
  process.env.PATH = '';
  try {
    const r = await llamaServer.start({ speed: {}, llamacpp: { url: 'http://127.0.0.1:1', manage: true, exePath: '' } });
    assert.strictEqual(r.ok, false);
    assert.match(r.message, process.platform === 'linux' ? /pacman -S llama-cpp ggml-vulkan/ : /winget install llama\.cpp/);
  } finally { process.env.PATH = saved; }
});

test('📥 models download with progress, half-downloaded ones stay out of chat, and downloads can be deleted', async () => {
  const id = 'unsloth/Qwen3.5-4B-GGUF:UD-Q4_K_XL';
  await assert.rejects(localAi.download('not a model'), /Hugging Face name/);
  await localAi.download(id);
  const list = await localAi.modelList();
  const m = list.models.find((x) => x.name === id);
  assert.strictEqual(m.status, 'downloading');
  assert.deepStrictEqual(m.progress, { done: 50, total: 300 }); // model + its mmproj, added up
  const sug = list.suggestions.find((x) => x.id === id);
  assert.strictEqual(sug.status, 'downloading');
  assert.match(sug.page, /^https:\/\/huggingface\.co\/unsloth\/Qwen3\.5-4B-GGUF$/);
  // Not in the drop-down, and a name can't land on it, until it's done.
  assert.ok(!(await localAi.listModels()).includes(id));
  assert.ok(!(await providers.listAll(s)).some((x) => x.id === id));
  assert.strictEqual(await providers.routeSpec(s, 'Qwen3.5-4B'), 'Qwen3.5-4B');
  // Done: now it's a normal model, and old names find it.
  fake.state.models.find((x) => x.id === id).status = { value: 'unloaded' };
  assert.strictEqual(await providers.routeSpec(s, 'qwen3.5-4b'), id);
  await localAi.removeModel(id);
  assert.ok(!(await localAi.listModels()).includes(id));
  await assert.rejects(localAi.removeModel('Qwen3-8B-Q4_K_M'), /Only models downloaded by llama\.cpp/);
});

test('🔁 old Ollama settings are cleaned up once, with twins to download', () => {
  const settings = require('../src/settings');
  const saved = { localBackend: 'ollama', ollamaUrl: 'http://127.0.0.1:11434', model: 'UD-IQ4_XS',
    routing: { quickModel: 'gpt-oss:20b', fallbackModel: 'qwen3-vl:8b' }, vision: { model: 'qwen3-vl:8b' },
    memory: { embedModel: 'embeddinggemma' } };
  assert.strictEqual(settings.migrateFromOllama(saved), true);
  assert.ok(!('localBackend' in saved) && !('ollamaUrl' in saved));
  assert.strictEqual(saved.model, 'UD-IQ4_XS');
  assert.deepStrictEqual(saved.routing, { quickModel: '', fallbackModel: '' });
  assert.strictEqual(saved.vision.model, 'auto');
  assert.deepStrictEqual(saved.ollamaMigration.from, { quick: 'gpt-oss:20b', backup: 'qwen3-vl:8b', vision: 'qwen3-vl:8b' });
  assert.strictEqual(settings.migrateFromOllama(saved), false); // only once
  const catalog = require('../src/local/model-catalog');
  assert.strictEqual(catalog.twinOf('gpt-oss:20b'), 'unsloth/gpt-oss-20b-GGUF:Q4_K_M');
  assert.strictEqual(catalog.twinOf('ollama:embeddinggemma:latest'), catalog.DEFAULT_EMBED);
  // Every suggestion is a real download name.
  assert.ok(catalog.CATALOG.every((c) => catalog.isRepoId(c.id)));
});

test('🧠 memory search uses the memory server next door first, then the chat server', async () => {
  const { makeServer: make } = require('./fixtures/fake-llama-server');
  const mem = make();
  mem.state.models = [{ id: 'embeddinggemma', status: { value: 'loaded' }, architecture: { input_modalities: ['text'] } }];
  await new Promise((r) => mem.server.listen(0, '127.0.0.1', r));
  const memUrl = `http://127.0.0.1:${mem.server.address().port}`;
  try {
    const withMem = { ...s, llamacpp: { ...s.llamacpp, embedUrl: memUrl } };
    assert.deepStrictEqual(await localAi.embed('embeddinggemma', ['a'], withMem), [[0, 1, 0]]);
    assert.ok(mem.seen.some((x) => x.url === '/v1/embeddings' && x.body.model === 'embeddinggemma'));
    assert.strictEqual((await localAi.memoryStatus(withMem)).ready, true);
  } finally { mem.server.close(); }
  // Memory server off: the chat server's embedding model still works.
  const off = { ...s, llamacpp: { ...s.llamacpp, embedUrl: 'http://127.0.0.1:1' } };
  assert.deepStrictEqual(await localAi.embed('embeddinggemma', ['a'], off), [[0, 1, 0]]);
  assert.strictEqual((await localAi.memoryStatus(off)).ready, false);
});

// 🧠 Settings → 🦙 Models → Memory search runs on
test('memory search: automatic uses RAM while Strata is on, your own pick always wins', () => {
  const s = (device, strata, chat = 'auto') => ({ memory: { device }, strata: { on: strata }, speed: { device: chat }, llamacpp: {} });
  const inRam = (...a) => { const x = llamaServer.embedArgs(s(...a)); return x.includes('--device') && x.includes('--threads'); };
  assert.deepStrictEqual([inRam('auto', false), inRam('auto', true), inRam('auto', false, 'ram')], [false, true, true]);
  assert.deepStrictEqual([inRam('gpu', true), inRam('gpu', false, 'ram'), inRam('ram', false)], [false, false, true]);
  // While Strata is being switched on or off, automatic stays off the card; "graphics card" doesn't move.
  llamaServer.holdEmbedInRam(true);
  assert.deepStrictEqual([inRam('auto', false), inRam('gpu', false)], [true, false]);
  llamaServer.holdEmbedInRam(false);
  assert.ok(!inRam('auto', false));
  assert.deepStrictEqual([2, 8, 16, 32, 128].map((n) => llamaServer.embedThreads(n)), [2, 2, 4, 8, 8]);
  // Moving it never restarts the chat server.
  assert.strictEqual(llamaServer.configKey(s('gpu', false)), llamaServer.configKey(s('ram', true)));
});

test('memory search: switching the setting restarts only that server, and the newest pick wins', { skip: process.platform === 'win32' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-embed-'));
  const exe = path.join(dir, 'llama-server');
  const starts = path.join(dir, 'starts.log');
  fs.writeFileSync(exe, `#!${process.execPath}
const a = process.argv.slice(2);
require('fs').appendFileSync(${JSON.stringify(starts)}, (a.includes('--device') ? 'ram' : 'gpu') + ' ' + (process.env.CUDA_VISIBLE_DEVICES || 'all') + '\\n');
require('http').createServer((q, r) => r.end('{"status":"ok"}')).listen(+a[a.indexOf('--port') + 1], '127.0.0.1');`, { mode: 0o755 });
  llamaServer.configure({ userData: dir });
  const s = (device) => ({ memory: { device }, speed: {}, llamacpp: { exePath: exe, embedUrl: 'http://127.0.0.1:19955' } });
  t.after(() => llamaServer.stop('test over'));
  const lines = () => { try { return fs.readFileSync(starts, 'utf8').trim().split('\n'); } catch { return []; } };
  const until = async (n) => { for (let i = 0; i < 100 && lines().length < n; i++) await new Promise((r) => setTimeout(r, 50)); };
  await llamaServer.ensureEmbed(s('gpu')); await until(1);
  await llamaServer.ensureEmbed(s('gpu')); // nothing changed: no restart
  await llamaServer.ensureEmbed(s('ram')); await until(2);
  assert.deepStrictEqual(lines(), ['gpu all', 'ram -1']);
  const both = [llamaServer.ensureEmbed(s('ram')), llamaServer.ensureEmbed(s('gpu'))]; // two at once
  await Promise.all(both); await until(3);
  assert.deepStrictEqual(lines(), ['gpu all', 'ram -1', 'gpu all']);
});
