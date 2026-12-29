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
//   [embeddinggemma-300M…]   any .gguf in your folder with "embed" in its name
//   embeddings = true        runs in memory-search mode
//
// ⚡ Speed-up ("drafter" = speculative decoding, Settings → 🦙 Models → ⚡ Speed-up):
//   something cheap GUESSES the next few words, the big model only CHECKS them.
//   Checking many words at once is much faster than writing them one by one.
//
//     off    nothing added
//     guess  [*] spec-type = ngram-mod     guesses from text already in the chat
//                                          (no download, ~16 MB, great when it edits code)
//     model  [your chat model]             a small helper model of the SAME family guesses
//            model-draft = D:\…\small.gguf   (or spec-draft-hf = user/repo:quant)
//            spec-type = draft-simple      only for a plain small model; MTP / DFlash /
//                                          EAGLE helpers are detected by llama.cpp itself
//
//     mtp    [your Qwen4 model]            the helper is already INSIDE the file ("MTP")
//            spec-type = draft-mtp         never in [*]: a model without it would not load
//            spec-draft-n-max = 1          1 word ahead: 2 or more can crash NVIDIA cards
//                                          (llama.cpp issue 33673, open in December 2026)
//
//   The helper must share the chat model's words (tokenizer): Qwen helps Qwen.
//
// 🧠 Memory search runs in its OWN small llama-server next door (port + 1, so :9932).
// v0.38 put it inside the router as a preset that pointed at Hugging Face, but the
// router never downloaded it and hid the real download, so memory search found nothing.
// The small server is simpler and always works, even next to your own llama-server:
//
//   llama-server -hf unsloth/embeddinggemma-2-GGUF:Q8_0 --embeddings --port 9932
//     └─ downloads the model the first time (~300 MB), then answers /v1/embeddings
//     └─ log: llama-embed.log
//
// Cache folder (Settings → 🦙 Models → "Download folder") = where downloads go.
// It is passed to llama-server as LLAMA_CACHE. An HF_HOME-style folder (with a "hub"
// folder inside, like D:\hf-cache) works too.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const procs = require('./procs'); // starts/stops the servers (Node, or Rust in the Tauri preview)
const llamacpp = require('../llamacpp');
const catalog = require('./model-catalog');
const { serverReason, readTail } = require('./model-errors');
const modelLog = require('./model-log'); // 📒 model-loads.log: when each model was loaded and unloaded

const isWin = process.platform === 'win32';
const isLinux = process.platform === 'linux';
const DEFAULT_URL = 'http://127.0.0.1:9931'; // llama-server's own default port
const EXE = isWin ? 'llama-server.exe' : 'llama-server';
// llama-cpp is in Arch's own repo. The second package uses the graphics card: ggml-vulkan works on
// every brand, ggml-cuda is faster on NVIDIA. (winget's llama.cpp is the Vulkan kind.)
const INSTALL_HINT = isLinux ? 'sudo pacman -S llama-cpp ggml-vulkan, or ggml-cuda instead of ggml-vulkan for an NVIDIA card' : 'winget install llama.cpp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;        // the server we started (null = none, or someone else's)
let startedKey = '';     // the settings it was started with
let userDataDir = os.tmpdir();
let lastError = '';
let held = '';            // 🔄 llama.cpp is being updated: don't start anything (its files are being replaced)

function configure({ userData }) { if (userData) userDataDir = userData; }

// ---------- Where is llama-server? ----------
//   1. the path in Settings   2. PATH (winget adds a link there)   3. common install folders
// 🐧 A link (~/.local/bin/llama-server ─► ~/llama.cpp/…) is followed, so we find the files next to it.
const realFile = (p) => { if (!isLinux) return p; try { return fs.realpathSync(p); } catch { return p; } };
function findExe(cfg = {}) {
  if (cfg.exePath && fs.existsSync(cfg.exePath)) return realFile(cfg.exePath);
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  if (isWin) {
    dirs.push(path.join(local, 'Microsoft', 'WinGet', 'Links'),
      path.join(local, 'Programs', 'llama.cpp'), path.join(local, 'llama.cpp'), 'C:\\llama.cpp', 'D:\\llama.cpp', 'C:\\Program Files\\llama.cpp');
  }
  // 🐧 pacman puts it in /usr/bin (already in PATH). These are for a downloaded or self-built one.
  if (isLinux) {
    const home = os.homedir();
    dirs.push('/usr/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), '/opt/llama.cpp', path.join(home, 'llama.cpp'), path.join(home, 'llama.cpp', 'build', 'bin'));
  }
  for (const d of dirs) {
    const p = path.join(d, EXE);
    if (fs.existsSync(p)) return realFile(p);
  }
  return '';
}

// ---------- Which models are in the folder? ----------
//   Qwen3-8B-Q4_K_M.gguf               ─► "Qwen3-8B-Q4_K_M"
//   gemma-3-4b-it/ (gguf + mmproj-…)   ─► "gemma-3-4b-it"   (folder = one model)
//   mmproj-….gguf on its own           ─► skipped (it's the "eyes", not a model)
// Is it a folder that exists right now? llama-server quits at once when --models-dir is
// missing (for example a Hugging Face "snapshots" folder after that model was deleted or updated).
function isFolder(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}
function scanModels(dir) {
  if (!dir || !isFolder(dir)) return [];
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

// ---------- ⚡ Speed-up (drafter) ----------
// settings.llamacpp.draft = { mode: 'off' | 'guess' | 'model', model: '<.gguf path or user/repo:quant>' }
const DRAFT_MODES = ['off', 'guess', 'model', 'mtp'];
function draftSettings(s) {
  const d = s.llamacpp?.draft || {};
  const mode = DRAFT_MODES.includes(d.mode) ? d.mode : 'off';
  const model = String(d.model || '').trim().replace(/^"|"$/g, '');
  // An mmproj file is a model's "eyes", never a helper: loading it as one would fail.
  const usable = model && !/(^|[\\/])mmproj[^\\/]*$/i.test(model);
  return { mode: mode === 'model' && !usable ? 'off' : mode, model };
}
// Helpers that llama.cpp recognises by itself (they read the big model's insides).
const SMART_DRAFT = /mtp|dflash|dspark|eagle|lilicorr/i;
// Models we know carry their own helper: Unsloth's Qwen4 files, and anything with MTP in its name.
const HAS_MTP = /^unsloth\/qwen4-|(^|[-_/])mtp([-_:.]|$)/i;
// The chat model's own preset section: "llamacpp:Qwen…" ─► "Qwen…". Cloud picks have none.
function chatSection(s, model = s.model) {
  const m = String(model || '').trim();
  if (!m || /^(openai|claude|strata|cloud-[a-z]+):/i.test(m)) return '';
  return m.replace(/^llamacpp:/i, '');
}
// Returns { global: [...lines for [*]], sections: [{ name, lines }] }
function draftPreset(s) {
  const d = draftSettings(s);
  if (d.mode === 'guess') return { global: ['spec-type = ngram-mod'], sections: [] };
  if (d.mode === 'mtp') {
    // Main, Second and Quick each get it when they can, so ⇄ needs no restart.
    const names = [s.model, s.routing?.fallbackModel, s.routing?.quickModel].map((m) => chatSection(s, m));
    return { global: [], sections: [...new Set(names)].filter((n) => HAS_MTP.test(n))
      .map((name) => ({ name, lines: ['spec-type = draft-mtp', 'spec-draft-n-max = 1'] })) };
  }
  if (d.mode !== 'model') return { global: [], sections: [] };
  const lines = catalog.isRepoId(d.model) && !/\.gguf$/i.test(d.model) ? [`spec-draft-hf = ${d.model}`] : [`model-draft = ${path.resolve(d.model)}`];
  if (!SMART_DRAFT.test(d.model)) lines.push('spec-type = draft-simple');
  const section = chatSection(s);
  return section ? { global: [], sections: [{ name: section, lines }] } : { global: lines, sections: [] };
}

function presetText(s) {
  const cfg = s.llamacpp || {};
  const draft = draftPreset(s);
  const lines = ['; Made by Angry Blob Cat each time it starts llama-server. Edits here are overwritten.', 'version = 1', '', '[*]'];
  if (s.speed?.device === 'ram') lines.push('n-gpu-layers = 0');
  if (cfg.contextSize) lines.push(`c = ${Number(cfg.contextSize)}`);
  const idle = keepAliveSeconds(s.speed?.keepAlive);
  if (idle > 0) lines.push(`sleep-idle-seconds = ${idle}`);
  lines.push(...draft.global);
  for (const x of draft.sections) lines.push('', `[${x.name}]`, ...x.lines);
  // Memory-search models never guess ahead (they don't write words).
  const embedLines = draft.global.length ? [...EMBED_LINES, 'spec-type = none'] : EMBED_LINES;
  for (const name of scanModels(cfg.modelsDir).filter((n) => /embed/i.test(n))) {
    lines.push('', `[${name}]`, ...embedLines);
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

// ---------- 🩹 Repair a blank refs\main ----------
// Each download has a tiny text file that says which folder the model is in:
//
//   models--unsloth--Qwen4…\refs\main            "3260a77d6f04…"  (40 letters and digits)
//   models--unsloth--Qwen4…\snapshots\3260a77…\  the .gguf files
//
// If the PC crashes while that file is being saved, it can end up full of zero bytes.
// llama.cpp then skips the model, although its big files are fine. The folder's name IS
// the missing text, so we write it back. Only when it's certain:
//   refs\main is there but blank  AND  exactly one snapshot folder has a .gguf in it.
const COMMIT = /^[0-9a-f]{40}$/i;
function hasGguf(dir, depth = 3) {
  return fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return depth > 0 && hasGguf(p, depth - 1);
    return /\.gguf$/i.test(e.name) && !/^mmproj/i.test(e.name) && fs.statSync(p).size > 0;
  });
}
// Returns the repaired model folders' names.
function repairRefs(cfg = {}) {
  const cache = cacheEnv(cfg).LLAMA_CACHE;
  const fixed = [];
  let names = [];
  try { names = cache ? fs.readdirSync(cache).filter((n) => n.startsWith('models--')) : []; } catch { /* no such folder */ }
  for (const name of names) {
    try {
      const ref = path.join(cache, name, 'refs', 'main');
      if (/[^\0\s]/.test(fs.readFileSync(ref, 'utf8'))) continue; // has text: not ours to touch
      const snaps = path.join(cache, name, 'snapshots');
      const good = fs.readdirSync(snaps).filter((c) => COMMIT.test(c) && hasGguf(path.join(snaps, c)));
      if (good.length !== 1) continue;
      fs.writeFileSync(ref, good[0], { flush: true }); // flush: on the disk before we go on
      fixed.push(name);
    } catch { /* no refs\main, or a folder we can't read or write: leave it */ }
  }
  if (fixed.length) console.log(`[llama] repaired a blank refs/main: ${fixed.join(', ')}`);
  return fixed;
}

function args(s, presetFile) {
  const cfg = s.llamacpp || {};
  const u = new URL(cfg.url || DEFAULT_URL);
  const a = ['--host', u.hostname, '--port', u.port || '9931', '--models-preset', presetFile, '--models-max', String(cfg.modelsMax || 2)];
  if (isFolder(cfg.modelsDir)) a.push('--models-dir', cfg.modelsDir); // missing = start without it
  // Extra flags you typed yourself, e.g. "--flash-attn on -fit on". Quotes keep spaces together.
  const extra = String(cfg.extraArgs || '').match(/"[^"]*"|\S+/g) || [];
  return a.concat(extra.map((x) => x.replace(/^"|"$/g, '')));
}

// Settings that need a restart when they change.
// A speed-up sits in the chat model's section, so a new chat model can need a restart too.
const configKey = (s) => JSON.stringify([s.llamacpp, s.speed?.device === 'ram', s.speed?.keepAlive, draftPreset(s), isFolder(s.llamacpp?.modelsDir)]);

// A server ended by itself: say why (its own error line), not just "code 1".
function stoppedText(who, code, logFile) {
  const why = serverReason(readTail(logFile));
  return why ? `${who} stopped: ${why}` : `${who} stopped (code ${code}). Open log shows its last messages.`;
}

const isOurs = () => !!child && child.exitCode === null && !child.signalCode;
function status() {
  return { running: isOurs(), pid: child?.pid || null, error: lastError, log: path.join(userDataDir, 'llama-server.log'), memory: embedStatus() };
}

// ---------- 🧠 The memory-search server (next door to the chat server) ----------
let embedChild = null;
let embedKey = '';
let embedError = '';
const embedRepo = (s) => (catalog.isRepoId(s.llamacpp?.embedRepo) ? s.llamacpp.embedRepo : catalog.DEFAULT_EMBED);
// http://127.0.0.1:9931 ─► http://127.0.0.1:9932 (or llamacpp.embedUrl if you set one)
function embedUrl(s) {
  if (s.llamacpp?.embedUrl) return String(s.llamacpp.embedUrl).replace(/\/+$/, '');
  const u = new URL(s.llamacpp?.url || DEFAULT_URL);
  u.port = String(Number(u.port || 9931) + 1);
  return u.origin;
}
// 🧠 Does memory search run in normal RAM (on the processor) instead of the graphics card?
//   Settings → 🦙 Models → Memory search runs on (memory.device):
//     'ram' / 'gpu'   what you picked
//     'auto'          RAM while ⚡ Strata is on, or when the chat model is set to "RAM only"
let clearCard = false; // Strata is being switched on or off: 'auto' stays off the card until that's done
function embedInRam(s) {
  const pick = s.memory?.device;
  if (pick === 'ram' || pick === 'gpu') return pick === 'ram';
  return clearCard || !!s.strata?.on || s.speed?.device === 'ram';
}
function holdEmbedInRam(on) { clearCard = !!on; }
// About half of the real cores (8 at most): reading a whole vault must not slow the PC or Strata.
const embedThreads = (logical = os.cpus().length) => Math.max(2, Math.min(8, Math.floor(logical / 4)));
function embedArgs(s) {
  const u = new URL(embedUrl(s));
  const a = ['--host', u.hostname, '--port', u.port, '-hf', embedRepo(s), '--alias', catalog.EMBED_ALIAS,
    '--embeddings', '--no-mmproj', '-c', '0', '-b', '2048', '-ub', '2048'];
  // "--device none", because "-ngl 0" alone can still use the card for its calculations.
  if (embedInRam(s)) a.push('--device', 'none', '--threads', String(embedThreads()));
  return a;
}
// Hides the card from NVIDIA's and AMD's own libraries, so they don't reserve memory on it either.
const NO_CARD = { CUDA_VISIBLE_DEVICES: '-1', HIP_VISIBLE_DEVICES: '-1' };
const embedConfigKey = (s) => JSON.stringify([embedArgs(s), s.llamacpp?.cacheDir, s.llamacpp?.exePath]);
const isEmbedOurs = () => !!embedChild && embedChild.exitCode === null && !embedChild.signalCode;
function embedStatus() {
  return { running: isEmbedOurs(), repo: embedRepo.lastValue || '', error: embedError, log: path.join(userDataDir, 'llama-embed.log') };
}

// Make sure the memory-search server runs. Quick: doesn't wait for the download.
// Returns { ok, message }.
// One check at a time: two quick calls (start + settings) used to both see "nobody there"
// while the first server was still loading, and start a second copy on the same port.
// Different settings wait for their turn, so the newest ones win.
let embedBusy = null;
let embedBusyKey = '';
function ensureEmbed(s) {
  const key = embedConfigKey(s);
  if (embedBusy && key === embedBusyKey) return embedBusy;
  const turn = (embedBusy || Promise.resolve()).catch(() => {}).then(() => ensureEmbedNow(s))
    .finally(() => { if (embedBusy === turn) embedBusy = null; });
  embedBusy = turn;
  embedBusyKey = key;
  return turn;
}
// Is anything listening there? A server that's still loading answers 503, which counts.
async function answersAt(url) {
  try { await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) }); return true; } catch { return false; }
}
async function ensureEmbedNow(s) {
  if (held) return { ok: false, message: held };
  if (s.llamacpp?.embedServer === false) return { ok: false, message: 'Turned off.' };
  embedRepo.lastValue = embedRepo(s);
  if (isEmbedOurs()) {
    if (embedConfigKey(s) === embedKey) return { ok: true, message: 'Running.' };
    await stopEmbed(); // settings changed (another memory model…): start again below
  }
  if (await answersAt(embedUrl(s))) return { ok: true, message: 'Another server already answers there.' };
  const exe = findExe(s.llamacpp || {});
  if (!exe) { embedError = 'llama-server was not found (Settings → 🦙 Models → llama-server setup).'; return { ok: false, message: embedError }; }
  fs.mkdirSync(userDataDir, { recursive: true });
  const logFile = path.join(userDataDir, 'llama-embed.log');
  embedError = '';
  try {
    embedChild = procs.startServer(exe, embedArgs(s), { cwd: path.dirname(exe), env: { ...cacheEnv(s.llamacpp || {}), ...(embedInRam(s) ? NO_CARD : {}) }, logFile });
  } catch (err) {
    embedError = `The memory-search server could not start: ${err.message}`;
    return { ok: false, message: embedError };
  }
  embedKey = embedConfigKey(s);
  logEmbed(embedChild, embedUrl(s));
  embedChild.on('error', (err) => { embedError = `The memory-search server could not start: ${err.message}`; });
  embedChild.on('exit', (code) => { if (code) embedError = stoppedText('The memory-search server', code, logFile); });
  return { ok: true, message: 'Starting (the first time it downloads ~300 MB).' };
}

// 📒 This server holds one model for as long as it runs: started = loading, answers = loaded, ended = unloaded.
async function logEmbed(c, url) {
  const name = `${catalog.EMBED_ALIAS} (memory search)`;
  let over = false;
  const end = (code) => { if (!over) { over = true; modelLog.seen(name, 'unloaded', c === embedChild ? { exitCode: code, own: true, why: 'its server stopped by itself' } : { own: true, why: 'Neko stopped its server' }); } };
  c.on('error', () => end(-1));
  c.on('exit', (code) => end(code));
  modelLog.seen(name, 'loading', { own: true });
  while (!over && !(await llamacpp.health(url).catch(() => false))) await sleep(1000);
  if (!over) modelLog.seen(name, 'loaded', { own: true });
}

// Stop a server and the model processes it started (procs.js knows how).
const killTree = (c) => procs.stopServer(c);
// The chat server. 📒 The line is written first, because stopping it unloads its models.
async function stopChat(why) {
  const c = child;
  if (isOurs()) modelLog.write('SERVER STOPPING', 'llama-server', why);
  child = null;
  await killTree(c);
}
async function stopEmbed() { const c = embedChild; embedChild = null; await killTree(c); }

// Start the servers if we should. Returns { ok, ours, message } for the chat server.
async function start(s) {
  ensureEmbed(s).catch(() => {}); // 🧠 memory search: also when you run the chat server yourself
  return startChat(s);
}
async function startChat(s) {
  const cfg = s.llamacpp || {};
  if (held) return { ok: false, ours: false, message: held };
  if (cfg.manage === false) return { ok: false, ours: false, message: 'Not managed by the app.' };
  const url = cfg.url || DEFAULT_URL;
  if (isOurs()) return { ok: true, ours: true, message: 'Already running.' };
  if (await llamacpp.health(url).catch(() => false)) return { ok: true, ours: false, message: 'Another llama-server already answers there.' };

  const exe = findExe(cfg);
  if (!exe) {
    lastError = `llama-server was not found. Install llama.cpp (in a terminal: ${INSTALL_HINT}) or pick ${EXE} in Settings → 🦙 Models → llama-server setup.`;
    return { ok: false, ours: false, message: lastError };
  }
  repairRefs(cfg); // before the start: llama-server reads its download folder only once
  const presetFile = path.join(userDataDir, 'llama-presets.ini');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(presetFile, presetText(s));
  const logFile = path.join(userDataDir, 'llama-server.log');
  lastError = '';
  try {
    child = procs.startServer(exe, args(s, presetFile), { cwd: path.dirname(exe), env: cacheEnv(cfg), logFile });
  } catch (err) {
    lastError = `llama-server could not start: ${err.message}`;
    return { ok: false, ours: false, message: lastError };
  }
  startedKey = configKey(s);
  child.on('error', (err) => { lastError = `llama-server could not start: ${err.message}`; });
  const started = child;
  modelLog.write('SERVER STARTED', 'llama-server', `models go in ${s.speed?.device === 'ram' ? 'RAM' : 'the graphics card'}`);
  modelLog.kick();
  child.on('exit', (code, signal) => {
    if (child === started) modelLog.write('SERVER STOPPED', 'llama-server', `by itself, ${signal ? `signal ${signal}` : `code ${code}`}`);
    modelLog.serverGone('llama-server stopped');
    if (code) lastError = stoppedText('llama-server', code, logFile);
    // 🐧 Linux ends a program with a "signal" and no code. SIGKILL that we didn't send = out of RAM.
    else if (signal && child === started) lastError = `llama-server was stopped by the system (${signal}).${signal === 'SIGKILL' ? ' Usually that means the PC ran out of RAM: try a smaller model or context size.' : ''}`;
  });

  for (let i = 0; i < 60 && isOurs(); i++) {
    await sleep(500);
    if (await llamacpp.health(url).catch(() => false)) return { ok: true, ours: true, message: 'Started.' };
  }
  return { ok: false, ours: isOurs(), message: lastError || 'llama-server did not answer yet. Open log shows what it is doing.' };
}

// Stop the server we started (and the model processes it started under it).
async function stop(why = 'the app asked') {
  await Promise.all([stopChat(why), stopEmbed()]);
}

async function restart(s) { await stop('restart'); return start(s); }

// 🔄 While llama.cpp is updated (src/local/llama-update.js): stop both servers and keep them
// stopped, even when the 30-second check notices llama.cpp is gone. hold('') lets them start again.
async function hold(reason) {
  held = reason ? String(reason) : '';
  if (held) await stop('llama.cpp is being updated');
}
const isHeld = () => !!held;

// After Settings are saved: restart only if something it was started with changed.
async function applySettings(s) {
  ensureEmbed(s).catch(() => {}); // restarts only if the memory model or its folder changed
  modelLog.kick(); // the address may have changed
  if (s.llamacpp?.manage === false) { await stopChat('"Start llama-server for me" was switched off'); return; }
  if (held) return;
  if (isOurs() && configKey(s) === startedKey) return;
  await stopChat('settings or model changed');
  await startChat(s);
}

module.exports = {
  configure, findExe, isFolder, scanModels, presetText, configKey, draftSettings, draftPreset, cacheEnv, repairRefs, args, keepAliveSeconds, start, stop, restart, hold, isHeld, applySettings, status,
  embedUrl, embedArgs, embedInRam, holdEmbedInRam, embedThreads, ensureEmbed, embedStatus
};
