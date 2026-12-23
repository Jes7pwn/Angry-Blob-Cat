// attachments.js
// ------------------------------------------------------------
// 📎 Files you attach to a chat message (📎 button, drag & drop, or paste).
//
//   your file ──► what kind is it?
//     .py .js .txt .md .csv .json ... ─► read the text            ─┐
//     .pdf ............................ ─► pull the text out (pdf.js) ├─► added to your
//     .docx ........................... ─► pull the text out (mammoth)│   message for the AI
//     .png .jpg .webp .gif ............ ─► a VISION model looks at it ─┘
//                                          and writes what it sees
//                                          (gpt-oss can't see pictures)
//     images can also be the starting point for draw_image
//     ("make it a watercolor") -> ComfyUI image-to-image
//
// Copies are kept in <app data>/attachments so the chat can still use
// them later in the conversation. Nothing is uploaded anywhere: the
// vision model and ComfyUI both run on your PC.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

let ctx = {
  dir: () => '',                       // where copies are kept
  settings: null,                      // settings.js
  describe: null                       // localai.describe (a model that can see, on llama.cpp)
};
function configure(options) { ctx = { ...ctx, ...options }; }

const MAX_FILE_BYTES = 25 * 1024 * 1024;   // 25 MB per file
const MAX_TEXT_CHARS = 40000;              // about 10,000 words go to the AI per file

// File types we read as plain text (code, notes, data).
const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'py', 'pyw', 'ipynb', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'jsonc',
  'csv', 'tsv', 'html', 'htm', 'css', 'scss', 'xml', 'svg', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'log',
  'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'java', 'kt', 'go', 'rs', 'rb', 'php', 'lua', 'sh', 'bash', 'ps1', 'bat', 'cmd',
  'sql', 'r', 'swift', 'dart', 'vue', 'svelte', 'gd', 'tex', 'srt', 'rtf']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);

const extOf = (name) => path.extname(String(name)).slice(1).toLowerCase();
const kindOf = (name) => {
  const ext = extOf(name);
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'other';
};

function storeDir() {
  const dir = path.join(ctx.dir(), 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// The list of attachments (by id), saved next to the copies.
let index = null;
function loadIndex() {
  if (index) return index;
  try { index = JSON.parse(fs.readFileSync(path.join(storeDir(), 'index.json'), 'utf8')); } catch { index = {}; }
  return index;
}
function saveIndex() {
  fs.writeFileSync(path.join(storeDir(), 'index.json'), JSON.stringify(index, null, 1));
}

// Remove copies older than 30 days, so the folder doesn't grow forever.
function cleanOld() {
  const all = loadIndex();
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  for (const [id, a] of Object.entries(all)) {
    if (a.added < cutoff) {
      try { fs.unlinkSync(path.join(storeDir(), a.file)); } catch { /* gone already */ }
      delete all[id];
    }
  }
  saveIndex();
}

// 🗑️ "Delete saved chats": every copy goes. Your own files are never touched.
function deleteAll() {
  const dir = storeDir();
  let n = 0;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!f.isFile() || f.name === 'index.json') continue;
    try { fs.unlinkSync(path.join(dir, f.name)); n++; } catch { /* in use: cleanOld gets it later */ }
  }
  index = {};
  saveIndex();
  return n;
}

// ---------- Getting text out of files ----------

const cut = (text) => (text.length > MAX_TEXT_CHARS
  ? `${text.slice(0, MAX_TEXT_CHARS)}\n…(cut off: the file is ${Math.round(text.length / 1000)}k characters, only the first ${MAX_TEXT_CHARS / 1000}k were read)`
  : text);

// PDF -> text, page by page (pdf.js, the same reader Firefox uses).
async function pdfText(file) {
  // In the installed app, pdf.js lives OUTSIDE app.asar (see "asarUnpack" in package.json),
  // because its .mjs files can't be imported from inside the packed archive.
  const file_ = require.resolve('pdfjs-dist/legacy/build/pdf.mjs').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  const pdfjs = await import(pathToFileURL(file_).href);
  const data = new Uint8Array(fs.readFileSync(file));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: false, isEvalSupported: false, disableFontFace: true, verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    // Put line breaks where the PDF moves to a new line.
    let line = '';
    const lines = [];
    for (const item of content.items) {
      line += item.str;
      if (item.hasEOL) { lines.push(line); line = ''; }
    }
    if (line) lines.push(line);
    pages.push(`--- page ${n} ---\n${lines.join('\n').trim()}`);
    if (pages.join('\n').length > MAX_TEXT_CHARS) break;
  }
  const text = pages.join('\n\n');
  const words = text.replace(/--- page \d+ ---/g, '').trim();
  return { pages: doc.numPages, text: words ? text : '', scanned: !words };
}

async function docxText(file) {
  const mammoth = require('mammoth');
  const { value } = await mammoth.extractRawText({ path: file });
  return value;
}

// Text of any supported file (used by attachments AND the pc_read_file tool).
// Returns { kind, text, pages?, note? }
async function extractText(file) {
  const kind = kindOf(file);
  if (kind === 'pdf') {
    const r = await pdfText(file);
    return { kind, pages: r.pages, text: r.scanned ? '' : cut(r.text),
      note: r.scanned ? 'This PDF has no text layer (it looks scanned or is just pictures), so I can\'t read its words.' : '' };
  }
  if (kind === 'docx') return { kind, text: cut(await docxText(file)) };
  if (kind === 'text') {
    const buf = fs.readFileSync(file);
    let text = buf.toString('utf8');
    if (extOf(file) === 'ipynb') {
      // Jupyter notebook: keep just the cells' code and notes.
      try {
        const nb = JSON.parse(text);
        text = nb.cells.map((c, i) => `# [cell ${i + 1}: ${c.cell_type}]\n${[].concat(c.source).join('')}`).join('\n\n');
      } catch { /* not valid JSON: send it as-is */ }
    }
    return { kind, text: cut(text) };
  }
  // Unknown type: try it as text if it has no "binary" zero bytes.
  const buf = fs.readFileSync(file);
  if (!buf.subarray(0, 8000).includes(0)) return { kind: 'text', text: cut(buf.toString('utf8')) };
  return { kind, text: '', note: `I can't read .${extOf(file) || '?'} files. I can read text and code, PDF, Word (.docx) and pictures.` };
}

// ---------- Adding an attachment ----------

// From a file on your PC (📎 button or drag & drop). Pictures are added by
// the window instead (addImage), after it shrinks them to a sensible size.
async function addFile(filePath) {
  const st = fs.statSync(filePath);
  if (st.isDirectory()) throw new Error('That\'s a folder. Attach the files inside it instead.');
  if (st.size > MAX_FILE_BYTES) throw new Error(`"${path.basename(filePath)}" is over 25 MB, too big to attach.`);
  const name = path.basename(filePath);
  const id = `file_${crypto.randomBytes(4).toString('hex')}`;
  const file = `${id}.${extOf(name) || 'bin'}`;
  fs.copyFileSync(filePath, path.join(storeDir(), file));
  const info = await extractText(path.join(storeDir(), file));
  const entry = { id, name, kind: info.kind, file, size: st.size, added: Date.now(),
    pages: info.pages, chars: info.text.length, note: info.note || '' };
  loadIndex()[id] = { ...entry, text: info.text };
  saveIndex();
  return entry;
}

// From the window: a picture as a PNG/JPEG data URL (📎, drop, or Ctrl+V paste).
function addImage({ name, dataUrl, width, height }) {
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(String(dataUrl));
  if (!m) throw new Error('That picture couldn\'t be read.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_FILE_BYTES) throw new Error('That picture is too big.');
  const id = `img_${crypto.randomBytes(4).toString('hex')}`;
  const file = `${id}.${m[1] === 'jpeg' ? 'jpg' : 'png'}`;
  fs.writeFileSync(path.join(storeDir(), file), buf);
  const entry = { id, name: String(name || 'pasted picture.png').slice(0, 120), kind: 'image', file, size: buf.length,
    width: Number(width) || 0, height: Number(height) || 0, added: Date.now() };
  loadIndex()[id] = entry;
  saveIndex();
  lastImageId = id;
  return entry;
}

function get(id) {
  const a = loadIndex()[String(id)];
  return a ? { ...a, path: path.join(storeDir(), a.file) } : null;
}

// The newest picture you attached (so "make it pink" can work without an id).
let lastImageId = null;
const lastImage = () => (lastImageId ? get(lastImageId) : null);
// A drawn picture can become "the last picture" too, so you can keep changing it.
function setLastImage(id) { if (loadIndex()[id]) lastImageId = id; }

// Register a picture that's already on disk (a finished drawing), so it
// can be the starting point for the next change.
function addExistingImage(filePath, { width = 0, height = 0 } = {}) {
  const buf = fs.readFileSync(filePath);
  const ext = extOf(filePath) === 'jpg' || extOf(filePath) === 'jpeg' ? 'jpeg' : 'png';
  return addImage({ name: path.basename(filePath), dataUrl: `data:image/${ext};base64,${buf.toString('base64')}`, width, height });
}

// ---------- 👀 Looking at pictures (vision model) ----------

const looked = new Map(); // id -> what the vision model said (asked once per picture)

async function describeImage(a, question) {
  if (looked.has(a.id)) return looked.get(a.id);
  const s = ctx.settings.load();
  const model = s.vision.model;
  if (!model) return '(No vision model is set, so I can\'t see this picture. Pick one in Settings → 🦙 Models → Vision model.)';
  const prompt = 'Describe this picture in detail for an assistant who cannot see it: the subject, setting, style ' +
    '(photo, drawing, 3D, pixel art...), colors, mood, composition, and copy out any text in it exactly. ' +
    'If it is a screenshot of code or an error, copy the code/error text exactly. ' +
    `The user's message about it was: "${String(question || '').slice(0, 500)}". Answer in plain sentences.`;
  try {
    const answer = await ctx.describe({
      model,
      prompt,
      imageB64: fs.readFileSync(a.path).toString('base64'),
      keepAlive: s.vision.keepAlive || '5m'
    });
    const text = String(answer || '').trim() || '(The vision model gave no description.)';
    looked.set(a.id, text);
    return text;
  } catch (err) {
    if (/not found|pull/i.test(err.message)) {
      return '(I can\'t see pictures yet: no llama.cpp model can see. Download one in ⚙ Settings → 🦙 Models (every 👀 model there can see), or set 👀 Vision to Auto.)';
    }
    return `(The vision model couldn't look at it: ${err.message})`;
  }
}

// ---------- Turning attachments into text for the chat model ----------
//
//   your message:  "what does this do?"  + 📎 game.py
//   the AI sees:   "what does this do?
//
//                   [Attached file: game.py · id file_1a2b]
//                   ```py
//                   ...the code...
//                   ```"
//
// native: true = the chat model can see pictures itself (for example a Qwen-VL .gguf with
// its mmproj on llama.cpp). Then pictures go to it as images, with no vision model step,
// and expand() returns { content, images } instead of a string.
async function expand(message, { onLook = () => {}, native = false } = {}) {
  const ids = message.attachments || [];
  if (!ids.length) return native ? { content: message.content, images: [] } : message.content;
  const images = [];
  const parts = [message.content || '(no message, just the attachments)'];
  for (const ref of ids) {
    const a = get(ref.id || ref);
    if (!a) { parts.push(`[Attached: ${ref.name || 'a file'} (no longer available)]`); continue; }
    if (a.kind === 'image' && native) {
      try { images.push(fs.readFileSync(a.path).toString('base64')); } catch {
        parts.push(`[Attached: ${a.name} (no longer available)]`); continue;
      }
      parts.push(`[Attached picture: ${a.name} · id ${a.id}${a.width ? ` · ${a.width}×${a.height}` : ''} · picture ${images.length} of this message, shown to you]\n` +
        `(To make a new version or change this picture, call draw_image with from_image="${a.id}" and describe the WHOLE result you want.)`);
    } else if (a.kind === 'image') {
      if (!looked.has(a.id)) onLook(a); // only the first time (later turns reuse what it saw)
      const seen = await describeImage(a, message.content);
      parts.push(`[Attached picture: ${a.name} · id ${a.id}${a.width ? ` · ${a.width}×${a.height}` : ''}]\n` +
        `What the vision model sees: ${seen}\n` +
        `(To make a new version or change this picture, call draw_image with from_image="${a.id}" and describe the WHOLE result you want.)`);
    } else if (a.text) {
      const lang = { py: 'python', js: 'javascript', ts: 'typescript', md: 'markdown', ps1: 'powershell' }[extOf(a.name)] || extOf(a.name);
      const fence = a.kind === 'text' ? lang : '';
      parts.push(`[Attached file: ${a.name} · id ${a.id}${a.pages ? ` · ${a.pages} pages` : ''}]\n\`\`\`${fence}\n${a.text}\n\`\`\``);
    } else {
      parts.push(`[Attached file: ${a.name}] ${a.note || 'Couldn\'t read it.'}`);
    }
  }
  const content = parts.join('\n\n');
  return native ? { content, images } : content;
}

module.exports = {
  configure, addFile, addImage, addExistingImage, get, lastImage, setLastImage, extractText, expand, describeImage,
  kindOf, cleanOld, deleteAll, TEXT_EXT, IMAGE_EXT, MAX_TEXT_CHARS
};
