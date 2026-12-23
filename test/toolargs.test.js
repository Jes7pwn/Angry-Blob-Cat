// test/toolargs.test.js: broken tool inputs never reach a tool or its Yes/No pop-up (src/toolargs.js).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { check } = require('../src/toolargs');
const tools = require('../src/tools');
const memory = require('../src/memory');
const providers = require('../src/providers');
const allOn = new Proxy({}, { get: () => true });

const schema = { type: 'object', properties: { n: { type: 'integer' }, on: { type: 'boolean' }, text: { type: 'string' },
  kind: { type: 'string', enum: ['song', 'album'] }, list: { type: 'array' }, any: {} }, required: ['text'] };

test('good inputs pass, harmless slips are repaired', () => {
  assert.deepStrictEqual(check(schema, { text: 'a', n: 3 }).args, { text: 'a', n: 3 });
  assert.deepStrictEqual(check(schema, '{"text":12,"n":"5","on":"true","kind":"Song","list":"[1]","any":{"x":1}}').args,
    { text: '12', n: 5, on: true, kind: 'song', list: [1], any: { x: 1 } });
  assert.deepStrictEqual(check(schema, { text: '', n: null }).args, { text: '' }); // empty text is allowed, null = not given
  assert.deepStrictEqual(check({ type: 'object', properties: {} }, '').args, {});
});

test('bad inputs say what is wrong', () => {
  assert.match(check(schema, {}).error, /missing: "text"/);
  assert.match(check(schema, { text: null }).error, /missing: "text"/);
  assert.match(check(schema, { text: 'a', n: 'loud' }).error, /"n" must be a whole number, not "loud"/);
  assert.match(check(schema, { text: 'a', kind: 'film' }).error, /one of "song", "album"/);
  assert.match(check(schema, '{"text":"a').error, /cut off/);
  assert.match(check(schema, [1]).error, /one JSON object/);
});

test('MCP-style schemas: several types and unknown rules are fine', () => {
  const mcp = { type: 'object', properties: { a: { type: ['string', 'null'] }, b: { anyOf: [{ type: 'string' }] }, c: { type: ['number', 'string'] } }, required: ['a'] };
  assert.deepStrictEqual(check(mcp, { a: null, b: 4, c: '7' }).args, { a: null, b: 4, c: '7' });
});

test('no tool shows a pop-up for broken or missing inputs', async () => {
  for (const [name, t] of Object.entries(tools.TOOLS)) {
    if (!t.confirm || !t.parameters.required?.length) continue;
    for (const bad of ['{"broken', {}]) {
      let asked = false;
      const result = await tools.runTool(name, bad, async () => { asked = true; return false; }, allOn);
      assert.match(result, /^Error: \w+ did not run/, name);
      assert.strictEqual(asked, false, name);
    }
  }
});

test('a cut-off tool call from the stream keeps its text, so the check can explain it', async () => {
  const line = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'memory_save', arguments: '{"fact":"Da' } }] } }] })}\n`;
  const out = await providers._test.readOpenAIStream(new Response(line).body);
  assert.strictEqual(out.toolCalls[0].function.arguments, '{"fact":"Da');
  // …and what goes back to the model is valid JSON again.
  assert.strictEqual(providers._test.toOpenAI([{ role: 'assistant', content: '', tool_calls: out.toolCalls }])[0].tool_calls[0].function.arguments, '{}');
});

test('memory_forget shows what it would remove, and asks first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-forget-'));
  memory.configure({ userData: dir, settings: { load: () => ({ memory: { enabled: true }, obsidian: {} }) } });
  const file = path.join(memory.memoryDir(), 'Memories.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# Memories\n\n- 2026-01-01 · Dog is Biscuit\n- 2026-01-02 · Likes tea\n');
  let popup = '';
  const run = (text, yes) => tools.runTool('memory_forget', { text }, async (q) => { popup = q; return yes; }, allOn);
  assert.match(await run('biscuit', false), /said no/);
  assert.match(popup, /Forget this memory\?[\s\S]*Dog is Biscuit/);
  assert.match(fs.readFileSync(file, 'utf8'), /Biscuit/);
  popup = '';
  assert.match(await run('unicorn', true), /couldn't find/);
  assert.strictEqual(popup, '');
  assert.match(await run('biscuit', true), /Forgot 1 memory/);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /Biscuit/);
  assert.match(fs.readFileSync(file, 'utf8'), /Likes tea/);
});
