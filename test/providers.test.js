// test/providers.test.js
// 🧩 The provider layer: model ids, routing, and the message translations.
const test = require('node:test');
const assert = require('node:assert');
const providers = require('../src/providers');
const { withIds, toOpenAI, toClaude, readOpenAIStream } = providers._test;

test('model ids name their provider; a bare name is llama.cpp (an old ollama: prefix too)', () => {
  assert.deepStrictEqual(providers.parseSpec('gpt-oss:20b'), { provider: 'llamacpp', name: 'gpt-oss:20b' });
  assert.deepStrictEqual(providers.parseSpec('ollama:gpt-oss:20b'), { provider: 'llamacpp', name: 'gpt-oss:20b' });
  assert.deepStrictEqual(providers.parseSpec('unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL'), { provider: 'llamacpp', name: 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL' });
  assert.deepStrictEqual(providers.parseSpec('llamacpp:Qwen3-8B'), { provider: 'llamacpp', name: 'Qwen3-8B' });
  assert.strictEqual(providers.isLocal('Qwen3-8B'), true);
  assert.strictEqual(providers.isLocal('claude:claude-opus-5-5'), false);
  assert.deepStrictEqual(providers.parseSpec('openai:qwen2.5-7b'), { provider: 'openai', name: 'qwen2.5-7b' });
  assert.deepStrictEqual(providers.parseSpec('claude:claude-opus-5-5'), { provider: 'claude', name: 'claude-opus-5-5' });
  assert.strictEqual(providers.isCloud('claude:claude-opus-5-5'), true);
  assert.strictEqual(providers.isCloud('gpt-oss:20b'), false);
});

test('the quick model only answers short, plain messages', () => {
  const s = { model: 'gpt-oss:20b', routing: { quickModel: 'qwen3:4b' } };
  assert.strictEqual(providers.chooseModel(s, { text: 'hi!', active: { web: true, memory: true } }), 'qwen3:4b');
  assert.strictEqual(providers.chooseModel(s, { text: 'check my email', active: { web: true, google: true } }), 'gpt-oss:20b');
  assert.strictEqual(providers.chooseModel(s, { text: 'hi', attachments: true }), 'gpt-oss:20b');
  assert.strictEqual(providers.chooseModel(s, { text: 'x'.repeat(500) }), 'gpt-oss:20b');
  assert.strictEqual(providers.chooseModel({ model: 'gpt-oss:20b', routing: {} }, { text: 'hi' }), 'gpt-oss:20b');
});

const convo = [
  { role: 'system', content: 'be nice' },
  { role: 'user', content: 'weather?' },
  { role: 'assistant', content: '', tool_calls: [{ function: { name: 'weather_get', arguments: { place: 'Oslo' } } }] },
  { role: 'tool', tool_name: 'weather_get', content: 'sunny' }
];

test('tool calls and results get matching ids', () => {
  const m = withIds(convo);
  assert.ok(m[2].tool_calls[0].id);
  assert.strictEqual(m[3].tool_call_id, m[2].tool_calls[0].id);
});

test('OpenAI shape: arguments become a JSON string, results carry the call id', () => {
  const m = toOpenAI(convo);
  assert.strictEqual(m[2].tool_calls[0].type, 'function');
  assert.strictEqual(m[2].tool_calls[0].function.arguments, '{"place":"Oslo"}');
  assert.strictEqual(m[3].role, 'tool');
  assert.strictEqual(m[3].tool_call_id, m[2].tool_calls[0].id);
});

test('Claude shape: system apart, tool_use and tool_result blocks paired', () => {
  const { system, messages } = toClaude(convo);
  assert.strictEqual(system, 'be nice');
  assert.deepStrictEqual(messages.map((m) => m.role), ['user', 'assistant', 'user']);
  const use = messages[1].content.find((b) => b.type === 'tool_use');
  assert.deepStrictEqual(use.input, { place: 'Oslo' });
  const result = messages[2].content[0];
  assert.strictEqual(result.type, 'tool_result');
  assert.strictEqual(result.tool_use_id, use.id);
});

test("Claude's own earlier turn is sent back unchanged", () => {
  const blocks = [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'tool_use', id: 'toolu_1', name: 'x', input: {} }];
  const { messages } = toClaude([{ role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'toolu_1', function: { name: 'x', arguments: {} } }], _raw: { provider: 'claude', blocks } },
    { role: 'tool', tool_call_id: 'toolu_1', content: 'ok' }]);
  assert.deepStrictEqual(messages[1].content, blocks);
  assert.strictEqual(messages[2].content[0].tool_use_id, 'toolu_1');
});

test('OpenAI streams are put back together (text and split-up tool calls)', async () => {
  const lines = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}',
    'data: {"choices":[{"delta":{"content":"lo"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"web_search","arguments":"{\\"query\\":"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"cats\\"}"}}]}}]}',
    'data: [DONE]', ''
  ].join('\n');
  const body = new Blob([lines]).stream();
  const pieces = [];
  const r = await readOpenAIStream(body, (p) => pieces.push(p));
  assert.strictEqual(r.content, 'Hello');
  assert.deepStrictEqual(pieces, ['Hel', 'lo']);
  assert.deepStrictEqual(r.toolCalls, [{ id: 'c1', function: { name: 'web_search', arguments: { query: 'cats' } } }]);
});

test('Claude is never listed without being turned on', async () => {
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ data: [{ id: 'gpt-oss:20b', status: { value: 'loaded' } }] }) });
  try {
    const list = await providers.listAll({ llamacpp: { url: 'http://x' }, providers: { claude: { enabled: false } } });
    assert.ok(list.every((m) => !m.cloud));
    assert.strictEqual(list[0].id, 'gpt-oss:20b');
  } finally { global.fetch = realFetch; }
});

test('an answer that ran out of room is marked, and half a written tool call never runs', async () => {
  const stream = (content) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n`).body;
  assert.strictEqual((await providers._test.readOpenAIStream(stream('Once'))).cut, true);
  const half = await providers._test.readOpenAIStream(stream('Saving. <tool_call><function=code_write_file><parameter=content>half a fi'));
  const out = providers._test.withRescue(half, [{ function: { name: 'code_write_file' } }]);
  assert.strictEqual(out.toolCalls.length, 0);
  assert.strictEqual(out.content, 'Saving.');
});
