// test/settings-safety.test.js
// ⚙️ Settings can't be lost: a broken file falls back to the backup, and saving one value keeps the rest.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../src/settings');

// The pretend Electron keeps settings in the temp folder: give this file its own.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-settings-'));
for (const v of ['TMPDIR', 'TEMP', 'TMP']) process.env[v] = dir;
const file = path.join(dir, 'settings.json');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a damaged settings.json comes back from the backup, also after the next save', () => {
  settings.save({ hotkey: 'Control+Alt+A', pcFolders: ['D:\\Stuff'] });
  settings.save({ codeEditor: 'zed' });
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(0, 50)); // cut off mid-write
  assert.strictEqual(settings.load().hotkey, 'Control+Alt+A');
  settings.save({ roam: false });
  const now = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([now.hotkey, now.pcFolders, now.roam], ['Control+Alt+A', ['D:\\Stuff'], false]);
});

test('saving part of a group keeps its other values; colors are replaced whole', () => {
  settings.save({ routing: { quickModel: 'a', fallbackModel: 'b', quickMaxChars: 99 }, theme: { bg: '#000', old: 1 } });
  settings.save({ routing: { quickModel: 'c' }, theme: { bg: '#fff' } });
  const s = settings.load();
  assert.deepStrictEqual(s.routing, { quickModel: 'c', fallbackModel: 'b', helperModel: '', quickMaxChars: 99 });
  assert.deepStrictEqual(s.theme, { bg: '#fff' });
});
