// test/obsidian-status.test.js
// "Is my vault connected?" must be answered LIVE (obsidian_status), and recalled
// notes must say where they came from and how old they are.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const obsidian = require('../src/local/obsidian');
const memory = require('../src/memory');
const tools = require('../src/tools');

const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-vault-'));
fs.mkdirSync(path.join(vault, '.obsidian'));
fs.mkdirSync(path.join(vault, 'Projects'));
fs.writeFileSync(path.join(vault, 'Projects', 'Ideas.md'), '# Ideas\n- a cat');
fs.writeFileSync(path.join(vault, 'Tasks.md'), '- [ ] feed cat');

test('obsidian_status reports a connected vault from the disk', async () => {
  obsidian.configure(() => ({ vault, tasksNote: 'Tasks.md' }));
  const s = await obsidian.status();
  assert.strictEqual(s.connected, true);
  assert.strictEqual(s.looksLikeVault, true);
  assert.strictEqual(s.notes, 2);
  assert.ok(s.newest.some((n) => n.path === 'Projects/Ideas.md'));
});

test('obsidian_status says what is wrong when there is no vault', async () => {
  obsidian.configure(() => ({ vault: '', tasksNote: 'Tasks.md' }));
  assert.strictEqual((await obsidian.status()).connected, false);
  obsidian.configure(() => ({ vault: path.join(vault, 'nope'), tasksNote: 'Tasks.md' }));
  const s = await obsidian.status();
  assert.strictEqual(s.connected, false);
  assert.match(s.problem, /does not exist/);
});

test('obsidian_status is a tool of the obsidian service', () => {
  const names = tools.definitions({ obsidian: true }).map((d) => d.function.name);
  assert.ok(names.includes('obsidian_status'));
});

test('recalled notes are labelled with their vault path and date', () => {
  memory.configure({ settings: { load: () => ({ obsidian: { vault }, memory: {} }) }, userData: vault });
  const label = memory.noteLabel(path.join(vault, 'Projects', 'Ideas.md'));
  assert.match(label, /^Projects\/Ideas, last changed \d{4}-\d{2}-\d{2}$/);
});
