// local/obsidian.js
// ------------------------------------------------------------
// Obsidian connection. An Obsidian "vault" is just a folder of
// Markdown (.md) files, so the assistant reads and writes those
// files directly. No plugin or sign-in needed.
//
//   Vault folder (you pick it in Settings -> Services)
//   ├── Daily/2026-12-07.md
//   ├── Projects/Angry Blob Cat.md
//   └── Tasks.md            <- new to-dos go here by default
//
// To-dos use Obsidian's checkbox format:
//   - [ ] Buy cat food 📅 2026-12-09     (open, with a due date)
//   - [x] Call the vet                   (done)
// The 📅 date works with the popular "Tasks" community plugin too.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { resolveInside } = require('./safepath');

const SKIP_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules']);
const MAX_FILES = 5000;
const MAX_NOTE = 8000;

let getConfig = () => ({ vault: '', tasksNote: 'Tasks.md' });
function configure(fn) { getConfig = fn; }

function vaultRoot() {
  const { vault } = getConfig();
  if (!vault || !fs.existsSync(vault)) {
    throw new Error('No Obsidian vault chosen. Open ⚙ Settings -> Services -> Obsidian -> "Choose vault folder".');
  }
  return vault;
}

// Paths are shown with forward slashes, relative to the vault, like Obsidian does.
const rel = (full) => path.relative(vaultRoot(), full).split(path.sep).join('/');

// A link that opens the note in the Obsidian app.
function obsidianLink(relPath) {
  const vaultName = path.basename(vaultRoot());
  return `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(relPath.replace(/\.md$/, ''))}`;
}

// Make sure a note name ends in .md
const withMd = (p) => (String(p).toLowerCase().endsWith('.md') ? String(p) : `${p}.md`);

// Walk the vault and collect every .md file (skipping Obsidian's own settings folder).
function allNotes() {
  const root = vaultRoot();
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= MAX_FILES) return;
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (entry.name.toLowerCase().endsWith('.md')) {
        out.push(full);
      }
    }
  };
  walk(root);
  return out;
}

// ---------- Tools ----------

// Live check: is the vault there and readable right now? (Never from old notes.)
//   { connected, vault, looksLikeVault, notes, newest: [3 latest notes], tasksNote }
async function status() {
  const { vault, tasksNote } = getConfig();
  if (!vault) return { connected: false, problem: 'No vault chosen. Settings -> Services -> Obsidian -> "Choose vault folder".' };
  if (!fs.existsSync(vault)) return { connected: false, vault, problem: 'That folder does not exist (drive unplugged or folder moved?).' };
  const notes = allNotes();
  const newest = notes
    .map((f) => ({ path: rel(f), changed: fs.statSync(f).mtime.toISOString().slice(0, 16).replace('T', ' ') }))
    .sort((a, b) => b.changed.localeCompare(a.changed))
    .slice(0, 3);
  return {
    connected: true,
    vault,
    looksLikeVault: fs.existsSync(path.join(vault, '.obsidian')),
    notes: notes.length,
    newest,
    tasksNote: tasksNote || 'Tasks.md'
  };
}

// Search note names and contents.
async function search({ query, max = 10 }) {
  const q = String(query || '').toLowerCase();
  if (!q) throw new Error('Give me something to search for.');
  const results = [];
  for (const file of allNotes()) {
    const name = path.basename(file, '.md');
    const text = fs.readFileSync(file, 'utf8');
    const at = text.toLowerCase().indexOf(q);
    if (name.toLowerCase().includes(q) || at >= 0) {
      const start = Math.max(0, at - 60);
      results.push({
        path: rel(file),
        snippet: at >= 0 ? text.slice(start, at + q.length + 100).replace(/\s+/g, ' ') : text.slice(0, 120).replace(/\s+/g, ' '),
        modified: fs.statSync(file).mtime.toISOString().slice(0, 16)
      });
    }
  }
  if (!results.length) return `No notes mention "${query}".`;
  results.sort((a, b) => b.modified.localeCompare(a.modified));
  return results.slice(0, Math.min(max, 25));
}

// List the most recently changed notes (optionally inside one folder).
async function listNotes({ folder = '', max = 20 }) {
  const base = resolveInside(vaultRoot(), folder);
  const notes = allNotes()
    .filter((f) => f.startsWith(base))
    .map((f) => ({ path: rel(f), modified: fs.statSync(f).mtime.toISOString().slice(0, 16) }))
    .sort((a, b) => b.modified.localeCompare(a.modified));
  if (!notes.length) return 'No notes found there.';
  return notes.slice(0, Math.min(max, 50));
}

async function read({ path: notePath }) {
  const full = resolveInside(vaultRoot(), withMd(notePath), { mustExist: true });
  let text = fs.readFileSync(full, 'utf8');
  if (text.length > MAX_NOTE) text = text.slice(0, MAX_NOTE) + '\n…(cut off)';
  return { path: rel(full), open: obsidianLink(rel(full)), text };
}

async function createNote({ path: notePath, content = '' }) {
  const full = resolveInside(vaultRoot(), withMd(notePath));
  if (fs.existsSync(full)) throw new Error(`"${rel(full)}" already exists. Use obsidian_append to add to it.`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return `Created "${rel(full)}". Open it: ${obsidianLink(rel(full))}`;
}

async function append({ path: notePath, text }) {
  const full = resolveInside(vaultRoot(), withMd(notePath), { mustExist: true });
  const before = fs.readFileSync(full, 'utf8');
  const sep = before === '' || before.endsWith('\n') ? '' : '\n';
  fs.appendFileSync(full, `${sep}${text}\n`);
  return `Added to "${rel(full)}".`;
}

// Find every checkbox to-do in the vault.
const TASK_RE = /^(\s*[-*] \[)([ xX])(\] )(.*)$/;

async function listTasks({ includeDone = false }) {
  const tasks = [];
  for (const file of allNotes()) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = line.match(TASK_RE); // (lines were split on \r?\n, so no \r here)
      if (!m) return;
      const done = m[2].toLowerCase() === 'x';
      if (done && !includeDone) return;
      const due = m[4].match(/📅\s*(\d{4}-\d{2}-\d{2})/)?.[1] || '';
      tasks.push({ text: m[4].replace(/📅\s*\d{4}-\d{2}-\d{2}/, '').trim(), due, done, path: rel(file), line: i + 1 });
    });
  }
  if (!tasks.length) return 'No open to-dos in your vault. 🎉';
  tasks.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  return tasks.slice(0, 100);
}

async function addTask({ text, due, note }) {
  const target = withMd(note || getConfig().tasksNote || 'Tasks.md');
  const full = resolveInside(vaultRoot(), target);
  if (!fs.existsSync(full)) {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, '# Tasks\n\n');
  }
  const line = `- [ ] ${text}${due ? ` 📅 ${String(due).slice(0, 10)}` : ''}`;
  await append({ path: rel(full), text: line });
  return `Added to-do to "${rel(full)}": ${line}`;
}

async function completeTask({ path: notePath, line }) {
  const full = resolveInside(vaultRoot(), withMd(notePath), { mustExist: true });
  const lines = fs.readFileSync(full, 'utf8').split('\n');
  const i = Number(line) - 1;
  const m = (lines[i] ?? '').replace(/\r$/, '').match(TASK_RE); // \r = Windows line ending
  if (!m || m[2] !== ' ') throw new Error(`Line ${line} of "${rel(full)}" isn't an open to-do. Run obsidian_tasks again to get fresh line numbers.`);
  lines[i] = lines[i].replace('[ ]', '[x]');
  fs.writeFileSync(full, lines.join('\n'));
  return `Checked off: ${m[4].trim()} ✅`;
}

module.exports = { configure, status, search, listNotes, read, createNote, append, listTasks, addTask, completeTask };
