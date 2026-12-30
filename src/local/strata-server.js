// strata-server.js
// ------------------------------------------------------------
// ⚡ Strata: a second engine that can run the chat model (github.com/Niko1221/Strata).
//
//   you type ─► Neko ─┬─ chat ─────────► ⚡ Strata      :9941   (when your Main model is "strata:…")
//                     ├─ chat ─────────► 🦙 llama.cpp   :9931   (every other local model)
//                     └─ memory search ► 🧠 llama.cpp   :9932   (always: Strata can't do this job)
//
// Only ONE of the two holds a chat model on the graphics card at a time:
//
//   message for Strata    ─► llama.cpp's chat models are unloaded ─► Strata answers
//   message for llama.cpp ─► Strata's model is unloaded           ─► llama.cpp answers
//
// We never talk to Strata's engine directly. Its own "strata" program does the setup:
//
//   strata launch --plan  …   what would it download? changes nothing     (check)
//   strata launch --no-tui …  download, prepare, start, then return       (start)
//   strata launch --stop  …   stop OUR model only                         (stop)
//
// A start may take an hour (a big download), so it has no fixed time limit. It ends early when you
// press Cancel, or when Strata prints nothing at all for 15 minutes. Then we also ask it to stop.
//
// It keeps running in the background after "launch" returns, so we stop it when the app closes.
// It listens on 127.0.0.1 only, so there is no key to keep.
// Engine updates never happen by themselves (STRATA_NO_AUTO_UPDATE): you run "strata update".
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const modelLog = require('./model-log');
const turns = require('./card-turns');

const isWin = process.platform === 'win32';
const PRESET = 'Angry Blob Cat'; // the name Strata saves our choices under, so we only ever stop our own
const FAMILY = 'qwen4-35b-a3b';
const INSTALL = isWin
  ? 'irm -TimeoutSec 120 https://github.com/Niko1221/Strata/releases/latest/download/install.ps1 | iex'
  : 'curl -fsSL https://github.com/Niko1221/Strata/releases/latest/download/install.sh -o install.sh && sh install.sh';

// Models offered in Settings. The id is Strata's own "family/model".
const MODELS = [
  { id: `${FAMILY}/Balanced`, name: 'Qwen4-35B-A3B Balanced', gb: 22.6, note: 'made by Strata for 24 GB cards' },
  { id: `${FAMILY}/Compact`, name: 'Qwen4-35B-A3B Compact', gb: 11.5, note: 'made by Strata for 12 GB cards' }
];

let logFile = path.join(os.tmpdir(), 'strata.log');
function configure({ userData }) { if (userData) logFile = path.join(userData, 'strata.log'); }

const cfg = (s) => s.strata || {};
const port = (s) => Number(cfg(s).port) || 9941;
const url = (s) => `http://127.0.0.1:${port(s)}`;
const spec = (s) => `strata:${cfg(s).model}`;

// ---------- Where is the "strata" program? ----------
//   1. the path in Settings   2. where its installer puts it   3. PATH
// On Windows it is strata.cmd. Windows can't start a .cmd safely with our own text in it, so we
// start the Python that ships next to it, exactly like strata.cmd does.
function rootOf(cmd) {
  const root = path.dirname(path.dirname(cmd));
  try { return fs.readFileSync(path.join(root, 'current.txt'), 'utf8').trim() || root; } catch { return root; }
}
function find(s = {}) {
  const name = isWin ? 'strata.cmd' : 'strata';
  const spots = [cfg(s).exePath];
  if (isWin) spots.push(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Strata', 'terminal', 'current', 'bin', name));
  else spots.push(path.join(os.homedir(), '.local', 'bin', name));
  for (const d of String(process.env.PATH || '').split(path.delimiter)) if (d) spots.push(path.join(d, name));
  for (const cmd of spots) {
    try { if (!cmd || !fs.statSync(cmd).isFile()) continue; } catch { continue; }
    if (!/\.cmd$/i.test(cmd)) return { file: cmd, exe: cmd, pre: [] };
    const root = rootOf(cmd);
    const python = path.join(root, 'python', 'python.exe');
    const script = path.join(root, 'strata.py');
    if (fs.existsSync(python) && fs.existsSync(script)) return { file: cmd, exe: python, pre: [script] };
  }
  return null;
}

// ---------- Your own Qwen4 files ----------
// Strata can read Unsloth's Qwen4 .gguf files that llama.cpp already downloaded, so nothing is
// downloaded twice:   <download folder>\models--unsloth--Qwen4-35B-A3B-GGUF\snapshots\<id>\UD-Q4_K_XL\
const USABLE = /^Qwen4-35B-A3B-(UD-(?:Q4_K_XL|IQ4_XS|IQ3_XXS))-00001-of-\d+\.gguf$/i;
function localFiles(cache) {
  const out = [];
  const dirs = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  for (const repo of dirs(cache).filter((n) => /^models--unsloth--Qwen4-35B-A3B-GGUF$/i.test(n))) {
    const snaps = path.join(cache, repo, 'snapshots');
    for (const snap of dirs(snaps)) for (const sub of dirs(path.join(snaps, snap))) {
      const dir = path.join(snaps, snap, sub);
      const quant = dirs(dir).map((f) => USABLE.exec(f)?.[1]).find(Boolean);
      if (quant && !out.some((m) => m.id === `${FAMILY}/${quant}`)) {
        out.push({ id: `${FAMILY}/${quant}`, name: `Qwen4-35B-A3B ${quant}`, path: dir, gb: 0, note: 'you already have it' });
      }
    }
  }
  return out;
}

// ---------- The command ----------
// "30m" ─► 1800 seconds; "-1" (always) ─► 0 = never unload by itself
function idleSeconds(v) {
  const m = /^(\d+)\s*([smh]?)$/.exec(String(v || '').trim());
  return m ? Number(m[1]) * ({ s: 1, m: 60, h: 3600, '': 1 }[m[2]]) : 0;
}
function launchArgs(s, { plan = false } = {}) {
  const c = cfg(s);
  const [family, model] = String(c.model || '').split('/');
  if (!family || !model) throw new Error('Pick a Strata model first.');
  const a = ['launch', '--family', family, '--model', model, '--context', String(Number(c.contextSize) || 65536),
    '--port', String(port(s)), '--access', 'local', '--tune', 'skip', '--yes', '--no-tui'];
  if (c.modelPath) a.push('--model-path', c.modelPath);
  if (c.dataDir) a.push('--data-dir', c.dataDir);
  const idle = idleSeconds(s.speed?.keepAlive);
  if (idle) a.push('--set', `idle-unload=${idle}`);
  return a.concat(plan ? ['--plan', '--output', 'json'] : ['--save-preset', PRESET, '--restart']);
}
// Started with other choices than these? Then it has to start again.
const configKey = (s) => { try { return launchArgs(s).join('\n'); } catch { return ''; } };

function programEnv() {
  const env = { ...process.env, PYTHONUTF8: '1', PYTHONNOUSERSITE: '1', PYTHONUNBUFFERED: '1', STRATA_NO_AUTO_UPDATE: '1' };
  delete env.PYTHONHOME; delete env.PYTHONPATH; // only the Python that ships with Strata
  return env;
}
const MISSING = 'Strata is not installed yet. Install it first (step 1 in Settings → 🦙 Models → ⚡ Strata).';

// Run "strata …". onLine gets each printed line. → { code, out, err }
//   quiet    end it after this many ms without a printed line
//   onStart  gets a function that ends it early, with the reason
function run(s, args, { onLine = () => {}, timeout = 0, quiet = 0, onStart = () => {} } = {}) {
  const prog = find(s);
  if (!prog) return Promise.reject(new Error(MISSING));
  return new Promise((resolve, reject) => {
    const p = spawn(prog.exe, [...prog.pre, ...args], { env: programEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let ended = false;
    let hush = null;
    // Windows: also the helpers it started (its download, its setup).
    const end = (why) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer); clearTimeout(hush);
      if (isWin && p.pid) execFile('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else { p.kill(); setTimeout(() => { if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); }, 5000).unref(); }
      // Don't wait for its last words longer than this.
      const gone = () => { p.stdout.destroy(); p.stderr.destroy(); reject(Object.assign(new Error(why), { early: true })); };
      const late = setTimeout(gone, 8000);
      p.once('exit', () => { clearTimeout(late); gone(); });
    };
    const heard = () => { if (!quiet || ended) return; clearTimeout(hush); hush = setTimeout(end, quiet, 'It printed nothing for too long, so Neko stopped waiting. Try again, or press Open log.'); };
    onStart(end);
    heard();
    const text = { out: '', err: '' };
    const timer = timeout && setTimeout(end, timeout, 'Strata took too long to answer.');
    for (const [key, stream] of [['out', p.stdout], ['err', p.stderr]]) {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (d) => {
        heard();
        text[key] = (text[key] + d).slice(-200000);
        const lines = (rest + d).split(/\r?\n|\r/);
        rest = lines.pop();
        for (const l of lines) if (l.trim()) onLine(l.trim());
      });
    }
    p.on('error', (err) => { clearTimeout(timer); clearTimeout(hush); reject(new Error(`Strata could not start: ${err.message}`)); });
    // 'exit', not 'close': the server it leaves running can keep these pipes open.
    p.on('exit', (code) => { clearTimeout(timer); clearTimeout(hush); if (!ended) setTimeout(() => { p.stdout.destroy(); p.stderr.destroy(); resolve({ code, ...text }); }, 200); });
  });
}

// What would happen? Changes nothing. → { gb, text, warnings }
async function check(s) {
  const r = await run(s, launchArgs(s, { plan: true }), { timeout: 120000 });
  let j = null;
  for (const line of r.out.split('\n')) { try { j = JSON.parse(line); } catch { /* another line */ } }
  if (!j?.ok) throw new Error(j?.error?.message || lastError(r) || 'Strata did not answer.');
  return { gb: j.plan.download?.gb || 0, text: j.plan.download?.text || '',
    // It can't know its engine's own list before the engine is there, and says so about every --set.
    warnings: (j.plan.warnings || []).filter((w) => !/idle-unload/.test(w)) };
}
function lastError({ out, err }) {
  const lines = `${out}\n${err}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const line = lines.reverse().find((l) => /^strata: |^\[X\]/.test(l)) || lines[0] || '';
  return line.replace(/^strata: |^\[X\]\s*/, '');
}

// ---------- Is it running? ----------
// → { up, model, loaded, sees }     up = Strata answers (its model may be unloaded)
//   { up: false, slow: true }        something is there, but it's too busy to answer in time
let lastUp = null; // the last good answer
async function health(s, wait = 3000) {
  try {
    const res = await fetch(`${url(s)}/health`, { signal: AbortSignal.timeout(wait) });
    const j = await res.json();
    if (j.service !== 'strata') return { up: false };
    lastUp = { up: true, model: String(j.model || ''), loaded: j.loaded !== false, sees: !!j.images, context: Number(j.max_context) || 0 };
    return lastUp;
  } catch (err) { return { up: false, ...(err.name === 'TimeoutError' ? { slow: true } : {}) }; }
}

let starting = null;   // the start that is going on now
let startedKey = '';   // the choices it was started with ('' = not by this run of the app)
let used = false;      // we started it, or found it running: stop it when the app closes
let endStart = null;   // ends the start that is going on now, with the reason
const QUIET = 15 * 60000;
const CANCELED = 'Canceled.';

function start(s, { onLine = () => {}, quiet = QUIET } = {}) {
  if (!starting) starting = startNow(s, onLine, quiet).finally(() => { starting = null; endStart = null; });
  return starting;
}
// ✋ Cancel: end the start that is going on. Resolves when it's over. → was there one?
async function cancel() {
  const going = starting;
  if (!going) return false;
  endStart?.(CANCELED);
  await going.catch(() => {});
  return true;
}
async function startNow(s, onLine, quiet) {
  const name = cfg(s).model;
  used = true;
  startedKey = '';
  let canceled = false;
  modelLog.seen(`${name} (Strata)`, 'loading', { own: true });
  try {
    try { fs.writeFileSync(logFile, `${new Date().toLocaleString()}  starting ${name}\n`); } catch { /* no log this time */ }
    const r = await run(s, launchArgs(s), { quiet, onStart: (end) => { endStart = (why) => { canceled = true; end(why); }; }, onLine: (l) => {
      try { fs.appendFileSync(logFile, `${l}\n`); } catch { /* disk full: go on */ }
      onLine(l);
    } });
    if (canceled) throw Object.assign(new Error(CANCELED), { early: true }); // it finished just before you pressed
    if (r.code) throw new Error(lastError(r) || `it ended with code ${r.code}`);
    const h = await health(s, 30000);
    if (!h.up) throw new Error(lastError(r) || 'its server does not answer');
    startedKey = configKey(s);
    note(s, h);
    return h;
  } catch (err) {
    // Ended early? Then its program is gone, but the server it started may not be.
    if (err.early) await halt(s).catch(() => {});
    const h = await health(s);
    used = h.up || !!h.slow;
    modelLog.seen(`${name} (Strata)`, 'unloaded', { own: true, why: err.message === CANCELED ? 'you pressed Cancel' : 'Strata could not start it' });
    if (err.message === CANCELED) throw new Error('Starting Strata was canceled.');
    throw err.message === MISSING ? err : new Error(`Strata could not start: ${err.message}`);
  }
}
// Before a message: running with the right choices? If not, start it.
//   answers                        ─► use it
//   slow, and it's answering you   ─► use it (starting again would cut those answers off)
//   gone, stuck, or other choices  ─► start (again)
async function ensure(s) {
  if (starting) return starting;
  let h = await health(s);
  if (h.slow) h = await health(s, 30000);
  if (h.slow && lastUp && turns.running('strata') > 1) h = lastUp; // 1 = only the one asking now
  if (h.up && (!startedKey || startedKey === configKey(s))) { used = true; return h; }
  if (starting) return starting;
  modelLog.seen(`${cfg(s).model} (Strata)`, 'unloaded', { own: true, why: h.up ? 'your Strata choices changed, so it starts again' : GONE });
  return start(s);
}

// 📒 One line in the load log each time its model comes or goes (it also unloads by itself when idle).
const GONE = 'its server does not answer any more: it stopped or crashed';
function note(s, h, why = h.up ? 'it was not used for a while' : GONE) {
  modelLog.seen(`${cfg(s).model} (Strata)`, h.up && h.loaded ? 'loaded' : 'unloaded', { own: true, why });
}
// For the memory chip: [] or one model.
async function status(s) {
  if (!cfg(s).on || starting) return [];
  let h = await health(s);
  if (h.slow && lastUp) h = lastUp; // busy, not gone
  note(s, h);
  return h.up ? [{ name: `⚡ ${cfg(s).model.split('/').pop()}`, capabilities: ['completion'], status: h.loaded ? 'loaded' : 'unloaded' }] : [];
}

// Free the graphics card, keep the server: its model loads again with the next message.
// Throws when the model is still there, so nothing else is loaded next to it.
// (used: also after "Back to llama.cpp" when Strata didn't stop.)
async function unload(s) {
  if (!cfg(s).on && !used) return;
  let h = await health(s);
  if (!h.slow && (!h.up || !h.loaded)) return;
  let busy = false;
  try {
    const res = await fetch(`${url(s)}/v1/unload?wait=20`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(40000) });
    busy = !res.ok;
  } catch { /* the check below says how it is */ }
  h = await health(s, 10000);
  if (!h.slow && (!h.up || !h.loaded)) { note(s, h, h.up ? 'Neko asked' : GONE); return; }
  throw new Error(`Strata still has its model on the graphics card${busy ? ' because it is answering something' : ''}. Try again in a moment, or stop it in Settings → 🦙 Models → ⚡ Strata.`);
}

// "strata launch --stop". Throws when it says that didn't work.
async function halt(s) {
  const r = await run(s, ['launch', '--stop', '--preset', PRESET], { timeout: 200000 });
  if (r.code) throw new Error(r.out.split(/\r?\n/).find((l) => /could not stop/i.test(l))?.trim() || lastError(r) || `it ended with code ${r.code}`);
}
async function stop(s) {
  await cancel(); // a start that is still going would bring it back
  if (!find(s)) return;
  await halt(s); // on an error "used" stays true: llama.cpp and closing the app still know about it
  startedKey = '';
  note(s, { up: false }, 'Neko stopped Strata');
  used = false;
}
// The app is closing: start "strata launch --stop" on its own and don't wait for it.
function stopOnQuit(s) {
  const prog = used && find(s);
  if (!prog) return;
  try {
    spawn(prog.exe, [...prog.pre, 'launch', '--stop', '--preset', PRESET], { env: programEnv(), windowsHide: true, detached: true, stdio: 'ignore' })
      .on('error', () => {}).unref();
  } catch { /* closing anyway */ }
}

module.exports = { configure, find, localFiles, launchArgs, configKey, check, start, cancel, ensure, health, status, unload, stop, stopOnQuit, url, spec,
  isStarting: () => !!starting, inUse: () => used, log: () => logFile, MODELS, INSTALL, _test: { idleSeconds, lastError } };
