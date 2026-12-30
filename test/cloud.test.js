// test/cloud.test.js
// ☁️ Cloud services with your own key (src/cloud.js). No real service is called and every key is fake.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-cloud-'));
for (const v of ['TMPDIR', 'TEMP', 'TMP']) process.env[v] = dir;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const providers = require('../src/providers');
const cloud = require('../src/cloud');
const settings = require('../src/settings');
const modelErrors = require('../src/local/model-errors');

const realFetch = global.fetch;
let calls = [];
// answers: what each request gets, in order: a Response or a function that makes one
const pretend = (...answers) => {
  calls = [];
  global.fetch = async (url, o = {}) => {
    calls.push({ url: String(url), headers: o.headers, body: o.body && JSON.parse(o.body) });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    return a();
  };
};
const json = (o, status = 200) => () => new Response(JSON.stringify(o), { status });
const stream = (...parts) => () => new Response(parts.map((p) => `data: ${JSON.stringify(p)}\n\n`).join(''));
test.afterEach(() => { global.fetch = realFetch; cloud._test.lists.clear(); });

const tools = [{ type: 'function', function: { name: 'weather_get', description: 'Weather', parameters: { type: 'object', properties: { place: { type: 'string' } } } } }];
const convo = [
  { role: 'system', content: 'be nice' },
  { role: 'user', content: 'weather?', images: ['iVBOR'] },
  { role: 'assistant', content: '', tool_calls: [{ id: 'other-model-id', function: { name: 'weather_get', arguments: { place: 'Oslo' } } }] },
  { role: 'tool', content: 'sunny' }
];
const on = (id, more = {}) => { providers.saveKey(`cloud-${id}`, 'FAKE-key-1'); return { cloud: { [id]: { on: true, ...more } } }; };
const ask = (id, name, s, messages = convo) => providers.chat({ s, spec: `cloud-${id}:${name}`, messages, tools, onToken: () => {}, onToolWriting: () => {} });

test('model ids name the service, and count as cloud', () => {
  assert.deepStrictEqual(providers.parseSpec('cloud-openrouter:a/b:free'), { provider: 'cloud-openrouter', name: 'a/b:free' });
  assert.strictEqual(providers.isCloud('cloud-openai:gpt-6.3-astra'), true);
  assert.strictEqual(providers.isLocal('cloud-openai:gpt-6.3-astra'), false);
  assert.strictEqual(providers.isCloud('openai:my-model'), false);
  const saved = { model: 'cloud-openai:gpt-6.3-astra' };
  settings.migrateFromOllama(saved);
  assert.deepStrictEqual(saved, { model: 'cloud-openai:gpt-6.3-astra' }, 'not mistaken for an old Ollama name');
});

test('keys: each service has its own, encrypted, on the list of saved secrets, never sent back', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const line = main.split('\n').find((l) => l.startsWith('const SAVED_SECRETS'));
  for (const id of cloud.IDS) {
    assert.ok(line.includes(`'${id}'`), `${id} is missing from SAVED_SECRETS`);
    assert.deepStrictEqual(providers.cloudChange(id, { key: `FAKE-${id}` }), { on: true }, 'saving a key turns it on; the key is not in the settings');
    assert.strictEqual(providers.readKey(`cloud-${id}`), `FAKE-${id}`);
  }
  assert.ok(fs.readdirSync(dir).every((f) => !fs.readFileSync(path.join(dir, f)).includes('FAKE-')));
  assert.ok(!JSON.stringify(providers.cloudStatus({})).includes('FAKE-'));
  assert.deepStrictEqual(providers.cloudChange('openai', { key: '' }), { on: false });
  assert.strictEqual(providers.hasKey('cloud-openai'), false);
  assert.throws(() => providers.cloudChange('nope', { key: 'x' }));
});

test('off, or no key: nothing is sent', async () => {
  pretend(json({ data: [] }));
  providers.saveKey('cloud-openai', '');
  await assert.rejects(ask('openai', 'gpt-6.3-astra', { cloud: { openai: { on: true } } }), /No OpenAI API key/);
  on('openai');
  await assert.rejects(ask('openai', 'gpt-6.3-astra', { cloud: {} }), /switched off/);
  await providers.listAll({ cloud: { openai: { on: false } } });
  assert.ok(calls.every((c) => new URL(c.url).hostname !== 'api.openai.com'));
});

test('OpenAI: only chat models are listed, a filter narrows them, the ones in use stay', async () => {
  const ids = ['gpt-6.1-sol', 'gpt-6.3-astra', 'gpt-6.3-astra-2026-12-01', 'gpt-4o', 'gpt-4', 'gpt-image-2', 'gpt-4o-mini-tts', 'text-embedding-3-small', 'whisper-1', 'o4-mini'];
  pretend(json({ data: ids.map((id) => ({ id })) }));
  const names = async (s) => (await cloud.list('openai', s, 'k')).map((m) => m.name);
  assert.deepStrictEqual(await names({}), ['o4-mini', 'gpt-6.3-astra', 'gpt-6.1-sol', 'gpt-4o']);
  assert.deepStrictEqual(await names({ cloud: { openai: { filter: 'Astra, o4' } }, model: 'cloud-openai:gpt-6.1-sol' }), ['o4-mini', 'gpt-6.3-astra', 'gpt-6.1-sol']);
  assert.strictEqual(calls.length, 1, 'the list is remembered');
  cloud.forget('openai');
  global.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.deepStrictEqual(await names({ model: 'cloud-openai:gpt-6.1-sol' }), ['gpt-6.1-sol'], 'no internet: your pick is still there');
});

test('OpenAI: the Responses request, and a tool call with its thinking going back', async () => {
  const thought = { type: 'reasoning', id: 'rs_1', encrypted_content: 'xyz', summary: [] };
  const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'weather_get', arguments: '{"place":"Rome"}' };
  pretend(stream(
    { type: 'response.output_item.done', output_index: 0, item: thought },
    { type: 'response.output_item.added', output_index: 1, item: { ...call, arguments: '' } },
    { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"place":"Rome"}' },
    { type: 'response.output_item.done', output_index: 1, item: call },
    { type: 'response.completed', response: {} }
  ), stream({ type: 'response.output_text.delta', delta: 'Hel' }, { type: 'response.output_text.delta', delta: 'lo' }, { type: 'response.completed' }));
  const s = on('openai', { effort: 'high' });
  const r = await ask('openai', 'gpt-6.3-astra', s);
  const { url, headers, body } = calls[0];
  assert.strictEqual(url, 'https://api.openai.com/v1/responses');
  assert.strictEqual(headers.Authorization, 'Bearer FAKE-key-1');
  assert.strictEqual(body.store, false);
  assert.strictEqual(body.instructions, 'be nice');
  assert.deepStrictEqual(body.reasoning, { effort: 'high' });
  assert.deepStrictEqual([body.tools[0].name, body.tools[0].strict], ['weather_get', false]);
  assert.strictEqual(body.input[0].content[1].image_url, 'data:image/png;base64,iVBOR');
  assert.strictEqual(body.input[1].call_id, body.input[2].call_id);
  assert.deepStrictEqual(r.toolCalls, [{ id: 'call_1', function: { name: 'weather_get', arguments: { place: 'Rome' } } }]);

  const next = [...convo, { role: 'assistant', content: '', tool_calls: r.toolCalls, _raw: r.raw }, { role: 'tool', tool_call_id: 'call_1', content: 'hot' }];
  assert.strictEqual((await ask('openai', 'gpt-6.3-astra', s, next)).content, 'Hello');
  assert.deepStrictEqual(calls[1].body.input.slice(3), [thought, call, { type: 'function_call_output', call_id: 'call_1', output: 'hot' }]);
  assert.ok(!JSON.stringify(cloud._test.toResponses(next, 'cloud-xai:grok', { ...providers._test }).input).includes('xyz'), 'one model\'s thinking never goes to another');
});

test('OpenAI: a refused thinking level is dropped; a cut or broken answer never runs half a tool call', async () => {
  pretend(json({ error: { message: "Unsupported value: 'reasoning.effort'" } }, 400), stream({ type: 'response.output_text.delta', delta: 'ok' }, { type: 'response.completed' }));
  const s = on('openai', { effort: 'max' });
  assert.strictEqual((await ask('openai', 'gpt-4o', s)).content, 'ok');
  assert.strictEqual(calls[1].body.reasoning, undefined);
  const half = { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c', name: 'weather_get', arguments: '{"pl' } };
  pretend(stream(half, { type: 'response.incomplete' }));
  const cut = await ask('openai', 'gpt-4o', s);
  assert.deepStrictEqual([cut.cut, cut.toolCalls], [true, []]);
  pretend(stream(half));
  await assert.rejects(ask('openai', 'gpt-4o', s), /stopped in the middle/);
  pretend(stream({ type: 'response.failed', response: { error: { code: 'server_error', message: 'oops' } } }));
  await assert.rejects(ask('openai', 'gpt-4o', s), /oops/);
});

test('Gemini: thought signatures go back, and another model\'s call gets the stand-in', async () => {
  const sig = { google: { thought_signature: 'SIG' } };
  pretend(stream({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'g1', extra_content: sig, function: { name: 'weather_get', arguments: '{}' } }] } }] }));
  const s = on('gemini');
  const r = await ask('gemini', 'gemini-3.8-flash', s);
  assert.strictEqual(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.strictEqual(calls[0].body.messages[2].tool_calls[0].extra_content.google.thought_signature, 'skip_thought_signature_validator');
  await ask('gemini', 'gemini-3.8-flash', s, [...convo, { role: 'assistant', content: '', tool_calls: r.toolCalls }, { role: 'tool', content: 'x' }]);
  assert.deepStrictEqual(calls[1].body.messages[4].tool_calls[0].extra_content, sig);
  assert.ok(!JSON.stringify(providers._test.toOpenAI([{ role: 'assistant', content: '', tool_calls: r.toolCalls }])).includes('SIG'), 'only Gemini gets it');
});

test('OpenRouter, Mistral, DeepSeek: their own rules', async () => {
  pretend(stream({ choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'a' }] } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'b', signature: 's' }], tool_calls: [{ index: 0, id: 'r1', function: { name: 'weather_get', arguments: '{}' } }] } }] }));
  let s = on('openrouter');
  const r = await ask('openrouter', 'x/y', s);
  await ask('openrouter', 'x/y', s, [...convo, { role: 'assistant', content: '', tool_calls: r.toolCalls, _raw: r.raw }, { role: 'tool', content: 'x' }]);
  assert.deepStrictEqual(calls[1].body.messages[4].reasoning_details, [{ type: 'reasoning.text', index: 0, text: 'ab', signature: 's' }]);

  pretend(stream({ choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'hm' }] }] } }] }, { choices: [{ delta: { content: 'Hi' } }] }));
  s = on('mistral');
  const m = await ask('mistral', 'mistral-large-latest', s);
  assert.deepStrictEqual([m.thinking, m.content], ['hm', 'Hi']);
  const [, , said, result] = calls[0].body.messages;
  assert.match(said.tool_calls[0].id, /^[a-z0-9]{9}$/i);
  assert.strictEqual(result.tool_call_id, said.tool_calls[0].id);

});

test('DeepSeek: thinks with tools, brings its thoughts back, and copes when it is refused', async () => {
  const answer = stream({ choices: [{ delta: { reasoning_content: 'let me look' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'd1', function: { name: 'weather_get', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] });
  pretend(answer);
  let s = on('deepseek', { effort: 'max' });
  const old = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'weather?' }];
  const r = await ask('deepseek', 'deepseek-flash', s, old);
  assert.deepStrictEqual([calls[0].body.thinking, calls[0].body.reasoning_effort], [{ type: 'enabled' }, 'max']);
  assert.strictEqual(calls[0].body.messages[1].reasoning_content, '', 'an old answer has no thoughts left: empty, not missing');
  const next = [...old, { role: 'assistant', content: '', thinking: r.thinking, tool_calls: r.toolCalls }, { role: 'tool', tool_call_id: 'd1', content: 'hot' }];
  await ask('deepseek', 'deepseek-flash', s, next);
  assert.strictEqual(calls[1].body.messages[3].reasoning_content, 'let me look');
  assert.ok(!('reasoning_content' in calls[1].body.messages[4]) && !('reasoning_content' in calls[1].body.messages[0]));

  pretend(json({ error: { message: 'The reasoning_content in the thinking mode must be passed back to the API.' } }, 400), stream({ choices: [{ delta: { content: 'ok' } }] }));
  assert.strictEqual((await ask('deepseek', 'deepseek-flash', s, next)).content, 'ok');
  assert.deepStrictEqual([calls[1].body.thinking, calls[1].body.reasoning_effort], [{ type: 'disabled' }, undefined]);
  assert.ok(!JSON.stringify(calls[1].body).includes('reasoning_content'));

  s = on('deepseek', { effort: 'off' });
  pretend(stream({ choices: [{ delta: { content: 'half' }, finish_reason: 'insufficient_system_resource' }] }));
  await assert.rejects(ask('deepseek', 'deepseek-flash', s), /DeepSeek stopped in the middle.*too busy/);
  assert.deepStrictEqual(calls[0].body.thinking, { type: 'disabled' });

  pretend(json({ data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] }));
  const can = Object.fromEntries((await cloud.list('deepseek', {}, 'k')).map((m) => [m.name, m.capabilities.includes('vision')]));
  assert.deepStrictEqual(can, { 'deepseek-flash': true, 'deepseek-v4-pro': false });
});

test('errors are plain, never hold the key, and never blame llama.cpp', async () => {
  const s = on('groq');
  const fails = async (answer) => { pretend(answer); return ask('groq', 'm', s).then(() => assert.fail('should fail'), (e) => e); };
  assert.match((await fails(json({ error: { message: 'bad key FAKE-key-1' } }, 401))).message, /didn't accept your API key/);
  assert.match((await fails(json([{ error: { code: 400, message: 'Please pass a valid API key' } }], 400))).message, /didn't accept your API key/); // Gemini's real answer
  assert.match((await fails(json({ error: { message: 'You exceeded your current quota' } }, 429))).message, /no credit left/);
  assert.match((await fails(json({ error: { message: 'slow down' } }, 429))).message, /speed limit/);
  const e = await fails(json({ error: { message: 'model not found FAKE-key-1' } }, 500));
  assert.ok(!e.message.includes('FAKE-key-1'));
  assert.strictEqual(modelErrors.explain(e, { model: 'm' }), e.message);
  assert.match((await fails(() => { throw new TypeError('fetch failed'); })).message, /Can't reach Groq/);
  const stop = await fails(() => { throw Object.assign(new Error('x'), { name: 'AbortError' }); });
  assert.strictEqual(stop.name, 'AbortError', 'Stop stays Stop');
});

test('Check asks OpenRouter about the key itself, because its list needs none', async () => {
  on('openrouter');
  pretend(json({ error: { message: 'no' } }, 401));
  const r = await providers.cloudCheck('openrouter');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(calls[0].url, 'https://openrouter.ai/api/v1/key');
});

test('your own server is marked ☁️ when it is not at home', () => {
  for (const u of ['http://127.0.0.1:1234/v1', 'http://localhost:1/v1', 'http://192.168.1.5/v1', 'http://[::1]:80', 'http://gaming-pc:80', 'http://100.101.1.2']) assert.strictEqual(providers._test.isHome(u), true, u);
  for (const u of ['https://api.together.xyz/v1', 'http://8.8.8.8/v1', 'http://100.1.1.1']) assert.strictEqual(providers._test.isHome(u), false, u);
});
