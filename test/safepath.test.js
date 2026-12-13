// test/safepath.test.js
// The folder fence: the model may only reach inside folders you allowed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveInside, isInside } = require('../src/local/safepath');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-fence-'));
fs.mkdirSync(path.join(root, 'Notes'));
fs.writeFileSync(path.join(root, 'Notes', 'a.md'), 'hi');

test('a normal path inside the folder is allowed', () => {
  assert.strictEqual(resolveInside(root, 'Notes/a.md'), path.join(root, 'Notes', 'a.md'));
  assert.strictEqual(resolveInside(root, '/Notes/a.md'), path.join(root, 'Notes', 'a.md')); // a leading slash stays inside
});

test('climbing out with ../ is refused', () => {
  assert.throws(() => resolveInside(root, '../secret.txt'), /outside the allowed folder/);
  assert.throws(() => resolveInside(root, 'Notes/../../secret.txt'), /outside the allowed folder/);
});

test('a folder whose name only starts the same is not "inside"', () => {
  assert.strictEqual(isInside(root, `${root}-evil/x`), false);
});

test('a symlink pointing outside is refused', (t) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-outside-'));
  try {
    fs.symlinkSync(outside, path.join(root, 'sneaky'), 'dir');
  } catch {
    t.skip('this computer does not allow symlinks');
    return;
  }
  assert.throws(() => resolveInside(root, 'sneaky'), /outside the allowed folder/);
});
