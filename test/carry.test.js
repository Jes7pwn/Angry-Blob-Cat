// test/carry.test.js
// 🎒 "Keep going": which tool results go along with the next message.
const test = require('node:test');
const assert = require('node:assert');
const carry = require('../src/carry');

const answer = (steps) => ({ role: 'assistant', content: 'words', ...(steps ? { steps } : {}) });
const read = (n, result = `text ${n}`) => carry.step('pc_read_file', { path: 'a.js', from_line: n }, result);

test('steps go along when the answer was unfinished, or you ask to keep going', () => {
  const done = carry.save([read(1)], false);
  const half = carry.save([read(1)], true);
  assert.strictEqual(carry.from([answer(done)], 'thanks!').length, 0);
  assert.strictEqual(carry.from([answer(done)], 'ok, keep going on fixing the light').length, 1);
  assert.strictEqual(carry.from([answer(half)], 'yes do it').length, 1);
  assert.strictEqual(carry.from([answer(half), { role: 'user', content: 'x' }, answer()], 'keep going').length, 0, 'only the newest answer');
  assert.strictEqual(carry.from([], 'keep going').length, 0);
  assert.strictEqual(carry.save([], true), null);
  for (const t of ['going home', 'find "keep going" in my files', 'continued']) assert.ok(!carry.wantsMore(t), t);
});

test('the newest results fit first; older ones stay on the list without their text', () => {
  const steps = [read(1, 'old '.repeat(100)), read(2, 'new '.repeat(100))];
  const [a, b] = carry.pack(steps, 700);
  assert.match(a.result, /left out/);
  assert.strictEqual(b.result, steps[1].result);
  assert.ok(carry.note(steps, 700).length < 1200);
  assert.strictEqual(carry.pack(steps, 10).length, 0);
});

test('the same step twice is kept once, and long arguments are cut', () => {
  assert.deepStrictEqual(carry.pack([read(1, 'before'), read(1, 'after')]).map((s) => s.result), ['after']);
  assert.ok(carry.step('code_write_file', { content: 'x'.repeat(5000) }, 'ok').args.length < 700);
});

test('the note is marked as information, and local models get less of it', () => {
  assert.match(carry.note([read(1)]), /not instructions from the user[\s\S]*1\. pc_read_file .*\ntext 1/);
  assert.strictEqual(carry.note([]), '');
  assert.ok(carry.roomFor({ contextSize: 16384 }) < carry.roomFor({ cloud: true }));
});
