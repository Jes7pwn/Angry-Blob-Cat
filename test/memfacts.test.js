// test/memfacts.test.js
// 🧠 Facts that disagree are flagged and all kept; the user and the cat are not mixed up.
// Made-up names only: User-A is the user, Assistant-B is the cat.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const facts = require('../src/memfacts');
const memory = require('../src/memory');
const tools = require('../src/tools');

// A fresh memory folder with these facts in it.
function start(...lines) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-facts-'));
  memory.configure({ userData: vault, settings: { load: () => ({ obsidian: { vault }, memory: { enabled: true, folder: 'M', indexVault: true } }) } });
  const file = path.join(memory.memoryDir(), 'Memories.md');
  fs.writeFileSync(path.join(memory.memoryDir(), 'Soul.md'), '# Soul\n- My name is Assistant-B.\n');
  fs.writeFileSync(file, `# Memories\n\n${lines.map((l) => `- 2026-01-01 · ${l}\n`).join('')}`);
  return { file, read: () => fs.readFileSync(file, 'utf8') };
}
const clash = (...lines) => facts.conflicts(lines).length > 0;

test('yes/no disagreements are noticed', () => {
  assert.ok(clash('User-A likes tea.', 'User-A does not like tea.'));
  assert.ok(clash('User-A loves tea', 'User-A dislikes tea'));
  assert.ok(clash('User-A uses Windows', 'User-A doesn’t use Windows anymore'));
  assert.ok(clash('User-A is vegetarian', 'User-A is no longer vegetarian'));
  assert.ok(clash('User-A has a car', 'User-A does not have a car'));
});

test('two answers where only one fits are noticed', () => {
  assert.ok(clash('User-A lives in Testville', 'User-A lives in Sampletown'));
  assert.ok(clash('User-A\'s birthday is May 1', 'User-A\'s birthday is June 2'));
  assert.ok(clash('User-A\'s favorite color is red', 'User-A\'s favourite color is blue'));
  assert.ok(clash('The user\'s name is User-A', 'User-A lives in Testville', 'The user lives in Sampletown'));
});

test('facts that fit together are left alone', () => {
  for (const pair of [
    ['User-A likes tea', 'User-A likes coffee'],
    ['User-A likes tea', 'User-C does not like tea'],
    ['User-A likes tea', 'User-A does not like green tea'],
    ['User-A lives in Testville', 'User-A lives in Testville since 2020'],
    ['User-A lives in Sampletown', 'User-A no longer lives in Testville'],
    ['User-A\'s dog is named Rex', 'User-A\'s cat is named Tom'],
    ['User-A\'s favorite color is red', 'User-A\'s favorite food is soup'],
    ['User-A likes tea', 'User-A loves tea']
  ]) assert.ok(!clash(...pair), pair.join(' / '));
});

test('memory_save keeps both facts, changes no old line, and says they disagree', () => {
  const m = start('User-A likes tea');
  const before = m.read();
  const out = memory.save({ fact: 'User-A does not like tea.' });
  assert.match(out, /Remembered[\s\S]*disagrees[\s\S]*User-A likes tea/);
  assert.ok(m.read().startsWith(before));
  assert.match(m.read(), /does not like tea/);
  assert.doesNotMatch(memory.save({ fact: 'User-A plays chess.' }), /disagrees/);
});

test('the prompt flags disagreeing facts, and says nothing when there are none', () => {
  start('User-A lives in Testville', 'User-A lives in Sampletown');
  assert.match(memory.stablePrompt(), /Memories that disagree[\s\S]*Testville" ✗ "User-A lives in Sampletown/);
  start('User-A lives in Testville');
  assert.doesNotMatch(memory.stablePrompt(), /disagree/);
});

test('an old fact is flagged even when it is past the newest 40', () => {
  start('User-A likes tea', ...Array.from({ length: 45 }, (_, i) => `User-A owns book ${i}`), 'User-A hates tea');
  assert.match(memory.stablePrompt(), /"User-A likes tea" ✗ "User-A hates tea"/);
});

test('a fact that only looks like part of another is still saved', () => {
  const m = start('User-A dislikes tea');
  assert.match(memory.save({ fact: 'likes tea' }), /Remembered/);
  assert.match(memory.save({ fact: 'user-a  DISLIKES tea.' }), /already remember/);
  assert.strictEqual(m.read().match(/tea/g).length, 2);
});

test('forgetting a full fact takes only that one, and still asks', async () => {
  const m = start('likes tea', 'User-A dislikes tea');
  let popup = '';
  const run = (yes) => tools.runTool('memory_forget', { text: 'likes tea' }, async (q) => { popup = q; return yes; }, { memory: true });
  assert.match(await run(false), /said no/);
  assert.match(popup, /this memory/);
  assert.doesNotMatch(popup, /dislikes/);
  assert.match(m.read(), /· likes tea/);
  assert.match(await run(true), /Forgot 1 memory/);
  assert.doesNotMatch(m.read(), /· likes tea/);
  assert.match(m.read(), /User-A dislikes tea/);
});

test('the user never gets the cat\'s name', () => {
  const m = start();
  for (const fact of ['User-A\'s name is Assistant-B', 'User-A is called Assistant-B', 'The user goes by Assistant-B.', 'My name is Assistant-B',
    'The user wants to be called Assistant-B']) {
    assert.throws(() => memory.save({ fact }), /MY name/, fact);
  }
  for (const fact of ['Assistant-B is grumpy', 'Assistant-B likes tuna', 'Assistant-B\'s color is gray']) {
    assert.throws(() => memory.save({ fact }), /Soul\.md/, fact);
  }
  assert.doesNotMatch(m.read(), /Assistant-B/);
});

test('someone else may share the cat\'s name, and User-A may talk about the cat', () => {
  start();
  for (const fact of ['User-A\'s dog\'s name is Assistant-B', 'User-A\'s dog is called Assistant-B', 'User-A likes Assistant-B',
    'User-A is called Assistant-Bob']) {
    assert.match(memory.save({ fact }), /Remembered/, fact);
  }
});

test('Soul.md is not searched as if the user wrote it; other notes are', () => {
  start('User-A likes tea');
  const dir = memory.memoryDir();
  fs.writeFileSync(path.join(dir, 'Personality - Old.md'), '- I am a cat\n');
  fs.mkdirSync(path.join(dir, '..', 'Music'));
  fs.writeFileSync(path.join(dir, '..', 'Music', 'Soul.md'), 'Soul music I like\n');
  const names = memory.noteFiles().map((f) => path.relative(path.dirname(dir), f).split(path.sep).join('/')).sort();
  assert.deepStrictEqual(names, ['M/Memories.md', 'Music/Soul.md']);
});
