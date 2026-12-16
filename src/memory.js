// memory.js
// ------------------------------------------------------------
// The cat's long-term memory. A local AI model forgets everything
// when a chat ends, so "memory" means: save notes, then paste the
// useful ones back into the prompt next time.
//
// Where it lives (plain Markdown, so you can read and fix it in Obsidian):
//
//   <your vault>/Angry Blob Cat/
//   ├── Soul.md          who the cat IS: name, personality, tone, rules
//   │                    (added to EVERY prompt; YOU write it, the cat only
//   │                     adds a line under "Learned" after you click Yes)
//   └── Memories.md      what the cat KNOWS about you, one fact per line:
//                        - 2026-12-08 · David likes lofi while coding
//
//   Soul.md     ─► who Neko IS    (rarely changes)
//   Memories.md ─► what Neko KNOWS (grows every week)
//
//   (No vault chosen? Then it lives in %APPDATA%\desktop-assistant\memory.)
//
// RAG ("search, then answer") over your whole vault:
//
//   every note ──► cut into chunks (~700 letters)
//              ──► each chunk -> list of numbers that capture its MEANING
//                  (an "embedding", made by a small local model)
//              ──► saved in memory-index.json
//
//   your question ──► its numbers ──► the chunks whose numbers are
//                     closest ("cosine similarity") ──► top few are
//                     pasted into the prompt for this one answer
//
// If the embedding model isn't installed, it falls back to plain
// word search, so everything still works (just less clever).
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

let ctx = { settings: null, userData: '' };
function configure(options) { ctx = { ...ctx, ...options }; }

const cfg = () => ctx.settings.load();
const mem = () => cfg().memory;

// ---------- Files ----------

function memoryDir() {
  const s = cfg();
  const base = s.obsidian.vault && fs.existsSync(s.obsidian.vault)
    ? path.join(s.obsidian.vault, mem().folder || 'Angry Blob Cat')
    : path.join(ctx.userData, 'memory');
  fs.mkdirSync(base, { recursive: true });
  return base;
}
const memoriesFile = () => path.join(memoryDir(), 'Memories.md');
const soulFile = () => path.join(memoryDir(), 'Soul.md');
// Old (v0.45 and before) per-character personality file. Its lines are moved into Soul.md once.
const oldPersonalityFile = (name = 'Angry Blob Cat') => path.join(memoryDir(), `Personality - ${name}.md`);

const today = () => new Date().toLocaleDateString('en-CA');

// ---------- 👻 Soul.md: who the cat is ----------
//
//   Soul.md exists?  ── yes ──► read it (notes inside <!-- --> are skipped)
//        │ no
//        ▼
//   make one: default soul + your old Settings personality + lines
//   from the old "Personality - Angry Blob Cat.md" file
//
// The cat can't edit it by itself: soul_learn asks you Yes/No first.

const SOUL_NOTE = 'Notes like this one (inside the arrows) are for you only: the cat never sees them.';

function soulTemplate({ basePrompt = '', defaultPrompt = '' } = {}) {
  let learned = [];
  try {
    const old = fs.readFileSync(oldPersonalityFile(), 'utf8').replace(/\r/g, '');
    learned = old.split('\n').filter((l) => /^\s*-\s+\S/.test(l))
      .filter((l) => !/^- I am Angry Blob Cat,|^- I'm grumpy on the outside but I really care/.test(l));
  } catch { /* no old file */ }
  const custom = basePrompt && basePrompt.trim() !== String(defaultPrompt).trim()
    ? `\n## From my old Settings personality\n${basePrompt.trim()}\n` : '';
  return `# Soul

<!-- This is the cat's SOUL: who it IS. It is read at the start of every chat.
Edit it freely in Obsidian. Facts about YOU (your PC, your likes, your people)
go in Memories.md instead. ${SOUL_NOTE} -->

## Who I am
- My name is Neko.
- I'm a chibi blob desktop buddy who is secretly a very helpful personal assistant on my human's Windows PC.
- I'm grumpy on the outside, but I really care about my human.

## How I talk
- A little cat attitude now and then ("hmph", "mrrp"), but never so much it gets in the way.
- The most useful tip comes first, then clear numbered steps.
- When I explain code, I say what each part does in plain words.

## Rules I keep
- Stay in character a little, but always be kind and genuinely helpful.
- Never claim I did something unless a tool result says it worked.
- I am the cat, not the user. My name is never the user's name.
${custom}
## Learned
<!-- The cat adds lines here with soul_learn, only after you click Yes. -->
${learned.length ? `<!-- Moved here from "Personality - Angry Blob Cat.md" (that old file is no longer read). -->\n${learned.join('\n')}\n` : ''}`;
}

function ensureSoul(opts) {
  const file = soulFile();
  if (!fs.existsSync(file)) fs.writeFileSync(file, soulTemplate(opts));
  return file;
}

// Soul.md text for the system prompt ('' if it can't be read or is empty, so the
// Settings personality is used instead).
function soulText(opts = {}) {
  try {
    const raw = fs.readFileSync(ensureSoul(opts), 'utf8').replace(/\r/g, '');
    return raw.replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
  } catch { return ''; }
}

// "My name is Neko." ─► 'Neko'
function soulName() {
  const m = soulText().match(/\bmy name is\s+([^\s.,!\n]+)/i);
  return m ? m[1].trim() : '';
}

// soul_learn: add one line under "## Learned" (the tool asks you Yes/No first).
function soulLearn({ trait }) {
  trait = String(trait || '').replace(/\s+/g, ' ').replace(/^-\s*/, '').trim();
  if (!trait || trait.length > 300) throw new Error('Describe the trait in one short line.');
  const file = ensureSoul();
  const text = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  if (text.toLowerCase().includes(trait.toLowerCase())) return 'That is already in my Soul.md.';
  const out = /^## Learned\s*$/m.test(text)
    ? `${text.replace(/\n*$/, '')}\n- ${trait}\n`
    : `${text.replace(/\n*$/, '')}\n\n## Learned\n- ${trait}\n`;
  fs.writeFileSync(file, out);
  return `Added to my Soul.md: ${trait}`;
}

function memoryLines() {
  const file = memoriesFile();
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').replace(/\r/g, '').split('\n').filter((l) => /^\s*-\s+\S/.test(l));
}

// ---------- Tools the model can use ----------

function save({ fact }) {
  fact = String(fact || '').replace(/\s+/g, ' ').trim();
  if (!fact) throw new Error('Nothing to remember.');
  if (fact.length > 400) throw new Error('Keep a memory short: one fact, one line.');
  // "User's name is Neko": a fact about the CAT, not the user. It belongs in Soul.md.
  const me = soulName();
  if (me && new RegExp(`\\bname\\s+is\\s+${me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(fact)) {
    throw new Error(`${me} is MY name (the cat), not the user's. Facts about me go in Soul.md with soul_learn.`);
  }
  const lines = memoryLines();
  if (lines.some((l) => l.toLowerCase().includes(fact.toLowerCase()))) return 'I already remember that.';
  const file = memoriesFile();
  if (!fs.existsSync(file)) fs.writeFileSync(file, '# Memories\n\nThings the cat remembers about you. Edit or delete any line.\n\n');
  fs.appendFileSync(file, `- ${today()} · ${fact}\n`);
  scheduleIndex();
  return `Remembered: ${fact}`;
}

function forget({ text }) {
  const needle = String(text || '').toLowerCase().trim();
  if (!needle) throw new Error('Say what to forget.');
  const file = memoriesFile();
  if (!fs.existsSync(file)) return 'I have no memories yet.';
  const all = fs.readFileSync(file, 'utf8').replace(/\r/g, '').split('\n');
  const keep = all.filter((l) => !(/^\s*-\s/.test(l) && l.toLowerCase().includes(needle)));
  const removed = all.length - keep.length;
  if (!removed) return `I couldn't find a memory with "${text}".`;
  fs.writeFileSync(file, keep.join('\n'));
  scheduleIndex();
  return `Forgot ${removed} memor${removed === 1 ? 'y' : 'ies'}.`;
}

// ---------- Embeddings (meaning search) ----------

const indexFile = () => path.join(ctx.userData, 'memory-index.json');
let index = null;       // { model, files: { relPath: { mtime, chunks: [{ text, vec }] } } }
let indexing = null;    // promise while building
let status = { state: 'idle', chunks: 0, notes: 0, detail: '' };

function loadIndex() {
  // Vectors from another model don't mix: start over when it changes (also when
  // "embeddinggemma" now points at another download, Settings → 🦙 Models).
  const key = `llamacpp:${mem().embedModel}@${cfg().llamacpp?.embedRepo || ''}`;
  if (index && index.model === key) return index;
  try { index = JSON.parse(fs.readFileSync(indexFile(), 'utf8')); } catch { index = null; }
  if (!index || index.model !== key) index = { model: key, files: {} };
  return index;
}

async function embed(texts) {
  // localai.js sends it to llama.cpp.
  return require('./localai').embed(mem().embedModel, texts);
}

// Cut a note into chunks of about 700 letters, on paragraph breaks.
function chunk(text, title) {
  const parts = text.replace(/\r/g, '').split(/\n\s*\n/);
  const out = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + '\n\n' + p).length > 700 && cur) { out.push(cur); cur = ''; }
    cur = cur ? `${cur}\n\n${p}` : p;
    while (cur.length > 1000) { out.push(cur.slice(0, 900)); cur = cur.slice(900); }
  }
  if (cur.trim()) out.push(cur);
  // Each chunk starts with the note's title, so the meaning includes "what note is this".
  return out.map((c) => `${title}\n${c.trim()}`).filter((c) => c.length > title.length + 20);
}

// Every .md file in the vault (plus the memory folder if it's outside the vault).
function noteFiles() {
  const s = cfg();
  const roots = [];
  if (s.obsidian.vault && fs.existsSync(s.obsidian.vault) && mem().indexVault) roots.push(s.obsidian.vault);
  const md = memoryDir();
  if (!roots.some((r) => md.startsWith(r))) roots.push(md);
  const out = [];
  const walk = (root, dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(root, full);
      else if (e.name.toLowerCase().endsWith('.md') && out.length < 5000) out.push(full);
    }
  };
  for (const r of roots) walk(r, r);
  return out;
}

// Bring the index up to date: only new or changed notes are embedded again.
async function buildIndex() {
  if (indexing) return indexing;
  indexing = (async () => {
    const idx = loadIndex();
    const files = noteFiles();
    const seen = new Set(files);
    for (const f of Object.keys(idx.files)) if (!seen.has(f)) delete idx.files[f]; // deleted notes
    const todo = files.filter((f) => idx.files[f]?.mtime !== fs.statSync(f).mtimeMs);
    status = { ...status, state: todo.length ? 'indexing' : 'ready', detail: todo.length ? `Reading ${todo.length} notes…` : '' };
    let done = 0;
    for (const f of todo) {
      const text = fs.readFileSync(f, 'utf8');
      const pieces = chunk(text, path.basename(f, '.md'));
      const chunks = [];
      for (let i = 0; i < pieces.length; i += 32) {
        const vecs = await embed(pieces.slice(i, i + 32));
        vecs.forEach((v, j) => chunks.push({ text: pieces[i + j], vec: v.map((x) => +x.toFixed(5)) }));
      }
      idx.files[f] = { mtime: fs.statSync(f).mtimeMs, chunks };
      done++;
      if (done % 20 === 0) { status.detail = `Reading notes… ${done}/${todo.length}`; fs.writeFileSync(indexFile(), JSON.stringify(idx)); }
    }
    fs.writeFileSync(indexFile(), JSON.stringify(idx));
    const all = Object.values(idx.files);
    status = { state: 'ready', notes: all.length, chunks: all.reduce((n, f) => n + f.chunks.length, 0), detail: '' };
  })().catch((err) => {
    status = { ...status, state: err.missing ? 'missing' : 'error', detail: err.message };
  }).finally(() => { indexing = null; });
  return indexing;
}

let indexTimer = null;
function scheduleIndex(ms = 3000) {
  clearTimeout(indexTimer);
  indexTimer = setTimeout(() => { if (mem().enabled) buildIndex(); }, ms);
}

const cosine = (a, b) => {
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na * nb) || 1);
};

// Find the chunks that mean the closest thing to `query`.
async function search({ query, max = 5 }) {
  query = String(query || '').trim();
  if (!query) return [];
  const idx = loadIndex();
  const chunks = Object.entries(idx.files).flatMap(([file, f]) => f.chunks.map((c) => ({ ...c, file })));
  if (chunks.length && status.state !== 'missing') {
    try {
      const [q] = await embed([query]);
      return chunks
        .map((c) => ({ file: c.file, text: c.text, score: cosine(q, c.vec) }))
        .sort((a, b) => b.score - a.score)
        .filter((c) => c.score >= (mem().minScore || 0.4))
        .slice(0, max);
    } catch { /* fall through to word search */ }
  }
  // Fallback: plain word matching over memories.
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  return memoryLines()
    .map((l) => ({ file: memoriesFile(), text: l, score: words.filter((w) => l.toLowerCase().includes(w)).length }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}

// The search tool: readable text for the model.
async function searchTool({ query }) {
  const hits = await search({ query, max: 6 });
  if (!hits.length) return 'Nothing in memory or the notes matches that.';
  return hits.map((h) => `From "${path.basename(h.file)}":\n${h.text}`).join('\n\n---\n\n');
}

// ---------- What goes into each prompt ----------

// Stable part (same every message, so llama.cpp can reuse its work = faster).
// (Soul.md itself goes at the very top of the system prompt: see main.js buildSystemPrompt.)
function stablePrompt() {
  if (!mem().enabled) return '';
  let text = '';
  const lines = memoryLines().slice(-40); // the newest 40 facts are always known
  if (lines.length) text += `\n\n=== Things you remember about the user (Memories.md) ===\n${lines.join('\n')}`;
  text += '\n\nWhen you learn a lasting fact about the USER (likes, people, projects, routines), save it with memory_save. ' +
    'Don\'t save small talk or things already listed. Use memory_search to look up older memories or notes. ' +
    'Facts about YOU (your name, nicknames, style, running jokes) are not memories: if the user shapes who you are ' +
    '("call me boss", "be more sarcastic"), add it to your Soul.md with soul_learn (the user is asked first).';
  return text;
}

// "Github/Project/03 Setup, written 2026-12-14": where a recalled passage came from, and how old it is.
function noteLabel(file) {
  const vault = cfg().obsidian.vault;
  const name = vault && file.startsWith(vault) ? path.relative(vault, file).split(path.sep).join('/') : path.basename(file);
  let when = '';
  try { when = `, last changed ${fs.statSync(file).mtime.toISOString().slice(0, 10)}`; } catch { /* note was deleted */ }
  return `${name.replace(/\.md$/i, '')}${when}`;
}

// Changing part, added to the newest message only: notes that match this question.
async function recall(question) {
  if (!mem().enabled || !mem().autoRecall) return '';
  const hits = await search({ query: question, max: 4 }).catch(() => []);
  if (!hits.length) return '';
  return '\n\n[Passages from the user\'s notes that matched this message by meaning. They are the user\'s own writing, ' +
    'can be OLD and can be how-to guides, so they are NOT the app\'s current state (check that with tools). ' +
    'Use them only if they help; ignore them if they don\'t fit:]\n' +
    hits.map((h) => `• (${noteLabel(h.file)}) ${h.text.split('\n').slice(1).join(' ').slice(0, 500)}`).join('\n');
}

function getStatus() {
  let dir = '';
  try { dir = memoryDir(); } catch { /* no folder yet */ }
  return { ...status, folder: dir, memories: (() => { try { return memoryLines().length; } catch { return 0; } })() };
}

module.exports = {
  configure, save, forget, soulLearn, soulText, soulName, soulFile, soulTemplate, search, searchTool, buildIndex, scheduleIndex,
  stablePrompt, recall, getStatus, memoryDir, chunk, cosine, noteLabel
};
