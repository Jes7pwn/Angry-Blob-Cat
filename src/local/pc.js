// local/pc.js
// ------------------------------------------------------------
// PC tools: let the assistant look around your computer, but ONLY
// inside folders you allowed in Settings -> Services -> PC.
//
//   What it can do                      What it can't do
//   ✅ list a folder                    ❌ delete or move files
//   ✅ search file names                ❌ run programs or commands
//   ✅ read text files                  ❌ look outside allowed folders
//   ✅ open a file/folder/link (asks)
//   ✅ read system info (memory, disk, battery)
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { shell, powerMonitor } = require('electron');
const { isInside, realNearest } = require('./safepath');
const { isLinux, distroName } = require('./linux');

const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_TEXT = 24000;     // one answer of pc_read_file (about 7,000 tokens); the rest comes with from_line
const MAX_DOC_TEXT = 20000; // PDFs / Word files are longer, so allow more
const MAX_WALK = 20000;
const SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information', 'AppData']);

let getFolders = () => [];
function configure(fn) { getFolders = fn; }

function allowedRoots() {
  const roots = getFolders().filter((f) => fs.existsSync(f));
  if (!roots.length) throw new Error('No PC folders are allowed yet. Open ⚙ Settings -> Services -> PC -> "Add folder".');
  return roots;
}

// Check that a full path is inside one of the allowed folders (also through symlinks).
function checkPath(p) {
  if (!p) throw new Error('Give me a full path, like one from pc_allowed_folders.');
  const full = path.resolve(String(p));
  const roots = allowedRoots();
  const ok = roots.some((r) => isInside(path.resolve(r), full));
  if (!ok) throw new Error(`"${p}" is outside your allowed folders: ${roots.join(', ')}`);
  // Follow shortcuts (junctions/symlinks). A file that doesn't exist yet is checked by
  // the folder it would be written in, so "link-to-C-drive\new.txt" is refused too.
  const real = realNearest(full);
  if (!roots.some((r) => isInside(fs.realpathSync(r), real))) throw new Error('That path leads outside your allowed folders.');
  return full;
}

const sizeText = (bytes) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} KB`;

// ---------- Tools ----------

async function allowedFolders() {
  return allowedRoots();
}

async function listFolder({ path: p }) {
  const dir = checkPath(p);
  const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 200).map((e) => {
    const full = path.join(dir, e.name);
    let st = null;
    try { st = fs.statSync(full); } catch { /* locked or broken link */ }
    return {
      name: e.name,
      type: e.isDirectory() ? 'folder' : 'file',
      size: st && !e.isDirectory() ? sizeText(st.size) : '',
      modified: st ? st.mtime.toISOString().slice(0, 16) : ''
    };
  });
  return { path: dir, entries };
}

async function searchFiles({ query, path: p, max = 30 }) {
  const q = String(query || '').toLowerCase();
  if (!q) throw new Error('Give me part of a file name to look for.');
  const roots = p ? [checkPath(p)] : allowedRoots();
  const found = [];
  let seen = 0;
  const walk = (dir, depth) => {
    if (depth > 8 || found.length >= max || seen > MAX_WALK) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      seen++;
      const full = path.join(dir, e.name);
      if (e.name.toLowerCase().includes(q)) found.push({ path: full, type: e.isDirectory() ? 'folder' : 'file' });
      if (found.length >= max) return;
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(full, depth + 1);
    }
  };
  roots.forEach((r) => walk(r, 0));
  return found.length ? found : `Nothing named like "${query}" in your allowed folders.`;
}

// Part of a long text, cut between lines, and how to get the next part.
function textPart(text, from = 1, max = MAX_TEXT) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const start = Math.min(Math.max(1, Math.floor(Number(from)) || 1), lines.length);
  let end = start - 1;
  let size = 0;
  while (end < lines.length && (end < start || size + lines[end].length + 1 <= max)) { size += lines[end].length + 1; end++; }
  let part = lines.slice(start - 1, end).join('\n');
  if (part.length > max) part = `${part.slice(0, max)}…(this line is cut off)`;
  const note = start === 1 && end === lines.length ? '' : `Lines ${start}-${end} of ${lines.length}.${end < lines.length ? ` For more, call again with from_line: ${end + 1}.` : ' That is the end.'}`;
  return note ? { note, text: part } : { text: part };
}

async function readFile({ path: p, from_line: from }) {
  const file = checkPath(p);
  const st = fs.statSync(file);
  if (st.isDirectory()) throw new Error('That\'s a folder. Use pc_list_folder.');
  // 📄 PDFs and Word files: pull the text out (see attachments.js).
  if (/\.(pdf|docx)$/i.test(file)) {
    if (st.size > 25 * 1024 * 1024) throw new Error(`That file is ${sizeText(st.size)}, too big to read.`);
    const doc = await require('../attachments').extractText(file);
    if (!doc.text) return doc.note || 'I couldn\'t find any text in that file.';
    return { path: file, pages: doc.pages, text: doc.text.length > MAX_DOC_TEXT ? `${doc.text.slice(0, MAX_DOC_TEXT)}\n…(cut off)` : doc.text };
  }
  if (st.size > MAX_READ_BYTES) throw new Error(`That file is ${sizeText(st.size)}, too big to read.`);
  const buf = fs.readFileSync(file);
  if (buf.includes(0)) {
    return PICTURE_EXT.test(file)
      ? `"${path.basename(file)}" is a picture: use pc_look_image to see what's in it (or pc_open to show it to the user).`
      : `"${path.basename(file)}" isn't a text file, so I can't read it. I can open it for you with pc_open.`;
  }
  return { path: file, ...textPart(buf.toString('utf8'), from) };
}

// 👀 Look at a picture file on the PC: a model that can see (the chat model when it has an
// mmproj, else the 👀 Vision model) describes it, so the cat can tell what's IN the picture.
//   path ─► inside an allowed folder, the drawings folder, or kept memory pictures?
//        ─► copied in as a chat picture (gets an img_ id) ─► the vision model describes it
const PICTURE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
async function lookImage({ path: p, question = '' }) {
  const raw = String(p || '').trim();
  const images = require('../images');
  const memory = require('../memory');
  const attachments = require('../attachments');
  const safe = (fn, f) => { try { return fn(f); } catch { return false; } };
  const ours = (f) => safe(images.isOurPicture, f) || safe(memory.isKeptPicture, f);
  let file;
  if (raw && ours(raw)) {
    file = path.resolve(raw);
    if (fs.existsSync(file) && !ours(fs.realpathSync(file))) throw new Error('That path leads outside the pictures folders.');
  } else file = checkPath(raw);
  if (!PICTURE_EXT.test(file)) throw new Error('That isn\'t a picture (png, jpg, webp, gif or bmp). Use pc_read_file for text files.');
  const st = fs.statSync(file);
  if (st.isDirectory()) throw new Error('That\'s a folder. Use pc_list_folder to find the picture first.');
  if (st.size > 25 * 1024 * 1024) throw new Error(`That picture is ${sizeText(st.size)}, too big to look at.`);
  const a = attachments.get(attachments.addExistingImage(file).id);
  const seen = await attachments.describeImage(a, question || 'What is in this picture?');
  return `Looked at ${path.basename(file)} (now picture id ${a.id}: use it with draw_image from_image, or memory_save_image to keep it).\n` +
    `What the picture shows: ${seen}`;
}

// Open a file or folder in its normal app, or a web link in your browser.
async function open({ target }) {
  const t = String(target || '');
  // YouTube Music goes to the 🎵 music window, where the cat can control it.
  const music = require('../music');
  if (music.isMusicUrl(t)) return music.openUrl(t);
  if (/^https?:\/\//i.test(t)) {
    await shell.openExternal(t);
    return `Opened ${t} in your browser.`;
  }
  const full = checkPath(t);
  const err = await shell.openPath(full);
  if (err) throw new Error(err);
  return `Opened "${path.basename(full)}".`;
}

async function systemInfo() {
  const info = {
    computer: os.hostname(),
    ...(isLinux ? { linux: `${distroName()} (kernel ${os.release()})` } : { windows: `${os.version()} (${os.release()})` }),
    cpu: `${os.cpus()[0]?.model || 'unknown'} × ${os.cpus().length}`,
    memory: `${sizeText(os.totalmem() - os.freemem())} used of ${sizeText(os.totalmem())}`,
    upTime: `${Math.floor(os.uptime() / 3600)} h ${Math.floor((os.uptime() % 3600) / 60)} min`,
    onBattery: powerMonitor.isOnBatteryPower(),
    time: new Date().toLocaleString()
  };
  // Free space on the drive of each allowed folder.
  try {
    info.disks = [...new Set(allowedRoots().map((r) => path.parse(r).root))].map((drive) => {
      const s = fs.statfsSync(drive);
      return `${drive} ${sizeText(s.bavail * s.bsize)} free of ${sizeText(s.blocks * s.bsize)}`;
    });
  } catch { /* no folders allowed yet */ }
  return info;
}

module.exports = { textPart, configure, checkPath, allowedFolders, listFolder, searchFiles, readFile, lookImage, open, systemInfo };
