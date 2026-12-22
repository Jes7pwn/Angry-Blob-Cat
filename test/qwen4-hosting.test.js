// test/qwen4-hosting.test.js
// 🦙 What the app sends llama.cpp for Qwen4: sampling, thinking off, its own thoughts between
// tool steps, and the built-in speed-up (MTP).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const { samplingFields } = require('../src/llamacpp');
const providers = require('../src/providers');
const llamaServer = require('../src/local/llama-server');

const QWEN4 = 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS';
const OTHER = 'unsloth/gemma-4-26B-A4B-it-GGUF:UD-Q4_K_XL';

test('Qwen4 gets Qwen\'s sampling, with a different set when thinking is off', () => {
  assert.deepStrictEqual(samplingFields(QWEN4, 'low'), { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 });
  assert.deepStrictEqual(samplingFields(QWEN4, 'off'), { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 });
});

test('other models, and flags you typed yourself, are left alone', () => {
  for (const name of [OTHER, 'unsloth/Qwen3.6-35B-A3B-GGUF:UD-Q4_K_XL', 'Qwen3-4B', 'Qwen3.5-4B']) assert.deepStrictEqual(samplingFields(name, 'low'), {});
  assert.deepStrictEqual(samplingFields(QWEN4, 'low', '--n-cpu-moe 8 --temp 0.3'), {});
  assert.ok(samplingFields(QWEN4, 'low', '--n-cpu-moe 8').temperature);
});

test('thoughts before a tool call go back to llama.cpp, but not to other servers', async () => {
  const messages = [{ role: 'user', content: 'hi' },
    { role: 'assistant', content: '', thinking: 'check the clock', tool_calls: [{ id: 'a', function: { name: 'x', arguments: {} } }] },
    { role: 'tool', content: '12:00', tool_call_id: 'a' }];
  assert.strictEqual(providers._test.toOpenAI(messages)[1].reasoning_content, undefined);
  assert.strictEqual(providers._test.toOpenAI(messages, { reasoning: true })[1].reasoning_content, 'check the clock');
});

test('thinking off is never swapped for a real level', () => {
  assert.strictEqual(providers.closestEffort('none', 'supported levels: low, high, xhigh'), '');
});

const mtp = (extra) => llamaServer.presetText({ speed: {}, llamacpp: { draft: { mode: 'mtp' } }, ...extra });
test('built-in speed-up: one word ahead, only for models that have it, never for every model', () => {
  const ini = mtp({ model: QWEN4 });
  assert.ok(ini.includes(`[${QWEN4}]\nspec-type = draft-mtp\nspec-draft-n-max = 1`));
  assert.ok(!ini.split(`[${QWEN4}]`)[0].includes('spec-'));
  for (const model of ['', OTHER, 'claude:claude-opus-5-5', 'OBLITERATUS/Qwen4-35B-A3B']) assert.ok(!mtp({ model }).includes('spec-'), model);
});

test('built-in speed-up follows Second too, so ⇄ needs no restart; a helper model does need one', () => {
  const a = { speed: {}, model: QWEN4, routing: { fallbackModel: OTHER }, llamacpp: { draft: { mode: 'mtp' } } };
  const b = { ...a, model: OTHER, routing: { fallbackModel: QWEN4 } };
  assert.strictEqual(llamaServer.configKey(a), llamaServer.configKey(b));
  const helper = { mode: 'model', model: 'a/b-GGUF:Q4' };
  assert.notStrictEqual(llamaServer.configKey({ ...a, llamacpp: { draft: helper } }), llamaServer.configKey({ ...b, llamacpp: { draft: helper } }));
});
