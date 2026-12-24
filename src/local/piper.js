// local/piper.js
// ------------------------------------------------------------
// 🎙️ Custom voice with Piper: a small, fast text-to-speech engine
// that runs 100% on your PC (CPU only, so no VRAM is taken from llama.cpp).
//
//   chat answer ─► voice.js cuts it into sentences
//               ─► say(sentence) ─► piper.exe (kept running) ─► .wav file
//               ─► played in the window, the cat's mouth moves
//
// What you need:
//   1. The engine:  piper.exe. "Get Piper engine" downloads it once
//      (about 22 MB) into %APPDATA%\desktop-assistant\piper.
//   2. Your voice:  neko.onnx + neko.onnx.json (same name, same folder).
//      Pick the .onnx in Settings -> Sounds & Voice.
//
// One piper.exe keeps running while you use the voice, so each
// sentence is quick. It's closed after 5 idle minutes, or when the
// model or speed changes.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

// The last Windows build of Piper's engine (the project moved to Python
// after this; the .onnx voice format is the same).
const RELEASE = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/';
const ASSET = process.platform === 'win32' ? 'piper_windows_amd64.zip' : 'piper_linux_x86_64.tar.gz';
const EXE = process.platform === 'win32' ? 'piper.exe' : 'piper';
const IDLE_MS = 5 * 60 * 1000;

let baseDir = path.join(os.tmpdir(), 'abc-piper');
// main.js calls this with %APPDATA%\desktop-assistant.
function configure(userData) { baseDir = path.join(userData, 'piper'); }

const engineDir = () => path.join(baseDir, 'engine');
const outDir = () => path.join(baseDir, 'out');
const bundledExe = () => path.join(engineDir(), 'piper', EXE);

// Your own piper.exe (settings) wins; otherwise the downloaded one.
function exePath(voice = {}) {
  if (voice.piperExe && fs.existsSync(voice.piperExe)) return voice.piperExe;
  return fs.existsSync(bundledExe()) ? bundledExe() : '';
}

// A voice is two files: name.onnx + name.onnx.json.
function checkModel(model) {
  if (!model) return { ok: false, error: 'No voice picked yet. Choose your .onnx file.' };
  if (!/\.onnx$/i.test(model)) return { ok: false, error: 'The voice file must end in .onnx.' };
  if (!fs.existsSync(model)) return { ok: false, error: `Voice file not found: ${model}` };
  const config = `${model}.json`;
  if (!fs.existsSync(config)) return { ok: false, error: `Missing ${path.basename(config)} next to the .onnx. Piper needs both files.` };
  let sampleRate = 0;
  let speakers = 1;
  try {
    const c = JSON.parse(fs.readFileSync(config, 'utf8'));
    sampleRate = Number(c.audio?.sample_rate) || 0;
    speakers = Number(c.num_speakers) || 1;
  } catch {
    return { ok: false, error: `${path.basename(config)} isn't valid JSON.` };
  }
  return { ok: true, sampleRate, speakers };
}

function status(voice = {}) {
  const exe = exePath(voice);
  const model = voice.piperModel || '';
  const m = model ? checkModel(model) : { ok: false };
  return {
    engine: !!exe,
    exe,
    model,
    modelName: model ? path.basename(model) : '',
    modelOk: m.ok,
    modelError: model && !m.ok ? m.error : '',
    sampleRate: m.sampleRate || 0
  };
}

// ---------- Getting the engine ----------

let installing = null;
function install(onProgress = () => {}) {
  if (!installing) installing = doInstall(onProgress).finally(() => { installing = null; });
  return installing;
}

async function doInstall(onProgress) {
  fs.mkdirSync(engineDir(), { recursive: true });
  const archive = path.join(baseDir, ASSET);
  const res = await fetch(RELEASE + ASSET);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(archive);
  let got = 0;
  let lastPct = -1;
  for await (const chunk of res.body) {
    out.write(chunk);
    got += chunk.length;
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct !== lastPct) { lastPct = pct; onProgress(pct); }
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  // Windows 10+ has tar.exe, which also opens .zip files.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await new Promise((resolve, reject) =>
    execFile(tar, ['-xf', archive, '-C', engineDir()], { windowsHide: true }, (err) => (err ? reject(err) : resolve())));
  fs.rmSync(archive, { force: true });
  if (!fs.existsSync(bundledExe())) throw new Error('The download did not contain Piper.');
  return bundledExe();
}

// ---------- Voices made with the newer Piper trainer ----------
//
// Voices trained with Piper's newer Python trainer (piper1-gpl) list a few
// extra two-letter sounds (aɪ, aʊ, ɔɪ, eɪ, oʊ) in name.onnx.json. The engine
// we run (the last Windows build) stops with "Phonemes must be one codepoint".
// Those extra sounds are never produced by this engine anyway, so we give it a
// cleaned copy of the .json (in %APPDATA%\desktop-assistant\piper\configs)
// and leave your own file alone.
function engineConfig(model) {
  const config = `${model}.json`;
  let c;
  try { c = JSON.parse(fs.readFileSync(config, 'utf8')); } catch { return config; }
  const map = c.phoneme_id_map || {};
  const multi = Object.keys(map).filter((k) => [...k].length !== 1);
  if (!multi.length) return config;
  for (const k of multi) delete map[k];
  const dir = path.join(baseDir, 'configs');
  fs.mkdirSync(dir, { recursive: true });
  const hash = require('crypto').createHash('sha1').update(model).digest('hex').slice(0, 8);
  const out = path.join(dir, `${path.basename(model, '.onnx')}-${hash}.onnx.json`);
  fs.writeFileSync(out, JSON.stringify(c));
  return out;
}

// ---------- Speaking ----------

let proc = null;   // { child, key, waiting: [{ resolve, reject, file }], stdoutBuf, timer }
let counter = 0;

function stop() {
  if (!proc) return;
  const p = proc;
  proc = null;
  clearTimeout(p.timer);
  for (const w of p.waiting) w.reject(new Error('Piper was stopped.'));
  try { p.child.stdin.end(); } catch { /* already closed */ }
  try { p.child.kill(); } catch { /* already gone */ }
}

function keepAlive() {
  clearTimeout(proc.timer);
  proc.timer = setTimeout(stop, IDLE_MS);
}

// length_scale: bigger = slower. Our "Speed" slider is the other way round.
const lengthScale = (rate) => String(Math.round((1 / Math.min(2, Math.max(0.5, Number(rate) || 1))) * 100) / 100);

function start(exe, model, rate) {
  const key = `${exe}|${model}|${lengthScale(rate)}`;
  if (proc && proc.key === key && proc.child.exitCode === null && !proc.child.signalCode) return proc;
  stop();
  fs.mkdirSync(outDir(), { recursive: true });
  const child = spawn(exe, ['--model', model, '--config', engineConfig(model), '--json-input', '--length_scale', lengthScale(rate), '--sentence_silence', '0.15'], {
    cwd: path.dirname(exe),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const p = { child, key, waiting: [], stdoutBuf: '', stderr: '', timer: null };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    p.stdoutBuf += d;
    let i;
    // piper prints one finished file path per line, in order.
    while ((i = p.stdoutBuf.indexOf('\n')) >= 0) {
      p.stdoutBuf = p.stdoutBuf.slice(i + 1);
      const w = p.waiting.shift();
      if (w) w.resolve(w.file);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { p.stderr = (p.stderr + d).slice(-2000); });
  const fail = (why) => {
    if (proc === p) proc = null;
    clearTimeout(p.timer);
    const last = p.stderr.split('\n').filter((l) => /error|fail|exception/i.test(l)).pop() || '';
    for (const w of p.waiting.splice(0)) w.reject(new Error(`Piper ${why}${last ? `: ${last.trim()}` : ''}`));
  };
  child.on('error', (err) => fail(`could not start (${err.message})`));
  child.on('exit', (code) => fail(`stopped (exit code ${code})`));
  child.stdin.on('error', () => { /* handled by exit */ });
  proc = p;
  return p;
}

// Turns one bit of text into a .wav and returns it as a data: URL
// (a string, so it crosses to the window the same in Electron and Tauri).
async function say(text, voice = {}) {
  const words = String(text || '').replace(/\s+/g, ' ').trim();
  if (!words) return { ok: false, error: 'Nothing to say.' };
  const exe = exePath(voice);
  if (!exe) return { ok: false, error: 'The Piper engine is not installed yet. Click "Get Piper engine" in Settings.' };
  const m = checkModel(voice.piperModel);
  if (!m.ok) return m;

  const p = start(exe, voice.piperModel, voice.rate);
  keepAlive();
  const file = path.join(outDir(), `say-${process.pid}-${++counter}.wav`);
  const done = new Promise((resolve, reject) => {
    p.waiting.push({ resolve, reject, file });
  });
  p.child.stdin.write(`${JSON.stringify({ text: words, output_file: file })}\n`);
  try {
    await withTimeout(done, 60000);
    const wav = fs.readFileSync(file);
    fs.rmSync(file, { force: true });
    return { ok: true, audio: `data:audio/wav;base64,${wav.toString('base64')}` };
  } catch (err) {
    fs.rmSync(file, { force: true });
    if (/timed out/.test(err.message)) stop();
    return { ok: false, error: err.message };
  }
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error('Piper timed out.')), ms); })
  ]).finally(() => clearTimeout(t));
}

module.exports = { configure, status, checkModel, install, say, stop, lengthScale, exePath, engineConfig };
