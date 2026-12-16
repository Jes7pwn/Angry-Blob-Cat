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

test('runAnswer: Rust asks back for tools, tool runs and the backup model', async () => {
  const seen = [];
  rust.use({ call: async (op, args) => {
    seen.push(op);
    if (op !== 'chat.run') return null;
    assert.strictEqual(args.maxRounds, 6);
    // What Rust does: round → tool → backup, through answer().
    const tools = await rust.answer('chat-round', { id: args.id, round: 0 });
    const result = await rust.answer('chat-tool', { id: args.id, call: { id: 'c1', name: 'web_search', arguments: { query: 'cats' } } });
    const pick = await rust.answer('chat-backup', { id: args.id, error: 'llama.cpp answered 500' });
    rust.onEvent('chat-token', { id: args.id, piece: 'Done.' });
    return { content: `${tools.tools.length}|${result}|${pick.model}`, finished: true };
  } });
  let shown = '';
  const out = await rust.runAnswer({
    url: 'u', body: { model: 'm', messages: [] }, maxRounds: 6, onToken: (p) => { shown += p; },
    round: (n) => (n === 0 ? [{ type: 'function', function: { name: 'web_search' } }] : null),
    tool: async (call) => `searched ${call.arguments.query}`,
    backup: async (error) => ({ model: error.includes('500') ? 'small' : '?', tools: true, stripImages: false })
  });
  assert.strictEqual(out.content, '1|searched cats|small');
  assert.strictEqual(shown, 'Done.');
  await assert.rejects(rust.answer('chat-round', { id: 999, round: 0 }), /no answer 999/);
});

test('runAnswer: Stop cancels in Rust and ends as AbortError', async () => {
  const seen = [];
  rust.use({ call: (op) => { seen.push(op); return op === 'chat.run' ? new Promise(() => {}) : Promise.resolve(null); } });
  const ac = new AbortController();
  const p = rust.runAnswer({ url: 'u', body: {}, maxRounds: 1, round: () => null, tool: () => '', signal: ac.signal });
  ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.deepStrictEqual(seen, ['chat.run', 'chat.cancel']);
});
