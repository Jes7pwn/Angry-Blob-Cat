// 🛟 Tool calls the model wrote as TEXT (llama-server could not read them) still run.
// Run with:  npm test
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const { rescueToolCalls, toolTextFilter, withRescue } = require('../src/providers')._test;

const NAMES = ['blender_run', 'web_search'];

test('Qwen XML with missing closing tags (what David saw) becomes a real blender_run call', () => {
  const text = 'Let me bake it.\n<tool_call>\n<function=blender_run>\n<parameter=code>\nimport bpy, os\n# Set cache to a known location\nprint("hi")\n\n<parameter=render>\ntrue\n\n<parameter=title>\nBake data to known dir\n\n\n';
  const r = rescueToolCalls(text, NAMES);
  assert.ok(r);
  assert.strictEqual(r.content, 'Let me bake it.');
  assert.strictEqual(r.toolCalls.length, 1);
  const { name, arguments: args } = r.toolCalls[0].function;
  assert.strictEqual(name, 'blender_run');
  assert.strictEqual(args.code.trim(), 'import bpy, os\n# Set cache to a known location\nprint("hi")', 'the # comments are kept');
  assert.strictEqual(args.render, true);
  assert.strictEqual(args.title.trim(), 'Bake data to known dir');
});

test('Qwen XML with all closing tags, and two calls', () => {
  const text = '<tool_call><function=web_search><parameter=query>blender fluid</parameter></function></tool_call>\n<tool_call><function=blender_run><parameter=code>x = 1</parameter><parameter=new>false</parameter></function></tool_call>';
  const r = rescueToolCalls(text, NAMES);
  assert.deepStrictEqual(r.toolCalls.map((c) => [c.function.name, c.function.arguments]), [['web_search', { query: 'blender fluid' }], ['blender_run', { code: 'x = 1', new: false }]]);
});

test('Hermes JSON tool calls are rescued too', () => {
  const r = rescueToolCalls('<tool_call>\n{"name": "web_search", "arguments": {"query": "meshy"}}\n</tool_call>', NAMES);
  assert.deepStrictEqual(r.toolCalls[0].function, { name: 'web_search', arguments: { query: 'meshy' } });
});

test('unknown tools and normal text are left alone', () => {
  assert.strictEqual(rescueToolCalls('Hello!', NAMES), null);
  assert.strictEqual(rescueToolCalls('<function=rm_rf><parameter=path>/</parameter>', NAMES), null);
  const real = { content: '<function=blender_run>', thinking: '', toolCalls: [{ id: 'a', function: { name: 'web_search', arguments: {} } }] };
  assert.strictEqual(withRescue(real, [{ function: { name: 'blender_run' } }]), real, 'a real tool call wins');
  const noTools = { content: '<function=blender_run><parameter=code>x</parameter>', thinking: '', toolCalls: [] };
  assert.strictEqual(withRescue(noTools, []), noTools, 'no tools offered: nothing to rescue');
});

test('the chat never shows the raw tags while streaming', () => {
  let shown = '';
  const push = toolTextFilter((p) => { shown += p; });
  for (const piece of ['Sure, ', 'baking now. <', 'tool', '_call>\n<function=blender_run>', '<parameter=code>x']) push(piece);
  assert.strictEqual(shown, 'Sure, baking now. ');
  let shown2 = '';
  const push2 = toolTextFilter((p) => { shown2 += p; });
  for (const piece of ['a < b and ', 'b > c']) push2(piece);
  assert.strictEqual(shown2, 'a < b and b > c', 'a normal "<" still shows');
});
