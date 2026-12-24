// test/prompt.test.js
// src/prompt.js builds the system prompt and decides which services are on.
// It was moved out of main.js (Stage 0 of the Rust plan); these tests pin
// down what it does, so the Rust version in Stage 3 can be checked against them.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const settings = require('../src/settings');
const os = require('os'), fs = require('fs'), path = require('path');
require('../src/memory').configure({ settings, userData: fs.mkdtempSync(path.join(os.tmpdir(), 'abc-prompt-')) });
const prompt = require('../src/prompt');

const base = () => JSON.parse(JSON.stringify(settings.DEFAULTS));

test('the prompt names the character and today\'s date', () => {
  const text = prompt.buildSystemPrompt(base(), {});
  assert.match(text, /Angry Blob Cat/);
  assert.match(text, /Today's date is \d{4}-\d{2}-\d{2}/);
});

test('each switched-on service adds its own instructions', () => {
  const on = prompt.buildSystemPrompt(base(), { web: true, control: true });
  assert.match(on, /web_search/);
  assert.match(on, /ui_click/);
  const off = prompt.buildSystemPrompt(base(), {});
  assert.doesNotMatch(off, /web_search/);
  assert.match(off, /Switched off now/);
});

test('reply styles change the prompt', () => {
  const s = base();
  s.speed.style = 'caveman';
  assert.match(prompt.buildSystemPrompt(s, {}), /CAVEMAN/);
});

test('guests only ever get pictures, never the PC', () => {
  const s = base();
  s.services.images = true;
  s.discord.guestImages = true;
  assert.deepStrictEqual(Object.keys(prompt.enabledServices(s, { guest: true })), ['images']);
});

test('clicking, Blender and 3D windows only work from this PC\'s own chat', () => {
  const s = base();
  Object.assign(s.services, { control: true, blender: true, preview3d: true });
  const app = prompt.enabledServices(s, { from: 'app' });
  const discord = prompt.enabledServices(s, { from: 'discord' });
  assert.ok(app.blender && app.preview3d);
  assert.strictEqual(app.control, process.platform !== 'linux', 'computer control is Windows only');
  assert.ok(!discord.control && !discord.blender && !discord.preview3d);
});

test('every service label is a real service key', () => {
  const keys = Object.keys(prompt.enabledServices(base()));
  for (const k of Object.keys(prompt.SERVICE_LABELS)) assert.ok(keys.includes(k), `${k} has a label but is not a service`);
});
