// test/vision.test.js
// 👀 Pictures and 🤝 llama.cpp + Ollama side by side.
//
//   chat model can see (Qwen-VL + mmproj) ─► pictures go straight to it (no vision model)
//   vision setting "auto"                 ─► the chat model if it can see, else any 👀 model
//   bare Ollama name on llama.cpp          ─► sent to Ollama when llama.cpp doesn't have it
//   no llama.cpp embedding model           ─► Ollama makes the memory-search vectors
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { makeServer } = require('./fixtures/fake-llama-server');
const providers = require('../src/providers');
const localAi = require('../src/localai');
const attachments = require('../src/attachments');

// A pretend Ollama: has gpt-oss:20b, qwen3-vl:8b and embeddinggemma:latest.
function makeOllama() {
  const seen = [];
  const models = { 'gpt-oss:20b': ['completion', 'tools', 'thinking'], 'qwen3-vl:8b': ['completion', 'tools', 'vision'], 'embeddinggemma:latest': ['embedding'] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = body ? JSON.parse(body) : null;
      seen.push({ url: req.url, body: json });
      const send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/version') return send({ version: '0.20.0' });
      if (req.url === '/api/tags') return send({ models: Object.keys(models).map((name) => ({ name, modified_at: 'x' })) });
      if (req.url === '/api/show') return send({ capabilities: models[json.model] || models[`${json.model}:latest`] });
      if (req.url === '/api/embed') return send({ embeddings: json.input.map(() => [9, 9]) });
      if (req.url === '/api/chat') { res.writeHead(200); res.end(JSON.stringify({ message: { role: 'assistant', content: 'from ollama' }, done: true }) + '\n'); return; }
      res.writeHead(404); res.end();
    });
  });
  return { server, seen };
}

let fake; let oll; let s;
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
test.before(async () => {
  fake = makeServer();
  oll = makeOllama();
  const url = await listen(fake.server);
  const ollamaUrl = await listen(oll.server);
  s = { localBackend: 'llamacpp', llamacpp: { url, manage: false }, ollamaUrl, model: 'Qwen3-8B-Q4_K_M',
    vision: { model: 'auto', keepAlive: '5m' }, speed: { device: 'auto', keepAlive: '30m' }, memory: { embedModel: 'embeddinggemma' } };
  localAi.configure({ settings: { load: () => s } });
});
test.after(() => { fake.server.close(); oll.server.close(); });

test('a bare Ollama name goes to Ollama when llama.cpp does not have it', async () => {
  assert.strictEqual(await providers.routeSpec(s, 'Qwen3-8B-Q4_K_M'), 'Qwen3-8B-Q4_K_M');
  assert.strictEqual(await providers.routeSpec(s, 'gpt-oss:20b'), 'ollama:gpt-oss:20b');
  assert.strictEqual(await providers.routeSpec(s, 'nothing-anywhere'), 'nothing-anywhere');
  assert.strictEqual(await providers.routeSpec(s, 'llamacpp:gpt-oss:20b'), 'llamacpp:gpt-oss:20b'); // a prefix is obeyed
  assert.strictEqual(await providers.canUseTools(s, 'gpt-oss:20b'), true);
  const r = await providers.chat({ s, spec: 'gpt-oss:20b', messages: [{ role: 'user', content: 'hi' }], onToken: () => {} });
  assert.strictEqual(r.content, 'from ollama');
});

test('canSee reads 👀 from llama.cpp (mmproj) and Ollama', async () => {
  assert.strictEqual(await providers.canSee(s, 'Qwen3-VL-8B-Instruct-Q4_K_M'), true);
  assert.strictEqual(await providers.canSee(s, 'Qwen3-8B-Q4_K_M'), false);
  assert.strictEqual(await providers.canSee(s, 'qwen3-vl:8b'), true); // Ollama's
});

test('vision "auto" uses the chat model when it can see, else another 👀 model', async () => {
  assert.deepStrictEqual(await localAi.pickVision({ ...s, model: 'Qwen3-VL-8B-Instruct-Q4_K_M' }),
    { spec: 'Qwen3-VL-8B-Instruct-Q4_K_M', why: 'chat' });
  assert.deepStrictEqual(await localAi.pickVision(s), { spec: 'llamacpp:Qwen3-VL-8B-Instruct-Q4_K_M', why: 'named' });
  // An old Ollama name with no close llama.cpp match: the chat model wins if it can see.
  const chatSees = { ...s, model: 'Qwen3-VL-8B-Instruct-Q4_K_M', vision: { model: 'llava:7b' } };
  assert.strictEqual((await localAi.pickVision(chatSees)).why, 'chat');
  assert.deepStrictEqual(await localAi.pickVision({ ...s, vision: { model: '' } }), { spec: '', why: 'off' });
  const st = await localAi.visionStatus({ ...s, model: 'Qwen3-VL-8B-Instruct-Q4_K_M' });
  assert.strictEqual(st.model, 'Qwen3-VL-8B-Instruct-Q4_K_M');
});

test('no llama.cpp model can see: an Ollama vision model still can', async () => {
  const saved = fake.state.models;
  fake.state.models = saved.filter((m) => !m.architecture.input_modalities.includes('image'));
  try {
    assert.deepStrictEqual(await localAi.pickVision({ ...s, vision: { model: 'qwen3-vl:8b' } }), { spec: 'ollama:qwen3-vl:8b', why: 'ollama' });
    assert.deepStrictEqual(await localAi.pickVision(s), { spec: '', why: 'none' });
  } finally { fake.state.models = saved; }
});

test('no llama.cpp embedding model: Ollama makes the memory vectors', async () => {
  const saved = fake.state.models;
  fake.state.models = saved.filter((m) => !/embed/.test(m.id));
  try {
    assert.deepStrictEqual(await localAi.embed('embeddinggemma', ['a']), [[9, 9]]);
    await assert.rejects(localAi.embed('embeddinggemma', ['a'], { ...s, ollamaUrl: 'http://127.0.0.1:1' }), /Ollama is not running/);
  } finally { fake.state.models = saved; }
});

test('pictures go to a model that can see as images, not as a description', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-att-'));
  attachments.configure({ dir: () => dir, settings: { load: () => s }, describe: () => { throw new Error('should not be asked'); } });
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 7]).toString('base64');
  const a = attachments.addImage({ name: 'cat.png', dataUrl: png, width: 2, height: 2 });
  const out = await attachments.expand({ content: 'what is this?', attachments: [{ id: a.id }] }, { native: true });
  assert.strictEqual(out.images.length, 1);
  assert.match(out.content, /cat\.png .*shown to you/);
  assert.match(out.content, new RegExp(`from_image="${a.id}"`));
  // The message reaches llama.cpp as an image part.
  await providers.chat({ s, spec: 'Qwen3-VL-8B-Instruct-Q4_K_M', onToken: () => {},
    messages: [{ role: 'user', content: out.content, images: out.images }] });
  const sent = fake.seen.filter((x) => x.url === '/v1/chat/completions').pop().body;
  assert.strictEqual(sent.messages[0].content[1].type, 'image_url');
});
