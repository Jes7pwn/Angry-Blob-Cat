// test/actions.test.js
// ⚡ Actions: your own "when this happens, do that" .md files (src/actions.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const actions = require('../src/actions');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-actions-'));
const dir = path.join(root, 'Actions');
actions.configure({ dir: () => dir });
const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);

test('the folder is made with three examples, all switched off', () => {
  assert.deepStrictEqual(actions.list(), []);
  actions.ensureFolder();
  const list = actions.list();
  assert.deepStrictEqual(list.map((a) => a.id), ['good-night', 'pet-purr', 'task-done']);
  for (const a of list) {
    assert.deepStrictEqual(a.errors, [], a.id);
    assert.strictEqual(a.enabled, false, a.id);
  }
  // Opening it again never overwrites your edits.
  write('pet-purr.md', 'mine');
  actions.ensureFolder();
  assert.strictEqual(fs.readFileSync(path.join(dir, 'pet-purr.md'), 'utf8'), 'mine');
});

test('a file is read into triggers and steps (lists, inline lists, quotes, CRLF)', () => {
  const a = actions.parseFile([
    '---', 'name: "Good night"', 'when: word "Good  Night"', 'also: [mood sleep, slash /night]', 'do:',
    '  - react Sleep', '  - clip purr', '  - say "Night. Don\'t stay up."', '  - ask "plan my morning"', 'cooldown: 10', '---', 'notes'
  ].join('\r\n'), 'good-night.md');
  assert.deepStrictEqual(a.errors, []);
  assert.strictEqual(a.name, 'Good night');
  assert.strictEqual(a.enabled, true, 'on unless it says enabled: false');
  assert.strictEqual(a.cooldown, 10);
  assert.deepStrictEqual(a.triggers.map((t) => [t.kind, t.value]), [['word', 'good  night'], ['mood', 'sleep'], ['slash', 'night']]);
  assert.deepStrictEqual(a.steps.map((s) => [s.type, s.arg, !!s.later]),
    [['react', 'sleep', false], ['clip', 'purr', false], ['say', "Night. Don't stay up.", false], ['ask', 'plan my morning', true]]);
});

test('mistakes are reported, not run', () => {
  const a = actions.parseFile('---\nwhen: weather rain\nalso: event lunch\ndo:\n  - dance now\n  - clip ../x\n---\n', 'bad.md');
  assert.strictEqual(a.triggers.length, 0);
  assert.strictEqual(a.steps.length, 0);
  assert.strictEqual(a.errors.length, 6);
  assert.match(actions.parseFile('no front matter', 'x.md').errors[0], /No ---/);
});

test('fire() runs matching, switched-on actions once per cool-down', () => {
  actions._reset();
  write('hi.md', '---\nname: Hi\nwhen: word "good morning"\nalso: slash /hi\ndo:\n  - say "Morning."\n  - ask "later step"\ncooldown: 5\n---\n');
  write('purr.md', '---\nwhen: mood purr\ndo:\n  - clip purr\nenabled: false\n---\n');
  const t0 = 1_000_000;
  const hit = actions.fire('word', 'Well, GOOD morning to you!', t0);
  assert.deepStrictEqual(hit, [{ id: 'hi', name: 'Hi', steps: [{ type: 'say', arg: 'Morning.' }] }], 'later steps are left out');
  assert.deepStrictEqual(actions.fire('slash', '/hi', t0 + 1000), [], 'cool-down');
  assert.strictEqual(actions.fire('slash', 'hi', t0 + 6000).length, 1);
  assert.deepStrictEqual(actions.fire('word', 'goodmorning', t0 + 20000), [], 'whole words only');
  assert.deepStrictEqual(actions.fire('mood', 'purr', t0), [], 'switched off');
  assert.deepStrictEqual(actions.fire('time', '08:00', t0), [], 'not a Stage 1 trigger');
});

test('slash actions show in the / menu, and Settings can switch a file on and off', () => {
  assert.ok(actions.slashCommands().some((c) => c.name === 'hi' && c.mode === 'action'));
  assert.ok(!actions.slashCommands().some((c) => c.name === 'night'), 'the example is off');
  const on = actions.setEnabled('good-night', true);
  assert.strictEqual(on.enabled, true);
  assert.match(fs.readFileSync(path.join(dir, 'good-night.md'), 'utf8'), /^enabled: true$/m);
  assert.ok(actions.slashCommands().some((c) => c.name === 'night'));
  // A file with no enabled: line gets one; the rest of the file is untouched.
  write('crlf.md', '---\r\nwhen: event done\r\ndo:\r\n  - react happy\r\n---\r\nkeep me\r\n');
  assert.strictEqual(actions.setEnabled('crlf', false).enabled, false);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'crlf.md'), 'utf8'), '---\r\nwhen: event done\r\ndo:\r\n  - react happy\r\nenabled: false\r\n---\r\nkeep me\r\n');
  assert.throws(() => actions.setEnabled('../secret', true), /Bad action name/);
});
