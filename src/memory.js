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
const { stripComments } = require('./htmltext');
const facts = require('./memfacts');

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

// 🐱 Voice lines: what each of your clips (voice-lines\<name>\) means, so the cat
// knows WHEN to use *mrrp*. One "- name: when to use it" line per clip.
const VOICE_LINES_SECTION = `## Voice lines
<!-- One line per sound clip in the voice-lines folder: "- name: when I use it".
     Example: - mrrp: when I agree grudgingly. Clips with no line here can still be used. -->
`;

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
- I'm a chibi blob desktop buddy who is secretly a very helpful personal assistant on my human's ${process.platform === 'linux' ? 'Linux' : 'Windows'} PC.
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
${VOICE_LINES_SECTION}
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
    return stripComments(raw).replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
  } catch { return ''; }
}

// "## Voice lines" in Soul.md ─► { mrrp: 'when I agree grudgingly', ... }
function soulVoiceLines(text = soulText()) {
  const m = String(text || '').replace(/\r/g, '').match(/^##\s*voice lines\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im);
  if (!m) return {};
  const out = {};
  for (const line of stripComments(m[1]).split('\n')) {
    const l = line.match(/^\s*[-*]\s*\*{0,2}`?\*?([a-z0-9][a-z0-9_-]{0,31})\*?`?\*{0,2}\s*[:=–—-]\s*(.+)$/i);
    if (l) out[l[1].toLowerCase()] = l[2].trim().slice(0, 200);
  }
  return out;
}

// Adds an empty "## Voice lines" section to Soul.md if it has none (you pressed
// "✏️ Describe clips in Soul.md"). Goes before "## Learned" so soul_learn still appends at the end.
function ensureSoulVoiceLines(opts) {
  const file = ensureSoul(opts);
  const raw = fs.readFileSync(file, 'utf8');
  if (/^##\s*voice lines\s*$/im.test(raw)) return file;
  const nl = raw.includes('\r\n') ? '\r\n' : '\n';
  const section = VOICE_LINES_SECTION.replace(/\n/g, nl);
  const at = raw.search(/^##\s*Learned\s*$/im);
  const next = at >= 0 ? raw.slice(0, at) + section + nl + raw.slice(at) : raw.replace(/\s*$/, '') + nl + nl + section;
  fs.writeFileSync(file, next);
  return file;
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
  // "User's name is Neko" or "Neko is grumpy": about the CAT, not the user. That belongs in Soul.md.
  const me = soulName();
  const mixup = facts.aboutCat(fact, me);
  if (mixup === 'name') throw new Error(`${me} is MY name (the cat), not the user's. Facts about me go in Soul.md with soul_learn.`);
  if (mixup === 'cat') {
    throw new Error(`${me} is me (the cat), and this list is about the user. Facts about me go in Soul.md with soul_learn. ` +
      `If you mean another ${me}, say whose it is first, like "The user's dog ${me} ...".`);
  }
  const lines = memoryLines();
  if (lines.some((l) => facts.sameFact(l, fact))) return 'I already remember that.';
  const file = memoriesFile();
  if (!fs.existsSync(file)) fs.writeFileSync(file, '# Memories\n\nThings the cat remembers about you. Edit or delete any line.\n\n');
  fs.appendFileSync(file, `- ${today()} · ${fact}\n`);
  scheduleIndex();
  // ⚠️ Disagrees with an older fact? Both stay in the file; the user decides which one is right.
  const line = `- ${today()} · ${fact}`;
  const others = [...new Set(facts.conflicts([...lines, line]).filter((g) => g.includes(line)).flat())].filter((l) => l !== line);
  if (!others.length) return `Remembered: ${fact}`;
  return `Remembered: ${fact}\n⚠️ This disagrees with what I already had:\n${others.join('\n')}\n` +
    'I kept them all and changed nothing. Ask the user which one is right.';
}

// Facts that disagree, for the system prompt, so an old one is never used as if it were certain.
function conflictNote() {
  const groups = facts.conflicts(memoryLines());
  if (!groups.length) return '';
  return '\n\n=== ⚠️ Memories that disagree ===\n' +
    groups.slice(-5).map((g) => g.slice(-4).map((l) => `"${facts.bare(l)}"`).join(' ✗ ')).join('\n') +
    '\nDon\'t guess which one is right, and don\'t treat the newest as right. If it matters for the answer, ask the user. When they tell you, ' +
    'call memory_forget with the full text of the wrong one (they are asked Yes/No).';
}

// The memory lines that contain this text (what "forget" would remove).
function matchingMemories(text) {
  const needle = String(text || '').toLowerCase().trim();
  if (!needle) throw new Error('Say what to forget.');
  const lines = memoryLines();
  // The full text of one fact means only that fact: "likes tea" must not take "dislikes tea" with it.
  const exact = lines.filter((l) => facts.sameFact(l, needle));
  return exact.length ? exact : lines.filter((l) => l.toLowerCase().includes(needle));
}
// Before the Yes/No pop-up: is there anything to forget?
function checkForget({ text }) {
  if (!matchingMemories(text).length) throw new Error(`I couldn't find a memory with "${text}".`);
}
// The pop-up shows every line that would go, so a short word can't quietly wipe half the list.
function forgetPreview({ text }) {
  const lines = matchingMemories(text);
  const shown = lines.slice(0, 12).map((l) => (l.length > 160 ? `${l.slice(0, 157)}…` : l)).join('\n');
  return `🧠 Forget ${lines.length === 1 ? 'this memory' : `these ${lines.length} memories`}?\n\n${shown}` +
    (lines.length > 12 ? `\n… and ${lines.length - 12} more` : '');
}

function forget({ text }) {
  const going = new Set(matchingMemories(text)); // the same lines the pop-up showed
  const file = memoriesFile();
  if (!fs.existsSync(file)) return 'I have no memories yet.';
  const all = fs.readFileSync(file, 'utf8').replace(/\r/g, '').split('\n');
  const keep = all.filter((l) => !going.has(l));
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
      // 📘 Skills are instructions, not facts. src/skills.js decides which ones Neko may read.
      if (full === path.join(md, 'Skills')) continue;
      // 👻 Who the cat is. Already in every prompt, and found notes are introduced as the USER's writing.
      if (dir === md && /^(Soul|Personality - .*)\.md$/i.test(e.name)) continue;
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

// ---------- 🖼️ Pictures kept in memory ----------
//
//   you send a picture ──► chat copy in <app data>/attachments  (deleted after 30 days,
//        │                                                       and no tool can browse it)
//        │ "remember this picture"
//        ▼
//   memory_save_image ──► copy in <memory folder>/Pictures/2026-12-17 black cat peeking img_d9598512.png
//                         + a line in Memories.md:  - 2026-12-17 · 🖼️ Picture img_d9598512: black cat… (Pictures/….png)
//        │                  (so memory_search and auto-recall find it by meaning)
//        ▼
//   "show me that picture" ──► memory_show_image ──► the picture card in the chat (Open / Folder / Copy)
//
// ctx.getImage(ref) → an attachment { id, name, path, kind } ("last" = the newest one)
// ctx.showPicture(file, caption) → shows it in the chat; returns an id draw_image can start from

const IMAGE_FILE = /\.(png|jpe?g|webp|gif|bmp)$/i;
function picturesDir() {
  const dir = path.join(memoryDir(), 'Pictures');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function keptPictures() {
  try {
    return fs.readdirSync(picturesDir()).filter((f) => IMAGE_FILE.test(f))
      .map((f) => ({ file: path.join(picturesDir(), f), name: f, time: fs.statSync(path.join(picturesDir(), f)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
  } catch { return []; }
}
// Is this file one of the kept pictures? (The chat's Open / Folder / Copy buttons may use it.)
function isKeptPicture(file) {
  try {
    const rel = path.relative(path.resolve(picturesDir()), path.resolve(String(file)));
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && IMAGE_FILE.test(String(file));
  } catch { return false; }
}

function saveImage({ image = 'last', about }) {
  about = String(about || '').replace(/\s+/g, ' ').trim();
  if (!about) throw new Error('Say what the picture shows (about), so I can find it again later.');
  if (about.length > 300) about = about.slice(0, 300);
  const a = ctx.getImage?.(String(image || 'last').trim());
  if (!a || a.kind !== 'image' || !fs.existsSync(a.path)) {
    throw new Error(`I can't find the picture "${image}". Use the id from the [Attached picture: … id img_…] line, or "last".`);
  }
  const already = keptPictures().find((p) => p.name.includes(a.id));
  const slug = about.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 8).join(' ') || 'picture';
  const name = already ? already.name : `${today()} ${slug} ${a.id}${path.extname(a.path).toLowerCase() || '.png'}`;
  if (!already) fs.copyFileSync(a.path, path.join(picturesDir(), name));
  const line = `🖼️ Picture ${a.id}: ${about} (file: Pictures/${name})`;
  const lines = memoryLines();
  if (!lines.some((l) => l.includes(`Picture ${a.id}:`))) {
    const file = memoriesFile();
    if (!fs.existsSync(file)) fs.writeFileSync(file, '# Memories\n\nThings the cat remembers about you. Edit or delete any line.\n\n');
    fs.appendFileSync(file, `- ${today()} · ${line}\n`);
    scheduleIndex();
  }
  return `Kept the picture for good as ${path.join(picturesDir(), name)} and remembered: ${about}. ` +
    `To show it later, call memory_show_image with "${a.id}" or words about it.`;
}

// Find a kept picture by id, file name or words; or a recent chat picture by id.
function findPicture(query) {
  const q = String(query || '').trim();
  const kept = keptPictures();
  if (!q || /^(last|latest|newest|recent)$/i.test(q)) return kept[0] ? { ...kept[0] } : null;
  const id = /\b(?:img|file)_[0-9a-f]{4,}\b/i.exec(q)?.[0];
  if (id) {
    const hit = kept.find((p) => p.name.includes(id));
    if (hit) return hit;
    const a = ctx.getImage?.(id);
    if (a?.kind === 'image' && fs.existsSync(a.path)) return { file: a.path, name: a.name, chatCopy: true };
  }
  // Words: score file names and the 🖼️ lines in Memories.md.
  const words = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !['the', 'and', 'picture', 'image', 'photo', 'that', 'this', 'with'].includes(w));
  const about = {};
  for (const l of memoryLines()) {
    const m = /Picture (\S+): (.*) \(file: Pictures\/(.+)\)\s*$/.exec(l);
    if (m) about[m[3]] = m[2];
  }
  const scored = kept.map((p) => {
    const text = `${p.name} ${about[p.name] || ''}`.toLowerCase();
    return { ...p, score: words.filter((w) => text.includes(w)).length };
  }).filter((p) => p.score > 0).sort((a, b) => b.score - a.score || b.time - a.time);
  return scored[0] || null;
}

function showImage({ image }) {
  const hit = findPicture(image);
  if (!hit) {
    const kept = keptPictures().slice(0, 15).map((p) => `- ${p.name}`);
    return `No kept picture matches "${image}". ` + (kept.length
      ? `Kept pictures (newest first):\n${kept.join('\n')}\nCall memory_show_image again with one of these names.`
      : 'No pictures are kept yet: the user can send one and ask you to remember it (memory_save_image).');
  }
  const id = ctx.showPicture?.(hit.file, hit.name);
  return `Showing ${hit.name} in the chat (with Open / Folder / Copy buttons).` +
    (hit.chatCopy ? ' It is only a chat copy (deleted after 30 days): offer to keep it with memory_save_image.' : '') +
    (id ? ` To change it with draw_image, use from_image="${id}".` : '') +
    ' Reply with ONE short line; do not paste the file path.';
}

// ---------- What goes into each prompt ----------

// Stable part (same every message, so llama.cpp can reuse its work = faster).
// (Soul.md itself goes at the very top of the system prompt: see main.js buildSystemPrompt.)
function stablePrompt() {
  if (!mem().enabled) return '';
  let text = '';
  const lines = memoryLines().slice(-40); // the newest 40 facts are always known
  if (lines.length) text += `\n\n=== Things you remember about the user (Memories.md) ===\n${lines.join('\n')}`;
  text += conflictNote();
  text += '\n\nWhen you learn a lasting fact about the USER (likes, people, projects, routines), save it with memory_save. ' +
    'Don\'t save small talk or things already listed. Use memory_search to look up older memories or notes. ' +
    'Facts about YOU (your name, nicknames, style, running jokes) are not memories: if the user shapes who you are ' +
    '("call me boss", "be more sarcastic"), add it to your Soul.md with soul_learn (the user is asked first). ' +
    'Pictures: when the user asks you to remember, keep or save a picture they sent, call memory_save_image (a chat picture is ' +
    'otherwise deleted after 30 days). To show a remembered picture again, call memory_show_image (an id like img_1a2b, or words about it).';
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
  configure, noteFiles, save, forget, checkForget, forgetPreview, soulLearn, soulText, soulName, soulFile, soulTemplate, soulVoiceLines, ensureSoulVoiceLines, search, searchTool, buildIndex, scheduleIndex,
  stablePrompt, recall, getStatus, memoryDir, chunk, cosine, noteLabel,
  saveImage, showImage, findPicture, isKeptPicture, picturesDir
};
