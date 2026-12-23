// test/tools.test.js
// Smoke tests: every tool the model can call is put together correctly.
// Run them with:  npm test
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const tools = require('../src/tools');

const names = Object.keys(tools.TOOLS);
const allOn = new Proxy({}, { get: () => true }); // every service switched on

test('there are tools to test', () => {
  assert.ok(names.length > 50, `only ${names.length} tools found`);
});

test('every tool has a description, a schema and a run function', () => {
  for (const name of names) {
    const t = tools.TOOLS[name];
    assert.match(name, /^[a-z][a-z0-9_]*$/, `${name}: tool names are lower_snake_case`);
    assert.ok(typeof t.description === 'string' && t.description.length > 10, `${name}: needs a description`);
    assert.strictEqual(typeof t.run, 'function', `${name}: needs a run function`);
    assert.strictEqual(t.parameters?.type, 'object', `${name}: parameters must be { type: 'object', ... }`);
    assert.strictEqual(typeof (t.parameters.properties ?? {}), 'object', `${name}: properties must be an object`);
    for (const req of t.parameters.required || []) {
      assert.ok(req in (t.parameters.properties || {}), `${name}: required "${req}" is not in properties`);
    }
    if (t.confirm) assert.strictEqual(typeof t.confirm, 'function', `${name}: confirm must be a function`);
    if (t.precheck) assert.strictEqual(typeof t.precheck, 'function', `${name}: precheck must be a function`);
  }
});

test('every tool has a friendly label for the tool chips', () => {
  for (const name of names) assert.ok(tools.LABELS[name], `${name}: add it to LABELS in tools.js`);
});

test('definitions() gives the model every tool when all services are on', () => {
  const defs = tools.definitions(allOn);
  // "hidden" tools are left out on purpose (skill_use, while there are no skills).
  assert.strictEqual(defs.length, names.filter((n) => !tools.TOOLS[n].hidden?.()).length);
  for (const d of defs) {
    assert.strictEqual(d.type, 'function');
    assert.ok(d.function.name && d.function.description && d.function.parameters);
  }
});

test('definitions() leaves out services that are off', () => {
  const defs = tools.definitions({ web: true });
  assert.ok(defs.length > 0);
  for (const d of defs) assert.strictEqual(tools.serviceOf(d.function.name), 'web');
});

test('runTool refuses unknown tools and switched-off services', async () => {
  assert.match(await tools.runTool('no_such_tool', {}, async () => true, allOn), /^Error: there is no tool/);
  assert.match(await tools.runTool('web_search', { query: 'x' }, async () => true, {}), /turned off/);
});

test('a "No" in the Yes/No pop-up stops an action', async () => {
  let ran = false;
  const fake = { service: 'web', description: 'pretend action for the test', parameters: { type: 'object', properties: {} },
    confirm: () => 'Do it?', run: () => { ran = true; return 'done'; } };
  tools.TOOLS.__test_action = fake;
  try {
    const result = await tools.runTool('__test_action', {}, async () => false, allOn);
    assert.match(result, /said no/);
    assert.strictEqual(ran, false);
    assert.strictEqual(tools.isAction('__test_action'), true);
  } finally {
    delete tools.TOOLS.__test_action;
  }
});
