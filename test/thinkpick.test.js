// test/thinkpick.test.js
// 💭 Auto thinking: only when chosen, never over your own pick, and Low for models without levels.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const { level } = require('../src/thinkpick');
const settings = require('../src/settings');
const llamacpp = require('../src/llamacpp');

const QWEN = 'unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL';
const auto = (text, more = {}) => level('auto', { model: QWEN, text, ...more });

test('Auto is opt-in: the app still starts on Low', () => {
  assert.strictEqual(settings.DEFAULTS.speed.thinking, 'low');
});

test('a level you picked is never changed', () => {
  for (const mine of ['off', 'low', 'medium', 'high', 'xhigh', 'default', undefined]) {
    for (const text of ['thanks', 'debug this traceback', 'x'.repeat(5000)]) assert.strictEqual(level(mine, { model: QWEN, text }), mine);
  }
});

test('Auto: off for small talk, low for everyday messages, high for hard ones', () => {
  for (const t of ['Thanks!', 'hello', 'ok 👍', 'Good morning, Neko!']) assert.strictEqual(auto(t), 'off', t);
  for (const t of ['play some lofi', 'What is on my calendar tomorrow?', 'thanks, now email User-A', 'hi, what is 2+2?', '']) assert.strictEqual(auto(t), 'low', t);
  for (const t of ['Debug this for me', 'why does my script crash?', 'Why isn’t this working', 'make a WebGL shader', '```js\nlet a\n```', 'word '.repeat(400)]) {
    assert.strictEqual(auto(t), 'high', t.slice(0, 40));
  }
  assert.strictEqual(auto('nice', { attachments: true }), 'low');
});

test('a thinking flag you typed decides, not Auto', () => {
  for (const extraArgs of ['--reasoning-budget 0', '--flash-attn on --reasoning off', '--reasoning-effort=high', '-rea off', '--chat-template-kwargs {}']) {
    assert.deepStrictEqual(llamacpp.thinkFields(auto('debug this', { extraArgs })), {}, extraArgs);
  }
  assert.strictEqual(auto('debug this', { extraArgs: '--reasoning-format none' }), 'high');
});

test('models without levels get Low, like before', () => {
  for (const model of ['gemma-3-4b-it', 'Qwen3-VL-8B-Instruct-Q4_K_M', 'Qwen3-Coder-30B', 'some-new-model', '']) {
    for (const text of ['thanks', 'debug this']) assert.strictEqual(auto(text, { model }), 'low', model);
  }
  for (const model of ['gpt-oss-20b', 'Qwen3.8-27B', 'Qwen3-8B-Q4_K_M']) assert.strictEqual(auto('debug this', { model }), 'high', model);
});

test('Auto itself is never sent to the model, and Qwen\'s own sampling still follows the level', () => {
  for (const text of ['thanks', 'play lofi', 'debug this']) {
    assert.notStrictEqual(llamacpp.thinkFields(auto(text)).reasoning_effort, 'auto');
  }
  assert.strictEqual(llamacpp.samplingFields(QWEN, auto('thanks')).temperature, 0.7);
  assert.strictEqual(llamacpp.samplingFields(QWEN, auto('debug this')).temperature, 1);
  assert.deepStrictEqual(llamacpp.samplingFields(QWEN, auto('debug this'), '--temp 0.3'), {});
});
