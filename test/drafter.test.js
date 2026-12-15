// test/drafter.test.js
// ⚡ Speed-up (drafter): what goes into llama-presets.ini for each choice.
//
//   off   ─► nothing
//   guess ─► [*] spec-type = ngram-mod
//   model ─► [your chat model] model-draft = … (+ spec-type = draft-simple for a plain small model)
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const llamaServer = require('../src/local/llama-server');

const base = { speed: { device: 'gpu', keepAlive: '30m' }, llamacpp: { contextSize: 8192 } };
const withDraft = (draft, model = 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS') => ({ ...base, model, llamacpp: { ...base.llamacpp, draft } });

test('off (and old settings with no draft) add nothing', () => {
  for (const s of [base, withDraft({ mode: 'off' }), withDraft({ mode: 'model', model: '' }), withDraft({ mode: 'nonsense' })]) {
    assert.doesNotMatch(llamaServer.presetText(s), /spec-|model-draft/);
  }
});

test('guess = n-gram guessing for every model, none for memory search', () => {
  const ini = llamaServer.presetText(withDraft({ mode: 'guess' }));
  assert.match(ini, /\[\*\][\s\S]*spec-type = ngram-mod/);
});

test('a helper .gguf goes in the chat model\'s own section, as a plain draft', () => {
  const file = path.resolve('D:/models/Qwen4-0.6B-Q8_0.gguf');
  const ini = llamaServer.presetText(withDraft({ mode: 'model', model: file }));
  assert.match(ini, /\[unsloth\/Qwen4-35B-A3B-GGUF:UD-IQ4_XS\]\nmodel-draft = .*Qwen4-0\.6B-Q8_0\.gguf\nspec-type = draft-simple/);
  assert.doesNotMatch(ini.split('[unsloth')[0], /model-draft/); // not for every model
});

test('a Hugging Face helper is downloaded by llama.cpp; MTP/DFlash types are left to llama.cpp', () => {
  const ini = llamaServer.presetText(withDraft({ mode: 'model', model: 'ggml-org/Qwen4-35B-A3B-MTP-GGUF:Q8_0' }, 'llamacpp:Qwen4'));
  assert.match(ini, /\[Qwen4\]\nspec-draft-hf = ggml-org\/Qwen4-35B-A3B-MTP-GGUF:Q8_0/);
  assert.doesNotMatch(ini, /draft-simple/);
});

test('no chat model picked: the helper goes in [*]; a cloud pick has no section', () => {
  for (const model of ['', 'claude:claude-opus-5-5']) {
    const ini = llamaServer.presetText(withDraft({ mode: 'model', model: 'a/b-GGUF:Q4' }, model));
    assert.match(ini, /\[\*\][\s\S]*spec-draft-hf = a\/b-GGUF:Q4/);
  }
});
