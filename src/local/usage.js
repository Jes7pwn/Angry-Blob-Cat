// usage.js
// ------------------------------------------------------------
// 📊 How much memory is in use right now, for the little chip in the chat
// header, the tray icon's hover text and the taskbar button's hover text.
//
//   every few seconds (main.js)
//     ├─ RAM   ─► Windows' own numbers (os.totalmem / os.freemem)
//     ├─ VRAM  ─► nvidia-smi (NVIDIA), or Windows / Linux itself (AMD, Intel: gpu.js)
//     └─ llama.cpp /models ─► which models are loaded, and 📥 download progress
//            │
//            ▼
//   chip:    🧠 RAM 41/128 GB · 🎮 VRAM 21.3/24 GB · 💬 UD-IQ4_XS
//   hover:   Angry Blob Cat
//            RAM 41/128 GB · VRAM 21.3/24 GB
//            Loaded: UD-IQ4_XS
// ------------------------------------------------------------

const os = require('os');
const { execFile } = require('child_process');
const gpu = require('./gpu');

const GB = 1024 ** 3;
const round1 = (n) => Math.round(n * 10) / 10;

// nvidia-smi says MiB: "21810, 24576". null = no NVIDIA card (or no driver tools).
function readNvidia() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=name,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 4000, windowsHide: true }, (err, out) => {
        if (err) return resolve(null);
        const line = String(out).trim().split('\n')[0];
        const [name, used, total] = (line || '').split(',').map((x) => x.trim());
        if (!Number(total)) return resolve(null);
        resolve({ name, usedGB: round1(Number(used) / 1024), totalGB: round1(Number(total) / 1024) });
      });
  });
}

// AMD and Intel cards. On Windows this starts PowerShell, so the answer is kept for 30 s
// (on Linux it only reads a few small files). null = no card with its own memory.
const KEEP_MS = process.platform === 'win32' ? 30000 : 0;
let kept = { at: 0, vram: null };
async function readOther(cards = gpu.readCards, now = Date.now()) {
  if (kept.at && now - kept.at < KEEP_MS) return kept.vram;
  const card = gpu.bestCard(await cards().catch(() => []));
  const vram = card?.totalBytes && card.usedBytes !== null
    ? { name: card.name, usedGB: round1(card.usedBytes / GB), totalGB: round1(card.totalBytes / GB) } : null;
  kept = { at: now, vram };
  return vram;
}
const readVram = async () => (await readNvidia()) || readOther();

function readRam() {
  const total = os.totalmem();
  return { usedGB: round1((total - os.freemem()) / GB), totalGB: round1(total / GB) };
}

// models: llamacpp.listModelInfo() result (or [] when llama.cpp is off)
async function snapshot(models = [], vram = readVram) {
  const v = await vram();
  return {
    ram: readRam(),
    vram: v,
    loaded: models.filter((m) => ['loaded', 'loading'].includes(m.status) && !(m.capabilities || []).includes('embedding')).map((m) => m.name),
    memoryModel: models.some((m) => m.status === 'loaded' && (m.capabilities || []).includes('embedding')),
    downloads: models.filter((m) => m.status === 'downloading')
      .map((m) => ({ name: m.name, done: m.progress?.done || 0, total: m.progress?.total || 0 }))
  };
}

// A long model name made short for small spaces: "unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL" ─► "Qwen3.5-9B"
function shortName(name) {
  const s = String(name || '');
  const m = /^[^/]+\/(.+?)(-GGUF)?(:.+)?$/i.exec(s);
  return m ? m[1] : s;
}

// 📥 All downloads as one fraction (0..1), or -1 = nothing downloading (taskbar bar off).
function downloadFraction(snap) {
  const total = snap.downloads.reduce((n, d) => n + d.total, 0);
  if (!snap.downloads.length) return -1;
  if (!total) return 2; // Electron: >1 = "busy, unknown amount"
  return Math.min(1, snap.downloads.reduce((n, d) => n + d.done, 0) / total);
}

function memLine(snap) {
  const parts = [`RAM ${snap.ram.usedGB}/${snap.ram.totalGB} GB`];
  if (snap.vram) parts.push(`VRAM ${snap.vram.usedGB}/${snap.vram.totalGB} GB`);
  return parts.join(' · ');
}

// Windows cuts a tray tooltip at 127 characters, so keep it short.
function tooltip(snap, title = 'Angry Blob Cat') {
  const lines = [title, memLine(snap)];
  lines.push(snap.loaded.length ? `Loaded: ${snap.loaded.map(shortName).join(', ')}` : 'No chat model loaded');
  const f = downloadFraction(snap);
  if (f >= 0 && f <= 1) lines.push(`Downloading ${Math.floor(f * 100)}%`);
  const text = lines.join('\n');
  return text.length > 127 ? `${text.slice(0, 124)}...` : text;
}

module.exports = { snapshot, readVram, readOther, readRam, shortName, downloadFraction, memLine, tooltip };
