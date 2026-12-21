// 🤖 Helpers (sub-agents): agent_run hands tasks to fresh chats and collects the answers.
const test = require('node:test');
const assert = require('node:assert');
const subagents = require('../src/subagents');

const call = (name, args = {}) => ({ id: `c-${name}`, function: { name, arguments: args } });
const s = { routing: { fallbackModel: 'second-model', quickModel: '' }, agents: { maxRounds: 3 } };

test('parseArgs takes a list, one task, or JSON text, and keeps at most 4', () => {
  assert.deepEqual(subagents.parseArgs({ tasks: ['a', ' ', 'b'] }).tasks, ['a', 'b']);
  assert.deepEqual(subagents.parseArgs({ task: 'only one' }).tasks, ['only one']);
  assert.deepEqual(subagents.parseArgs('{"tasks":["x"],"model":"second"}'), { tasks: ['x'], dropped: 0, model: 'second' });
  const many = subagents.parseArgs({ tasks: ['1', '2', '3', '4', '5', '6'] });
  assert.equal(many.tasks.length, 4);
  assert.equal(many.dropped, 2);
});

test('pickModel: main = the model answering, second/quick from settings', () => {
  assert.deepEqual(subagents.pickModel(s, 'main', 'main-model'), { spec: 'main-model' });
  assert.deepEqual(subagents.pickModel(s, 'second', 'main-model'), { spec: 'second-model' });
  assert.match(subagents.pickModel(s, 'quick', 'main-model').error, /No Quick model/);
  assert.match(subagents.pickModel({ routing: {} }, 'second', 'x').error, /No Second model/);
});

test('a helper uses a tool, then answers; it never gets agent_run', async () => {
  const seen = [];
  let round = 0;
  const chat = async (spec, messages, tools) => {
    seen.push({ spec, tools: (tools || []).map((t) => t.function.name), first: messages[1].content });
    round++;
    if (round === 1) return { content: '', toolCalls: [call('web_search', { q: 'laptop' }), call('agent_run', { tasks: ['loop'] })] };
    return { content: 'A costs $899.', toolCalls: [] };
  };
  const ran = [];
  const text = await subagents.runOne({
    task: 'Price of laptop A', spec: 'm', chat,
    runTool: async (name) => { ran.push(name); return 'result'; },
    tools: [{ function: { name: 'web_search' } }]
  });
  assert.equal(text, 'A costs $899.');
  assert.deepEqual(ran, ['web_search']); // agent_run from a helper is ignored
  assert.equal(seen[0].first, 'Price of laptop A'); // fresh chat: only the task
});

test('a helper that keeps calling tools stops after maxRounds with no tools on the last round', async () => {
  const toolsPerRound = [];
  const chat = async (_spec, _messages, tools) => {
    toolsPerRound.push(!!tools);
    return tools ? { content: '', toolCalls: [call('web_search')] } : { content: 'final', toolCalls: [] };
  };
  const text = await subagents.runOne({ task: 't', spec: 'm', chat, runTool: async () => 'r', tools: [{ function: { name: 'web_search' } }], maxRounds: 2 });
  assert.equal(text, 'final');
  assert.deepEqual(toolsPerRound, [true, true, false]);
});

test('runAll runs helpers at the same time on the picked model and labels each answer', async () => {
  let running = 0;
  let most = 0;
  const specs = new Set();
  const chat = async (spec, messages) => {
    specs.add(spec);
    running++; most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 20));
    running--;
    return { content: `answer to ${messages[1].content}`, toolCalls: [] };
  };
  const status = [];
  const out = await subagents.runAll({
    s, args: { tasks: ['one', 'two', 'three'], model: 'second' }, current: 'main-model', chat,
    runTool: async () => '', tools: [{ function: { name: 'agent_run' } }], onStatus: (x) => status.push(x)
  });
  assert.equal(most, 3);
  assert.deepEqual([...specs], ['second-model']);
  assert.match(out, /### Helper 1: one\nanswer to one/);
  assert.match(out, /### Helper 3: three\nanswer to three/);
  assert.match(status[0], /3 helpers working \(second\)/);
});

test('runAll: one helper failing does not sink the others; no tasks is an error', async () => {
  const chat = async (_spec, messages) => {
    if (messages[1].content === 'bad') throw new Error('model failed to load');
    return { content: 'ok', toolCalls: [] };
  };
  const out = await subagents.runAll({ s, args: { tasks: ['good', 'bad'] }, current: 'm', chat, runTool: async () => '' });
  assert.match(out, /Helper 1: good\nok/);
  assert.match(out, /Helper 2: bad\nError: model failed to load/);
  assert.match(await subagents.runAll({ s, args: {}, current: 'm', chat, runTool: async () => '' }), /^Error: give agent_run/);
});
