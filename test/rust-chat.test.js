// 💬 src/host/rust.js: the Tauri preview's answers come from Rust (src-tauri/src/chat.rs).
const test = require('node:test');
const assert = require('node:assert');
const rust = require('../src/host/rust');

test('chatStream asks Rust, passes the pieces on, and returns the reply', async () => {
  const calls = [];
  rust.use({ call: async (op, args) => {
    calls.push([op, args]);
    rust.onEvent('chat-token', { id: args.id, piece: 'Hel' });
    rust.onEvent('chat-token', { id: args.id + 99, piece: 'not mine' });
    rust.onEvent('chat-token', { id: args.id, piece: 'lo' });
    return { content: 'Hello', thinking: '', toolCalls: [] };
  } });
  let shown = '';
  const r = await rust.chatStream({ url: 'http://127.0.0.1:9931', body: { model: 'm' }, toolNames: ['web_search'], onToken: (p) => { shown += p; } });
  assert.strictEqual(shown, 'Hello');
  assert.strictEqual(r.content, 'Hello');
  assert.strictEqual(calls[0][0], 'chat.llama');
  assert.deepStrictEqual(calls[0][1].toolNames, ['web_search']);
});

test('Stop: chat.cancel goes to Rust and the answer ends as AbortError', async () => {
  const calls = [];
  let finish;
  rust.use({ call: (op, args) => { calls.push(op); if (op === 'chat.llama') return new Promise((_r, rej) => { finish = rej; }); return Promise.resolve(null); } });
  const ac = new AbortController();
  const p = rust.chatStream({ url: 'u', body: {}, signal: ac.signal });
  ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  finish(new Error('AbortError'));
  assert.deepStrictEqual(calls, ['chat.llama', 'chat.cancel']);
});

test('errors from Rust reach the chat as they are', async () => {
  rust.use({ call: async () => { throw new Error('llama.cpp answered 500: boom'); } });
  await assert.rejects(rust.chatStream({ url: 'u', body: {} }), /answered 500: boom/);
});
