// test/fitchat.test.js: a long chat always fits in the model's Context size (src/fitchat.js).
const test = require('node:test');
const assert = require('node:assert');
const fitchat = require('../src/fitchat');

const S = (contextSize = 4096, extra = {}) => ({ llamacpp: { url: 'u', manage: true, contextSize, extraArgs: '', ...extra } });
const sys = { role: 'system', content: 'You are Neko.' };
const chat = (n, size = 1000) => [sys, ...Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i} ${'word '.repeat(size / 5)}` })), { role: 'user', content: 'newest question' }];
const refusal = (n, ctx) => new Error(`llama.cpp answered 400: {"error":{"code":400,"message":"request (${n} tokens) exceeds the available context size (${ctx} tokens), try increasing it","type":"exceed_context_size_error","n_prompt_tokens":${n},"n_ctx":${ctx}}}`);

test('a short chat is sent as it is', () => {
  const m = chat(4);
  assert.strictEqual(fitchat.fit(m, null, { limit: 16384 }).messages, m);
  assert.strictEqual(fitchat.fit(chat(400), null, { limit: 0 }).dropped, 0); // unknown size: don't guess
});

test('the oldest messages go first; instructions and the newest question stay', () => {
  const m = chat(40);
  const copy = structuredClone(m);
  const out = fitchat.fit(m, null, { limit: 4096 });
  assert.ok(out.fits && out.dropped > 0);
  assert.strictEqual(out.messages[0].content, 'You are Neko.');
  assert.strictEqual(out.messages[1].role, 'user'); // never starts with half a conversation
  assert.strictEqual(out.messages.at(-1).content, 'newest question');
  assert.strictEqual(out.messages.at(-2).content, m.at(-2).content);
  assert.ok(fitchat.estimate(out.messages) < 4096);
  assert.deepStrictEqual(m, copy); // the saved chat isn't touched
});

test('tool calls of this answer keep their results, and long ones are shortened to valid JSON', () => {
  const code = 'x = 1\n'.repeat(8000);
  const m = [...chat(6), { role: 'assistant', content: '', reasoning_content: 'hmm '.repeat(500), tool_calls: [{ id: 'a', type: 'function', function: { name: 'page_preview_show', arguments: JSON.stringify({ html: code }) } }] },
    { role: 'tool', tool_call_id: 'a', content: 'line '.repeat(9000) }];
  const out = fitchat.fit(m, null, { limit: 4096 });
  assert.ok(out.fits, 'fits');
  assert.strictEqual(out.shortened, 2);
  const [call, result] = out.messages.slice(-2);
  assert.strictEqual(result.tool_call_id, call.tool_calls[0].id);
  assert.match(JSON.parse(call.tool_calls[0].function.arguments).html, /left out/);
  assert.match(result.content, /^line [\s\S]*left out[\s\S]*line $/);
});

test('a refusal teaches the real size, and the next try fits', async () => {
  const s = S(0); // we don't know the size until llama.cpp says so
  const real = (list) => Math.round(fitchat.estimate(list) * 1.6); // our guess is far too low here
  let tries = 0;
  const chips = [];
  const out = await fitchat.ask({ s, name: 'learns', messages: chat(40), onFit: (i) => chips.push(fitchat.chip(i)), post: async (list) => {
    tries++;
    if (real(list) > 4096) throw refusal(real(list), 4096);
    return { content: 'ok', promptTokens: real(list) };
  } });
  assert.strictEqual(out.content, 'ok');
  assert.strictEqual(tries, 2);
  assert.match(chips[0], /^✂️ Long chat: left out \d+ older messages$/);
  // Next time it fits at once.
  tries = 0;
  await fitchat.ask({ s, name: 'learns', messages: chat(40), post: async (list) => { tries++; assert.ok(real(list) <= 4096); return { content: 'ok' }; } });
  assert.strictEqual(tries, 1);
});

test('nothing left to leave out: a plain message, not an error code', async () => {
  const tools = [{ type: 'function', function: { name: 't', description: 'long '.repeat(4000), parameters: {} } }];
  let tries = 0;
  await assert.rejects(fitchat.ask({ s: S(), name: 'full', messages: [sys, { role: 'user', content: 'hi' }], tools, post: async () => { tries++; throw refusal(6000, 4096); } }),
    (e) => /Context size 4096 tokens/.test(e.message) && /Send only the tools/.test(e.message) && !/400|n_ctx/.test(e.message));
  assert.strictEqual(tries, 1);
});

test('other errors pass through untouched', async () => {
  await assert.rejects(fitchat.ask({ s: S(), name: 'x', messages: chat(1), post: async () => { throw new Error('fetch failed'); } }), /^Error: fetch failed$/);
});

test('your own -c flag wins, and your own server means unknown', () => {
  assert.strictEqual(fitchat.settingsLimit(S(16384)), 16384);
  assert.strictEqual(fitchat.settingsLimit(S(16384, { extraArgs: '--flash-attn on -c 32768' })), 32768);
  assert.strictEqual(fitchat.settingsLimit(S(16384, { extraArgs: '--ctx-size=8192' })), 8192);
  assert.strictEqual(fitchat.settingsLimit(S(16384, { manage: false })), 0);
});
