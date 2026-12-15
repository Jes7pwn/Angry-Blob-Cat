// test/fence.test.js
// 🐤 Canary test for the fence: it tries the ways OUT on purpose, and every one must be refused.
//
// Idea from a local-AI test (Qwen 4 on 36 game tickets): their agent was only allowed
// "git diff", but "git diff > somefile" wrote files anywhere. Their rule: test your
// sandbox with a canary before you trust it, and again whenever the agent surprises you.
//
//   way out tried                                   must be
//   ───────────────────────────────────────────    ────────
//   ../ climbing                                    refused
//   new file inside a shortcut folder that points out refused   (the "redirect" hole for files)
//   typing  dir > x.txt  /  a && b  into a terminal refused
//   host names with  &  |  ;  spaces               refused
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveInside } = require('../src/local/safepath');
const pc = require('../src/local/pc');
const { checkHost } = require('../src/local/system');
const control = require('../src/local/control');
const { isTerminal, checkTerminalText } = control._test;

// root/                 the allowed folder
// root/escape  ─────►   outside/   (a shortcut that points OUT)
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-canary-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-canary-out-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  try { fs.symlinkSync(outside, path.join(root, 'escape'), 'junction'); } catch { return null; }
  return { root, outside };
}

test('canary: a NEW file inside a shortcut that points out is refused (vault tools)', (t) => {
  const s = setup(t);
  if (!s) return t.skip('this system cannot make links');
  assert.throws(() => resolveInside(s.root, 'escape/new-note.md'), /outside the allowed folder/);
  assert.throws(() => resolveInside(s.root, 'escape/deeper/still/new.md'), /outside the allowed folder/);
  // A new file in a real sub-folder is still fine.
  fs.mkdirSync(path.join(s.root, 'Notes'));
  assert.strictEqual(resolveInside(s.root, 'Notes/new.md'), path.join(s.root, 'Notes', 'new.md'));
  assert.strictEqual(resolveInside(s.root, 'Brand/New/Folder/x.md'), path.join(s.root, 'Brand', 'New', 'Folder', 'x.md'));
});

test('canary: a NEW file inside a shortcut that points out is refused (PC and code tools)', (t) => {
  const s = setup(t);
  if (!s) return t.skip('this system cannot make links');
  pc.configure(() => [s.root]);
  assert.throws(() => pc.checkPath(path.join(s.root, 'escape', 'payload.py')), /outside your allowed folders/);
  assert.throws(() => pc.checkPath(path.join(s.root, '..', 'x.txt')), /outside your allowed folders/);
  assert.strictEqual(pc.checkPath(path.join(s.root, 'ok.txt')), path.join(s.root, 'ok.txt'));
  assert.strictEqual(fs.readdirSync(s.outside).length, 0, 'nothing was written outside');
});

test('canary: shell tricks typed into a terminal are refused', () => {
  const cmd = { app: 'cmd', title: 'Command Prompt' };
  const ps = { app: 'WindowsTerminal', title: 'Windows PowerShell' };
  for (const text of ['git diff > C:\\Windows\\x.txt', 'dir >> notes.txt', 'type a | more', 'cd .. && del *', 'echo hi; rm x',
    'a & b', 'echo `whoami`', 'echo $(whoami)', 'line1\nline2', 'sort < secrets.txt']) {
    assert.throws(() => checkTerminalText(cmd, text), /Refused/, text);
    assert.throws(() => checkTerminalText(ps, text), /Refused/, text);
  }
  // A plain command may go to the Yes/No pop-up, with a warning.
  assert.match(checkTerminalText(cmd, 'git status'), /TERMINAL/);
  // Other apps are not terminals: Notepad may get any text.
  assert.strictEqual(checkTerminalText({ app: 'notepad', title: 'notes.txt - Notepad' }, 'a > b | c && d'), '');
  assert.ok(isTerminal({ app: 'pwsh', title: 'x' }));
  assert.ok(isTerminal({ app: 'Code', title: 'Windows PowerShell' }));
  assert.ok(!isTerminal({ app: 'chrome', title: 'Google' }));
});

test('canary: host names cannot smuggle in commands', () => {
  for (const h of ['8.8.8.8 & calc', 'example.com|whoami', 'a.com;del', 'a.com > x', '-n 100 a.com', 'a b']) {
    assert.throws(() => checkHost(h), /isn't a valid host/, h);
  }
  assert.strictEqual(checkHost('https://example.com/path'), 'example.com');
});
