// The right-click menu in the chat box (src/spellcheck.js).
const test = require('node:test');
const assert = require('node:assert');
const { menuFor } = require('../src/spellcheck');

const nothing = { replace() {}, learn() {} };
const labels = (rows) => rows.map((r) => r.label || r.role || '-');

test('a misspelled word: fixes first, then add to dictionary, then cut/copy/paste', () => {
  const did = [];
  const rows = menuFor(
    { isEditable: true, misspelledWord: 'wrold', dictionarySuggestions: ['world', 'wold', 'a', 'b', 'c', 'd'], editFlags: { canPaste: true } },
    { replace: (w) => did.push(`replace ${w}`), learn: (w) => did.push(`learn ${w}`) }
  );
  assert.deepStrictEqual(labels(rows), ['world', 'wold', 'a', 'b', 'c', '-', '➕ Add "wrold" to the dictionary', '-', 'cut', 'copy', 'paste', '-', 'selectAll']);
  rows[0].click();
  rows[6].click();
  assert.deepStrictEqual(did, ['replace world', 'learn wrold']);
  assert.strictEqual(rows.find((r) => r.role === 'paste').enabled, true);
  assert.strictEqual(rows.find((r) => r.role === 'cut').enabled, false);
});

test('a word with no fixes says so', () => {
  const rows = menuFor({ isEditable: true, misspelledWord: 'xqzv', dictionarySuggestions: [] }, nothing);
  assert.deepStrictEqual(rows[0], { label: 'No suggestions', enabled: false });
});

test('correct text gets only cut/copy/paste, and outside a text box there is no menu', () => {
  assert.deepStrictEqual(labels(menuFor({ isEditable: true, misspelledWord: '' }, nothing)), ['cut', 'copy', 'paste', '-', 'selectAll']);
  assert.deepStrictEqual(menuFor({ isEditable: false, misspelledWord: '' }, nothing), []);
});
