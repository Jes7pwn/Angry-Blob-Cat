// ⇄ Main + Second model slots, and 🩺 plain-words load errors.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const slots = require('../src/model-slots');
const modelErrors = require('../src/local/model-errors');

const QWEN = 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS';
const NEMO = 'unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF:Q4_K_XL';
const GEMMA = 'gemma-4-26B-A4B-it';
const names = [QWEN, NEMO, GEMMA, 'embeddinggemma-2-Q8_0'];

test('⇄ swap trades Main and Second', () => {
  const s = { model: NEMO, routing: { quickModel: '', fallbackModel: QWEN, quickMaxChars: 160 } };
  const r = slots.swap(s, { names });
  assert.equal(r.ok, true);
  assert.equal(r.main, QWEN);
  assert.equal(r.second, NEMO);
  assert.deepEqual(r.changes, { model: QWEN, routing: { quickModel: '', fallbackModel: NEMO, quickMaxChars: 160 } });
  // and back again
  const back = slots.swap({ ...s, ...r.changes }, { names });
  assert.equal(back.main, NEMO);
  assert.equal(back.second, QWEN);
});

test('⇄ swap without a Second model says where to set one', () => {
  const r = slots.swap({ model: QWEN, routing: { fallbackModel: '' } }, { names });
  assert.equal(r.ok, false);
  assert.match(r.error, /Second model/);
});

test('/model <part of a name> makes it Main and the old Main becomes Second', () => {
  const r = slots.swap({ model: QWEN, routing: { fallbackModel: '' } }, { pick: 'nemochonk', names });
  assert.equal(r.ok, true);
  assert.equal(r.main, NEMO);
  assert.equal(r.second, QWEN);
});

test('/model with a name that fits several models asks for more', () => {
  const r = slots.swap({ model: QWEN, routing: {} }, { pick: 'gemma', names });
  assert.equal(r.ok, false);
  assert.match(r.error, /matches 2 models/);
  assert.equal(slots.swap({ model: QWEN, routing: {} }, { pick: 'gemma-4', names }).main, GEMMA);
});

test('/model with the model already in use says so', () => {
  const r = slots.swap({ model: QWEN, routing: {} }, { pick: 'qwen4', names });
  assert.equal(r.ok, false);
  assert.match(r.error, /already your Main/);
});

// A real piece of David's llama-server.log (2026-12-20), shortened.
const LOG = [
  `[61691] 0.00.333.496 E gguf_init_from_file: failed to open GGUF file '' (Invalid argument)`,
  `138.14.730.963 I srv          load: spawning server instance with name=${NEMO} on port 65444`,
  `[65444] 0.00.404.668 E gguf_init_from_file: failed to open GGUF file '' (Invalid argument)`,
  `[65444] 0.00.413.272 I srv    load_model: loading model '${NEMO}'`,
  `[65444] 0.00.529.367 E llama_model_load: error loading model: unknown model architecture: 'nemochonk'`,
  `[65444] 0.00.624.395 E srv  server_run_i: exiting due to model loading error`,
  `138.15.956.599 I srv           run: instance name=${NEMO} exited with status 1`
].join('\n');

test('🩺 unknown architecture → "needs a newer llama.cpp"', () => {
  const msg = modelErrors.diagnose(LOG, NEMO);
  assert.match(msg, /needs a newer llama\.cpp/);
  assert.match(msg, /"nemochonk"/);
  assert.match(msg, /releases/);
});

test('🩺 the harmless "failed to open GGUF file \'\'" line is not a reason', () => {
  const log = `load: spawning server instance with name=${QWEN} on port 5000\n[5000] E gguf_init_from_file: failed to open GGUF file '' (Invalid argument)`;
  assert.equal(modelErrors.diagnose(log, QWEN), '');
});

test('🩺 other errors: missing file, not a GGUF, out of memory', () => {
  const at = (line) => `load: spawning server instance with name=m on port 7\n[7] ${line}`;
  assert.match(modelErrors.diagnose(at(`E gguf_init_from_file: failed to open GGUF file 'D:\\x.gguf' (No such file or directory)`), 'm'), /missing or the download didn't finish/);
  assert.match(modelErrors.diagnose(at('E gguf_init_from_file_impl: invalid magic characters: \'PK\''), 'm'), /isn't a GGUF/);
  assert.match(modelErrors.diagnose(at('E ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000 MiB on device 0: cudaMalloc failed: out of memory'), 'm'), /didn't fit in memory/);
  assert.match(modelErrors.diagnose(at('E ggml_vulkan: device lost on Vulkan0'), 'm'), /graphics driver stopped answering/);
});

test('🩺 lines from another model\'s server are ignored', () => {
  const log = [
    `load: spawning server instance with name=${QWEN} on port 1`,
    `[2] E llama_model_load: error loading model: unknown model architecture: 'other'`
  ].join('\n');
  assert.equal(modelErrors.diagnose(log, QWEN), '');
});

test('🩺 explain() reads the log file and leaves unrelated errors alone', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'abc-log-')), 'llama-server.log');
  fs.writeFileSync(file, LOG);
  const err = new Error(`llama.cpp answered 500: {"error":{"code":500,"message":"model name=${NEMO} failed to load"}}`);
  assert.match(modelErrors.explain(err, { model: NEMO, logFile: file }), /needs a newer llama\.cpp/);
  assert.equal(modelErrors.explain(new Error('The user said no.'), { model: NEMO, logFile: file }), 'The user said no.');
  assert.match(modelErrors.explain(new Error('llama.cpp answered 400: model not found'), { model: 'x', logFile: '' }), /isn't in llama\.cpp's list/);
});

test('⇄ picking your Second model as Main keeps the old Main as Second', () => {
  const s = { model: 'a', routing: { fallbackModel: 'strata:x/y', quickModel: 'q' } };
  assert.deepEqual(slots.keepBoth(s, { model: 'strata:x/y' }), { model: 'strata:x/y', routing: { fallbackModel: 'a', quickModel: 'q' } });
  for (const same of [{ model: 'c' }, { model: 'a' }, { theme: 'x' }, { model: 'strata:x/y', routing: { fallbackModel: 'c' } }]) assert.equal(slots.keepBoth(s, same), same);
});
