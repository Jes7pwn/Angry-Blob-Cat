// test/vision.test.js
// 👀 Pictures on llama.cpp, and old Ollama names after v0.38.
//
//   chat model can see (Qwen-VL + mmproj) ─► pictures go straight to it (no vision model)
//   vision setting "auto"                 ─► the chat model if it can see, else any 👀 model
//   old Ollama name                        ─► the closest llama.cpp model (never Ollama)
//   no llama.cpp embedding model           ─► a clear "download one" message
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeServer } = require('./fixtures/fake-llama-server');
const providers = require('../src/providers');
const localAi = require('../src/localai');
const attachments = require('../src/attachments');

let fake; let s;
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
test.before(async () => {
  fake = makeServer();
  const url = await listen(fake.server);
  s = { llamacpp: { url, manage: false }, model: 'Qwen3-8B-Q4_K_M',
    vision: { model: 'auto', keepAlive: '5m' }, speed: { device: 'auto', keepAlive: '30m' }, memory: { embedModel: 'embeddinggemma' } };
  localAi.configure({ settings: { load: () => s } });
});
test.after(() => { fake.server.close(); });

test('old Ollama names go to the closest llama.cpp model, never to Ollama', async () => {
  assert.strictEqual(await providers.routeSpec(s, 'Qwen3-8B-Q4_K_M'), 'Qwen3-8B-Q4_K_M');
  assert.strictEqual(await providers.routeSpec(s, 'qwen3-vl:8b'), 'Qwen3-VL-8B-Instruct-Q4_K_M');
  assert.strictEqual(await providers.routeSpec(s, 'ollama:qwen3:8b'), 'Qwen3-8B-Q4_K_M');
  assert.strictEqual(await providers.routeSpec(s, 'gpt-oss:20b'), 'gpt-oss:20b'); // not here: llama.cpp's error says so
  assert.strictEqual(await providers.routeSpec(s, 'embeddinggemma'), 'embeddinggemma'); // memory-only models never chat
  assert.strictEqual(await providers.routeSpec(s, 'claude:claude-opus-5-5'), 'claude:claude-opus-5-5');
  const r = await providers.chat({ s, spec: 'ollama:qwen3:8b', messages: [{ role: 'user', content: 'hi' }], onToken: () => {} });
  assert.strictEqual(r.content, 'Hello');
});

test('canSee reads 👀 from llama.cpp (mmproj)', async () => {
  assert.strictEqual(await providers.canSee(s, 'Qwen3-VL-8B-Instruct-Q4_K_M'), true);
  assert.strictEqual(await providers.canSee(s, 'Qwen3-8B-Q4_K_M'), false);
  assert.strictEqual(await providers.canSee(s, 'qwen3-vl:8b'), true); // old name, closest model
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

test('no llama.cpp model can see: nobody looks', async () => {
  const saved = fake.state.models;
  fake.state.models = saved.filter((m) => !m.architecture.input_modalities.includes('image'));
  try {
    assert.deepStrictEqual(await localAi.pickVision({ ...s, vision: { model: 'qwen3-vl:8b' } }), { spec: '', why: 'none' });
    assert.deepStrictEqual(await localAi.pickVision(s), { spec: '', why: 'none' });
  } finally { fake.state.models = saved; }
});

test('no llama.cpp embedding model: memory search says how to get one', async () => {
  const saved = fake.state.models;
  fake.state.models = saved.filter((m) => !/embed/.test(m.id));
  try {
    await assert.rejects(localAi.embed('embeddinggemma', ['a'], { ...s, llamacpp: { ...s.llamacpp, embedUrl: 'http://127.0.0.1:1' } }),
      /No memory-search model is running/);
  } finally { fake.state.models = saved; }
  assert.deepStrictEqual(await localAi.embed('embeddinggemma', ['a', 'b']), [[0, 1, 0], [1, 1, 0]]);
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
