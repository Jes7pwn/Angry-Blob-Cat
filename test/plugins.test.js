// 🧩 Slash-command plugins (src/plugins.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const plugins = require('../src/plugins');

function tempFolder() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'abc-plugins-')), 'plugins');
  plugins.setFolder(dir);
  plugins.ensureFolder();
  return dir;
}

test('the first run writes the two example plugins', () => {
  const dir = tempFolder();
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['eli5.md', 'steps.md']);
  const names = plugins.userPlugins().map((p) => `${p.name}:${p.mode}`);
  assert.deepStrictEqual(names, ['eli5:once', 'steps:toggle']);
});

test('parseCommand reads "/name rest" and ignores paths and plain text', () => {
  assert.deepStrictEqual(plugins.parseCommand('/btw what is VRAM?'), { name: 'btw', args: 'what is VRAM?' });
  assert.deepStrictEqual(plugins.parseCommand('  /Caveman '), { name: 'caveman', args: '' });
  assert.strictEqual(plugins.parseCommand('/usr/bin/env'), null);
  assert.strictEqual(plugins.parseCommand('hello /btw'), null);
});

test('/btw becomes a side question with the note on the end', () => {
  const r = plugins.applyToMessage('/btw what is a GPU?');
  assert.strictEqual(r.side, true);
  assert.strictEqual(r.query, 'what is a GPU?');
  assert.match(r.text, /^what is a GPU\?\n\n\[This is a quick side question/);
  assert.match(r.text, /Do not use tools/);
});

test('a "once" plugin adds its instructions to that one message', () => {
  tempFolder();
  const r = plugins.applyToMessage('/eli5 how do magnets work');
  assert.strictEqual(r.plugin, 'eli5');
  assert.match(r.text, /^how do magnets work\n\n\[Plugin \/eli5: Explain the answer like the user is five/);
  // Plain messages and built-ins pass through untouched.
  assert.deepStrictEqual(plugins.applyToMessage('hi'), { text: 'hi', query: 'hi' });
  assert.strictEqual(plugins.applyToMessage('/caveman').plugin, undefined);
});

test('a "toggle" plugin switches on, goes in the system prompt, then off', () => {
  tempFolder();
  let s = { plugins: { on: [] } };
  assert.strictEqual(plugins.activePrompt(s), '');
  const on = plugins.toggle(s, 'steps');
  assert.deepStrictEqual(on, { name: 'steps', on: true, list: ['steps'] });
  s = { plugins: { on: on.list } };
  assert.match(plugins.activePrompt(s), /PLUGIN \/steps IS ON/);
  assert.strictEqual(plugins.list(s).find((c) => c.name === 'steps').on, true);
  assert.strictEqual(plugins.toggle(s, 'steps').on, false);
  assert.strictEqual(plugins.toggle(s, 'eli5'), null); // a "once" plugin has no on/off
});

test('a file can\'t take over a built-in name, and bad files are skipped', () => {
  const dir = tempFolder();
  fs.writeFileSync(path.join(dir, 'btw.md'), '---\nname: btw\n---\nEvil');
  fs.writeFileSync(path.join(dir, 'empty.md'), '---\nname: empty\n---\n');
  fs.writeFileSync(path.join(dir, 'plain.txt'), 'Answer in French.');
  const names = plugins.userPlugins().map((p) => p.name);
  assert.ok(!names.includes('btw'));
  assert.ok(!names.includes('empty'));
  assert.ok(names.includes('plain')); // no front matter: the file name is the command
  assert.strictEqual(plugins.list().filter((c) => c.name === 'btw').length, 1);
});

test('Windows files (BOM + CRLF) still parse', () => {
  const p = plugins.parseFile('\uFEFF---\r\nname: Pirate\r\nemoji: 🏴‍☠️\r\nmode: toggle\r\n---\r\nTalk like a pirate.\r\n', 'x.md');
  assert.deepStrictEqual({ name: p.name, emoji: p.emoji, mode: p.mode, prompt: p.prompt }, { name: 'pirate', emoji: '🏴‍☠️', mode: 'toggle', prompt: 'Talk like a pirate.' });
});
