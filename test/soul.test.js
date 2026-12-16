// test/soul.test.js
// Soul.md = who the cat IS (read every chat). Memories.md = what it KNOWS about you.
//
//   Soul.md missing ─► made from the default + old Personality file lines
//   soul_learn       ─► asks Yes/No first, then adds a line under "## Learned"
//   memory_save      ─► refuses "User's name is Neko" (that's the cat's name)
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const memory = require('../src/memory');
const tools = require('../src/tools');

const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-soul-'));
const folder = path.join(vault, 'Angry Blob Cat');
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, 'Personality - Angry Blob Cat.md'),
  '# Angry Blob Cat: personality\n\n## Core\n- I am Angry Blob Cat, a chibi blob.\n- I\'m grumpy on the outside but I really care about my human.\n\n## Learned\n- I call the user "boss".\n');
const settings = { load: () => ({ obsidian: { vault }, memory: { enabled: true, folder: 'Angry Blob Cat' } }) };
memory.configure({ settings, userData: vault });

test('Soul.md is made on first read and keeps old learned traits', () => {
  const text = memory.soulText({ basePrompt: 'Be a pirate.', defaultPrompt: 'default' });
  assert.ok(fs.existsSync(path.join(folder, 'Soul.md')));
  assert.match(text, /My name is Neko/);
  assert.match(text, /I call the user "boss"/);      // moved from the old file
  assert.match(text, /Be a pirate\./);                // custom Settings personality kept
  assert.doesNotMatch(text, /I am Angry Blob Cat, a chibi blob/); // old template line dropped
  assert.doesNotMatch(text, /<!--/);                  // notes for David are not sent
  assert.strictEqual(memory.soulName(), 'Neko');
});

test('Soul.md edits by the user are read as-is', () => {
  const file = memory.soulFile();
  const before = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '# Soul\n- My name is Mochi.\n');
  assert.strictEqual(memory.soulText(), '# Soul\n- My name is Mochi.');
  fs.writeFileSync(file, before);
});

test('soul_learn asks first and appends under Learned', () => {
  const tool = tools.TOOLS ? tools.TOOLS.soul_learn : null;
  const def = tools.definitions({ memory: true }).map((d) => d.function.name);
  assert.ok(def.includes('soul_learn'));
  assert.ok(!def.includes('personality_learn'));
  if (tool) assert.ok(tool.confirm({ trait: 'x' }).includes('Soul.md'));
  assert.match(memory.soulLearn({ trait: 'I purr when the build passes.' }), /Added/);
  assert.match(memory.soulLearn({ trait: 'I purr when the build passes.' }), /already/);
  const text = fs.readFileSync(memory.soulFile(), 'utf8');
  assert.ok(text.trimEnd().endsWith('- I purr when the build passes.'));
});

test('memory_save refuses the cat\'s name as the user\'s name', () => {
  assert.throws(() => memory.save({ fact: 'User\'s name is Neko.' }), /MY name/);
  assert.match(memory.save({ fact: 'David\'s name is David.' }), /Remembered/);
});

test('the prompt says facts about the cat go to Soul.md', () => {
  assert.match(memory.stablePrompt(), /soul_learn/);
  assert.doesNotMatch(memory.stablePrompt(), /Your personality/);
});
