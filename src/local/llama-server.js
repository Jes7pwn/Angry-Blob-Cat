// llama-server.js
// ------------------------------------------------------------
// 🦙 Starts and stops llama.cpp's llama-server for you.
// llama.cpp has no tray app that is always running, so the cat starts
// the server when it opens and stops it when it quits.
//
//   app starts ─► someone already answers at the address? ─ yes ─► use it (not ours)
//                         │ no
//                         ▼
//               find llama-server.exe ─► write llama-presets.ini ─► start it (router mode)
//                                                                    └─ log: llama-server.log
//
// Router mode = started with no model. It lists every .gguf in your models folder
// plus every model it downloaded (its cache folder), and loads one when a message asks for it.
//
// llama-presets.ini (made fresh each start, in the app's settings folder):
//   [*]                      settings for every model
//   n-gpu-layers = 0         only when "Run the chat model on" is RAM
//   c = 16384                context size (how much chat it can read at once)
//   sleep-idle-seconds = …   "Keep the model loaded" (frees memory when idle)
//   [embeddinggemma]         🧠 the memory-search model:
//   hf-repo = unsloth/…      llama.cpp downloads it by itself the first time (~300 MB)
//   embeddings = true        runs in memory-search mode
//   [embeddinggemma-300M…]   any .gguf in your folder with "embed" in its name gets the same
//
// Cache folder (Settings → 🦙 Models → "Download folder") = where downloads go.
// It is passed to llama-server as LLAMA_CACHE. An HF_HOME-style folder (with a "hub"
// folder inside, like D:\hf-cache) works too.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const llamacpp = require('../llamacpp');
const catalog = require('./model-catalog');

const isWin = process.platform === 'win32';
const DEFAULT_URL = 'http://127.0.0.1:9931'; // llama-server's own default port
const EXE = isWin ? 'llama-server.exe' : 'llama-server';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;        // the server we started (null = none, or someone else's)
let startedKey = '';     // the settings it was started with
let userDataDir = os.tmpdir();
let lastError = '';

function configure({ userData }) { if (userData) userDataDir = userData; }

// ---------- Where is llama-server? ----------
//   1. the path in Settings   2. PATH (winget adds a link there)   3. common install folders
function findExe(cfg = {}) {
  if (cfg.exePath && fs.existsSync(cfg.exePath)) return cfg.exePath;
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  if (isWin) {
    dirs.push(path.join(local, 'Microsoft', 'WinGet', 'Links'),
      path.join(local, 'Programs', 'llama.cpp'), path.join(local, 'llama.cpp'), 'C:\\llama.cpp', 'C:\\Program Files\\llama.cpp');
  }
  for (const d of dirs) {
    const p = path.join(d, EXE);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

// ---------- Which models are in the folder? ----------
//   Qwen3-8B-Q4_K_M.gguf               ─► "Qwen3-8B-Q4_K_M"
//   gemma-3-4b-it/ (gguf + mmproj-…)   ─► "gemma-3-4b-it"   (folder = one model)
//   mmproj-….gguf on its own           ─► skipped (it's the "eyes", not a model)
function scanModels(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && /\.gguf$/i.test(e.name) && !/^mmproj/i.test(e.name)) {
      if (/-0000[2-9]-of-|-000[1-9]\d-of-/i.test(e.name)) continue; // later parts of a split model
      out.push(e.name.replace(/\.gguf$/i, ''));
    } else if (e.isDirectory()) {
      try { if (fs.readdirSync(path.join(dir, e.name)).some((f) => /\.gguf$/i.test(f))) out.push(e.name); } catch {}
    }
  }
  return out;
}

// "30m" ─► 1800 seconds. "-1" (always) ─► no sleeping.
function keepAliveSeconds(v) {
  const m = /^(\d+)\s*([smh]?)$/.exec(String(v || '').trim());
  if (!m) return -1;
  return Number(m[1]) * ({ s: 1, m: 60, h: 3600, '': 1 }[m[2]]);
}

// Memory-search settings: one whole note chunk must fit in one batch.
const EMBED_LINES = ['embeddings = true', 'c = 0', 'b = 2048', 'ub = 2048'];

function presetText(s) {
  const cfg = s.llamacpp || {};
  const lines = ['; Made by Angry Blob Cat each time it starts llama-server. Edits here are overwritten.', 'version = 1', '', '[*]'];
  if (s.speed?.device === 'ram') lines.push('n-gpu-layers = 0');
  if (cfg.contextSize) lines.push(`c = ${Number(cfg.contextSize)}`);
  const idle = keepAliveSeconds(s.speed?.keepAlive);
  if (idle > 0) lines.push(`sleep-idle-seconds = ${idle}`);
  // Don't list the memory-search download twice (once as itself, once as [embeddinggemma]).
  lines.push('dedup-cache-models = true');
  // 🧠 The memory-search model, downloaded by llama.cpp the first time it's used.
  const repo = catalog.isRepoId(cfg.embedRepo) ? cfg.embedRepo : catalog.DEFAULT_EMBED;
  lines.push('', `[${catalog.EMBED_ALIAS}]`, `hf-repo = ${repo}`, ...EMBED_LINES);
  for (const name of scanModels(cfg.modelsDir).filter((n) => /embed/i.test(n))) {
    lines.push('', `[${name}]`, ...EMBED_LINES);
  }
  return lines.join('\n') + '\n';
}

// Where llama-server keeps downloads. A folder with "hub" inside is an HF_HOME (like
// D:\hf-cache): llama.cpp wants the hub folder itself. '' = llama.cpp's own default.
function cacheEnv(cfg = {}) {
  const dir = String(cfg.cacheDir || '').trim();
  if (!dir) return {};
  const hub = path.join(dir, 'hub');
  return { LLAMA_CACHE: fs.existsSync(hub) ? hub : dir };
}

function args(s, presetFile) {
  const cfg = s.llamacpp || {};
  const u = new URL(cfg.url || DEFAULT_URL);
  const a = ['--host', u.hostname, '--port', u.port || '9931', '--models-preset', presetFile, '--models-max', String(cfg.modelsMax || 2)];
  if (cfg.modelsDir) a.push('--models-dir', cfg.modelsDir);
  // Extra flags you typed yourself, e.g. "--flash-attn on -fit on". Quotes keep spaces together.
  const extra = String(cfg.extraArgs || '').match(/"[^"]*"|\S+/g) || [];
  return a.concat(extra.map((x) => x.replace(/^"|"$/g, '')));
}

// Settings that need a restart when they change.
const configKey = (s) => JSON.stringify([s.llamacpp, s.speed?.device === 'ram', s.speed?.keepAlive]);

const isOurs = () => !!child && child.exitCode === null;
function status() {
  return { running: isOurs(), pid: child?.pid || null, error: lastError, log: path.join(userDataDir, 'llama-server.log') };
}

// Start the server if we should. Returns { ok, ours, message }.
async function start(s) {
  const cfg = s.llamacpp || {};
  if (cfg.manage === false) return { ok: false, ours: false, message: 'Not managed by the app.' };
  const url = cfg.url || DEFAULT_URL;
  if (isOurs()) return { ok: true, ours: true, message: 'Already running.' };
  if (await llamacpp.health(url).catch(() => false)) return { ok: true, ours: false, message: 'Another llama-server already answers there.' };

  const exe = findExe(cfg);
  if (!exe) {
    lastError = 'llama-server was not found. Install llama.cpp (in a terminal: winget install llama.cpp) or pick llama-server.exe in Settings → Services → Local AI.';
    return { ok: false, ours: false, message: lastError };
  }
  const presetFile = path.join(userDataDir, 'llama-presets.ini');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(presetFile, presetText(s));
  const logFile = path.join(userDataDir, 'llama-server.log');
  const log = fs.openSync(logFile, 'w');
  lastError = '';
  try {
    child = spawn(exe, args(s, presetFile), { cwd: path.dirname(exe), env: { ...process.env, ...cacheEnv(cfg) }, stdio: ['ignore', log, log], windowsHide: true });
  } catch (err) {
    lastError = `llama-server could not start: ${err.message}`;
    return { ok: false, ours: false, message: lastError };
  } finally { fs.closeSync(log); }
  startedKey = configKey(s);
  child.on('error', (err) => { lastError = `llama-server could not start: ${err.message}`; });
  child.on('exit', (code) => { if (code) lastError = `llama-server stopped (code ${code}). See ${logFile}`; });

  for (let i = 0; i < 60 && isOurs(); i++) {
    await sleep(500);
    if (await llamacpp.health(url).catch(() => false)) return { ok: true, ours: true, message: 'Started.' };
  }
  return { ok: false, ours: isOurs(), message: lastError || `llama-server did not answer yet. See ${logFile}` };
}

// Stop the server we started (and the model processes it started under it).
async function stop() {
  const c = child;
  child = null;
  if (!c || c.exitCode !== null) return;
  if (isWin) await new Promise((r) => execFile('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }, () => r()));
  else c.kill();
  for (let i = 0; i < 20 && c.exitCode === null; i++) await sleep(250);
}

async function restart(s) { await stop(); return start(s); }

// After Settings are saved: restart only if something it was started with changed.
async function applySettings(s) {
  if (s.llamacpp?.manage === false) { await stop(); return; }
  if (isOurs() && configKey(s) === startedKey) return;
  await restart(s);
}

module.exports = { configure, findExe, scanModels, presetText, cacheEnv, args, keepAliveSeconds, start, stop, restart, applySettings, status };
