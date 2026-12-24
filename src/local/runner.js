// local/runner.js
// ------------------------------------------------------------
// 🧑‍💻 Coding coach: run Python and keep track of what you're learning.
//
//   "run my game.py"           "try this snippet"
//        │                          │
//        ▼                          ▼
//   pop-up: "Run this?" (shows the file or the code)  [Yes] [No]
//        ▼
//   python runs it ─► output + errors come back ─► the cat explains them
//
// Safety, honestly:
//   ✔ always asks first, and shows exactly what will run
//   ✔ only files inside your allowed PC folders (snippets run in a
//     scratch folder in the app's data)
//   ✔ time limit (default 30 s, max 120 s), then it's stopped
//   ✔ output is cut to a readable size
//   ✘ it is NOT a sandbox: the script runs as you, like double-clicking
//     it would. That's why it always asks.
//
// Progress: "Coding Progress.md" in the cat's memory folder (your Obsidian
// vault if you set one): a list of topics with ✅ learned / 🔄 practicing.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { app } = require('electron');
const { checkPath } = require('./pc');

let ctx = { settings: null, memoryDir: () => '' };
function configure(c) { ctx = { ...ctx, ...c }; }

const MAX_OUT = 8000;
const isWin = process.platform === 'win32';

// Find Python once: the "py" launcher (python.org installs), then "python".
// (Windows has a fake "python" that only opens the Microsoft Store: we skip it.)
let found = null;
function tryPython(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, [...args, '--version'], { timeout: 8000, windowsHide: true }, (err, out, errOut) => {
      const text = `${out}${errOut}`.trim();
      resolve(!err && /^Python \d/.test(text) ? { cmd, args, version: text } : null);
    });
  });
}
async function findPython() {
  const custom = ctx.settings.load().coach.python;
  if (found && found.custom === custom) return found;
  const tries = custom ? [[custom, []]] : isWin ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]];
  for (const [cmd, args] of tries) {
    const hit = await tryPython(cmd, args);
    if (hit) { found = { ...hit, custom }; return found; }
  }
  throw new Error(`Python isn't installed (or not found). ${isWin ? 'Install it from python.org (tick "Add python.exe to PATH")' : 'Install it in a terminal: sudo pacman -S python'}, ` +
    'or set the Python path in Settings → Services → Code.');
}

const cut = (t) => (t.length > MAX_OUT ? `${t.slice(0, MAX_OUT / 2)}\n…(${t.length - MAX_OUT} characters cut)…\n${t.slice(-MAX_OUT / 2)}` : t);

function runProcess(cmd, args, { cwd, stdin, timeoutS }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      // UTF-8 output, no .pyc clutter, prints show up right away
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1' }
    });
    let out = '';
    let err = '';
    let killed = false;
    child.stdout.on('data', (d) => { if (out.length < 200000) out += d; });
    child.stderr.on('data', (d) => { if (err.length < 200000) err += d; });
    const timer = setTimeout(() => {
      killed = true;
      if (isWin) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
      else child.kill('SIGKILL');
    }, timeoutS * 1000);
    child.on('error', (e) => { err += e.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: killed ? 'stopped (time limit)' : code,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        output: cut(out.trim()) || '(nothing printed)',
        errors: cut(err.trim()) || '(none)',
        hint: killed ? `It ran longer than ${timeoutS} s. Is it waiting for input() or stuck in a loop? You can pass "stdin" text, or raise timeout_s.`
          : code === 0 ? 'It worked.' : 'It crashed: explain the error message (last lines of "errors") step by step and suggest a fix.'
      });
    });
    if (stdin) child.stdin.write(String(stdin).endsWith('\n') ? String(stdin) : `${stdin}\n`);
    child.stdin.end();
  });
}

const timeoutOf = (t) => Math.min(120, Math.max(1, Number(t) || ctx.settings.load().coach.timeout || 30));

// Run a .py file inside your allowed folders.
async function precheckFile({ path: p }) {
  const file = checkPath(p);
  if (!/\.pyw?$/i.test(file)) throw new Error('I only run Python files (.py).');
  if (!fs.existsSync(file)) throw new Error(`"${p}" doesn't exist.`);
}
async function runFile({ path: p, args = '', stdin = '', timeout_s: t }) {
  const file = checkPath(p);
  const py = await findPython();
  const extra = String(args || '').match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"|"$/g, '')) || [];
  const r = await runProcess(py.cmd, [...py.args, file, ...extra], { cwd: path.dirname(file), stdin, timeoutS: timeoutOf(t) });
  return { file, python: py.version, ...r };
}

// Run a small piece of code (written to a scratch file in the app's data folder).
async function runSnippet({ code, stdin = '', timeout_s: t }) {
  const src = String(code || '');
  if (!src.trim()) throw new Error('No code to run.');
  if (src.length > 50000) throw new Error('That snippet is too long. Save it as a file and run the file.');
  const dir = path.join(app.getPath('userData'), 'scratch');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'snippet.py');
  fs.writeFileSync(file, src);
  const py = await findPython();
  const r = await runProcess(py.cmd, [...py.args, file], { cwd: dir, stdin, timeoutS: timeoutOf(t) });
  return { python: py.version, ...r };
}

// ---------- 📈 Learning progress (Coding Progress.md) ----------
const progressFile = () => path.join(ctx.memoryDir(), 'Coding Progress.md');
const STATUS = { learned: '✅', practicing: '🔄', todo: '⬜', stuck: '🆘' };

function readProgress() {
  try { return fs.readFileSync(progressFile(), 'utf8'); } catch { return ''; }
}

async function getProgress() {
  const text = readProgress();
  return text ? text.slice(-6000) : 'No coding progress saved yet. Start one with coach_log_progress after a lesson.';
}

// Add or update one topic line:  - ✅ **for loops** (2026-12-09): note
async function logProgress({ topic, status = 'practicing', note = '' }) {
  const t = String(topic || '').trim().replace(/\n/g, ' ');
  if (!t) throw new Error('Which topic?');
  const icon = STATUS[status] || STATUS.practicing;
  let text = readProgress() || '# Coding Progress\n\nTopics you\'ve worked on with Angry Blob Cat. ✅ learned · 🔄 practicing · ⬜ to do · 🆘 stuck\n\n';
  const line = `- ${icon} **${t}** (${new Date().toISOString().slice(0, 10)})${note ? `: ${String(note).replace(/\n/g, ' ')}` : ''}`;
  const re = new RegExp(`^- \\S+ \\*\\*${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*\\*.*$`, 'mi');
  text = re.test(text) ? text.replace(re, line) : `${text.endsWith('\n') ? text : `${text}\n`}${line}\n`;
  fs.mkdirSync(path.dirname(progressFile()), { recursive: true });
  fs.writeFileSync(progressFile(), text);
  return `Saved: ${line}`;
}

const pythonInfo = async () => { try { return (await findPython()).version; } catch (e) { return `❌ ${e.message}`; } };

module.exports = { configure, runFile, precheckFile, runSnippet, getProgress, logProgress, pythonInfo, findPython };
