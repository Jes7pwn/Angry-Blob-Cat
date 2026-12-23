// test/toolpick.test.js
// ⚡ Sending fewer tools: the right services are picked for a message.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const tools = require('../src/tools');
const toolpick = require('../src/toolpick');

const allOn = { google: true, web: true, obsidian: true, pc: true, code: true, music: true, images: true,
  system: true, discord: true, github: true, desk: true, learn: true, memory: true };
const picked = (text, enabled = allOn) => Object.keys(toolpick.pick(enabled, [text])).sort();

test('core services are always sent', () => {
  assert.deepStrictEqual(picked('hello there'), ['learn', 'memory', 'web']);
});

test('keywords wake the matching service', () => {
  assert.ok(picked('What is on my calendar tomorrow?').includes('google'));
  assert.ok(picked('play some lofi').includes('music'));
  assert.ok(picked('How hot is my GPU?').includes('system'));
  assert.ok(picked('open an issue on my github repo').includes('github'));
  assert.ok(picked('draw a cat in a wizard hat').includes('images'));
  assert.ok(!picked('draw a cat in a wizard hat').includes('google'));
});

test('a follow-up keeps the tools of the message before it', () => {
  const p = toolpick.pick(allOn, ['draw a grumpy cat', 'now make it pink']);
  assert.ok(p.images);
});

test('switched-off services are never picked', () => {
  assert.deepStrictEqual(picked('check my email', { web: true, google: false }), ['web']);
});

test('the left-out services are offered through tools_enable', () => {
  const p = toolpick.pick(allOn, ['hello']);
  const missing = toolpick.leftOut(allOn, p);
  assert.ok(missing.includes('github') && !missing.includes('web'));
  const def = toolpick.enableToolDefinition(missing);
  assert.strictEqual(def.function.name, 'tools_enable');
  assert.deepStrictEqual(def.function.parameters.properties.service.enum, missing);
});

test('every service in Settings has a keyword list', () => {
  for (const s of Object.keys(allOn)) assert.ok(toolpick.KEYWORDS[s], `${s} has no keywords`);
});

test('an MCP tool server wakes when you name it, and waits behind tools_enable otherwise', () => {
  const enabled = { web: true, mcp_notion: true };
  assert.ok(toolpick.pick(enabled, ['add this to Notion please']).mcp_notion);
  const p = toolpick.pick(enabled, ['hello']);
  assert.ok(!p.mcp_notion);
  assert.deepStrictEqual(toolpick.leftOut(enabled, p), ['mcp_notion']);
});

test('a skill brings the tools it names, but never one you switched off', () => {
  const serviceOf = (name) => tools.getTool(name)?.service;
  const text = 'Use page_preview_look, then `gmail_search`. Ignore some_other_word.';
  assert.deepStrictEqual(toolpick.named({ preview3d: true, google: false, web: true }, text, serviceOf), { preview3d: true });
  assert.deepStrictEqual(toolpick.named({ google: true }, 'no tools, just snake_case words', serviceOf), {});
});
