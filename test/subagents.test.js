// 🤖 Helpers (sub-agents): agent_run hands tasks to fresh chats and collects the answers.
const test = require('node:test');
const assert = require('node:assert');
require('./stub-electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const subagents = require('../src/subagents');
const skills = require('../src/skills');
const tools = require('../src/tools');

const call = (name, args = {}) => ({ id: `c-${name}`, function: { name, arguments: args } });
const s = { routing: { fallbackModel: 'second-model', quickModel: '' }, agents: { maxRounds: 3 } };
const plain = (task) => ({ text: task, skill: '', tools: () => [], runTool: async () => '' });

test('parseArgs takes a list, one task, or JSON text, and keeps at most 4', () => {
  assert.deepEqual(subagents.parseArgs({ tasks: ['a', ' ', 'b'] }).tasks, ['a', 'b']);
  assert.deepEqual(subagents.parseArgs({ task: 'only one' }).tasks, ['only one']);
  assert.deepEqual(subagents.parseArgs('{"tasks":["x"],"model":"second"}'), { tasks: ['x'], dropped: 0, model: 'second' });
  assert.equal(subagents.parseArgs({ task: 'x' }).model, 'auto');
  const many = subagents.parseArgs({ tasks: ['1', '2', '3', '4', '5', '6'] });
  assert.equal(many.tasks.length, 4);
  assert.equal(many.dropped, 2);
});

test('pickModel: main = the model answering, second/quick from settings', () => {
  assert.deepEqual(subagents.pickModel(s, 'auto', 'main-model'), { spec: 'main-model' });
  const deep = { routing: { ...s.routing, helperModel: 'cloud-deepseek:deepseek-v4-pro' } };
  assert.deepEqual(subagents.pickModel(deep, undefined, 'main-model'), { spec: 'cloud-deepseek:deepseek-v4-pro' });
  assert.deepEqual(subagents.pickModel(deep, 'main', 'main-model'), { spec: 'main-model' });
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
    helper: plain, onStatus: (x) => status.push(x)
  });
  assert.equal(most, 3);
  assert.deepEqual([...specs], ['second-model']);
  assert.match(out, /### Helper 1: one\nanswer to one/);
  assert.match(out, /### Helper 3: three\nanswer to three/);
  assert.match(status[0], /3 helpers working \(second-model\)/);
});

test('runAll: one helper failing does not sink the others; no tasks is an error', async () => {
  const chat = async (_spec, messages) => {
    if (messages[1].content === 'bad') throw new Error('model failed to load');
    return { content: 'ok', toolCalls: [] };
  };
  const out = await subagents.runAll({ s, args: { tasks: ['good', 'bad'] }, current: 'm', chat, helper: plain });
  assert.match(out, /Helper 1: good\nok/);
  assert.match(out, /Helper 2: bad\nError: model failed to load/);
  assert.match(await subagents.runAll({ s, args: {}, current: 'm', chat, helper: plain }), /^Error: give agent_run/);
});

test('kit: a helper gets the tools its own task needs, asks for more, and never gets helpers', async () => {
  const enabled = { web: true, obsidian: true, github: true, code: false, agents: true };
  const ran = [];
  const k = subagents.kit({ task: 'Look in my notes for the trip', all: tools, enabled, active: { web: true, agents: true }, run: async (n, _a, can) => { ran.push([n, can.agents]); return 'ok'; } });
  const names = () => k.tools().map((t) => t.function.name);
  assert.ok(names().some((n) => n.startsWith('obsidian_')));
  assert.ok(!names().some((n) => n.startsWith('github_')));
  assert.ok(!names().includes('agent_run'));
  assert.match(await k.runTool('tools_enable', { service: 'code' }), /not switched on/);
  assert.match(await k.runTool('tools_enable', { service: 'agents' }), /not switched on/);
  assert.match(await k.runTool('tools_enable', '{"service":"github"}'), /now available/);
  assert.ok(names().some((n) => n.startsWith('github_')));
  await k.runTool('web_search', {});
  assert.deepEqual(ran, [['web_search', false]]);
});

test('kit: a skill\'s "when:" phrase in the task starts it, and a skill brings the tools it names', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'abc-helpers-')), 'Skills');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'trip.md'), '---\nname: Trip\ndescription: Plan a trip.\nwhen: ["plan a trip"]\n---\n1. Call obsidian_search first.\n');
  skills.configure({ dir: () => dir, state: () => ({}) });
  const enabled = { skills: true, obsidian: true, agents: true };
  const make = (task, on = enabled) => subagents.kit({ task, all: tools, enabled: on, active: {}, run: async () => skills.use({ name: 'trip' }) });
  const has = (k) => k.tools().some((t) => t.function.name === 'obsidian_search');
  const woke = make('Plan a trip to Rome');
  assert.equal(woke.skill, 'Trip');
  assert.match(woke.text, /Rome[\s\S]*obsidian_search first/);
  assert.ok(has(woke));
  const reads = make('Something for Rome');
  assert.ok(!has(reads));
  await reads.runTool('skill_use', { name: 'trip' });
  assert.ok(has(reads));
  assert.equal(make('Plan a trip to Rome', { ...enabled, skills: false }).skill, ''); // skills off = off for helpers too
});

test('what the model sent with its tool calls goes back with the results (OpenAI, Claude and Grok need it)', async () => {
  const raw = { items: ['thinking'] };
  let n = 0;
  let sent;
  const chat = async (_s, messages) => { sent = messages; return n++ ? { content: 'done', toolCalls: [] } : { content: '', thinking: 'hm', raw, toolCalls: [call('web_search')] }; };
  await subagents.runOne({ task: 't', spec: 'm', chat, runTool: async () => 'r', tools: [] });
  assert.equal(sent[2]._raw, raw);
  assert.equal(sent[2].thinking, 'hm');
});

test('the picked model fails at the start: the chat\'s model does it. After a step it does not start over', async () => {
  const deep = { routing: { helperModel: 'cloud-deepseek:x' } };
  let step = false;
  const chat = async (spec, messages) => {
    if (spec === 'home') return { content: 'done at home', toolCalls: [] };
    if (step && messages.length === 2) return { content: '', toolCalls: [call('web_search')] };
    throw new Error('no credit');
  };
  const go = () => subagents.runAll({ s: deep, args: { task: 'a' }, current: 'home', chat, helper: plain });
  assert.match(await go(), /Done by home, because x failed: no credit\)\ndone at home/);
  step = true;
  const out = await go();
  assert.match(out, /Error: no credit/);
  assert.doesNotMatch(out, /done at home/);
});
