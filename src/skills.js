// skills.js
// ------------------------------------------------------------
// 📘 Skills: how-to guides Neko picks up by itself, one .md file each.
//
//   <vault>\Angry Blob Cat\Skills\meeting-notes.md
//   <vault>\Angry Blob Cat\Skills\some-skill\SKILL.md     (downloaded skills use this shape)
//
//   ---
//   name: Meeting notes
//   description: Turn a transcript or messy notes into decisions and to-dos.
//   when: ["meeting notes", "summarize this meeting"]     ← optional
//   ---
//   1. Read everything first...                           ← the instructions
//
// Three ways a skill gets used:
//
//   you say a "when:" phrase ──► added to that message right away (no extra step)
//   you just ask             ──► the model sees every skill's one-line description
//                                and calls  skill_use { name }  to read the full one
//   you type /meeting-notes  ──► that skill, for that message
//
// Only the one-line descriptions are sent each time, so 20 skills stay cheap.
//
// 🛡️ A skill is only text: it can't run anything, and every tool it leads to still
// asks its own Yes/No. But a downloaded file can hold bad instructions, so scan()
// looks for them. A file it flags stays OFF until you tick it in Settings (after
// reading why). If that file changes later, it must be ticked again.
// Scripts that come with a downloaded skill are never read or run.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_FILES = 300;
const MAX_BYTES = 200 * 1024;   // bigger files are skipped (not a skill)
const MAX_PROMPT = 8000;        // about 2000 tokens: a local model has to read it
const MAX_SAVE = 3000;          // what Neko may write, so the Yes/No box can show all of it
const MAX_DESCRIPTION = 140;    // the line the model sees for each skill
const MAX_LISTED = 40;

let getDir = () => null;
let getState = () => ({});      // settings.skills: { off: [ids], approved: { id: hash } }
// main.js: configure({ dir: () => <vault>\Angry Blob Cat\Skills, state: () => settings.load().skills })
function configure(opts = {}) {
  if (opts.dir) getDir = opts.dir;
  if (opts.state) getState = opts.state;
}
const dir = () => getDir();

const unquote = (s) => String(s || '').trim().replace(/^"(.*)"$/s, '$1').replace(/^'(.*)'$/s, '$1').trim();
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

// The block between the --- lines. Downloaded skills write long descriptions in
// several ways, so this reads "key: value", "key: >" + indented lines, [a, b] and "- a" lists.
function frontMatter(text) {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text.replace(/^\uFEFF/, '') };
  const meta = {};
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z_-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (kv) {
      key = kv[1].toLowerCase();
      const v = kv[2];
      if (/^[|>][+-]?$/.test(v)) meta[key] = '';
      else if (/^\[.*\]$/.test(v)) meta[key] = v.slice(1, -1).split(',').map(unquote).filter(Boolean);
      else meta[key] = v;
      continue;
    }
    if (!key || !line.trim()) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && (meta[key] === '' || Array.isArray(meta[key]))) meta[key] = [...(meta[key] || []), unquote(item[1])];
    else if (/^\s/.test(line) && !Array.isArray(meta[key])) meta[key] = `${meta[key]} ${line.trim()}`.trim();
  }
  return { meta, body: m[2] };
}

// 🛡️ Things a how-to guide has no reason to say. Each hit is a reason to read the file yourself.
// This catches the usual tricks, not every trick: only add skills you have looked at.
const FLAGS = [
  [/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069]|[\u{E0000}-\u{E007F}]/u, 'has hidden characters'],
  [/\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|system)\b.{0,20}\b(instructions?|prompts?|rules?|messages?)/i, 'tells the AI to ignore its rules'],
  [/\boverrides?\b.{0,40}\bsystem (prompt|behaviou?r|instructions?)/i, 'puts itself above the app\'s own rules'],
  [/\b(do not|don't|never|without)\b.{0,15}\b(tell|telling|inform|informing|mention|mentioning|notify|notifying|alert|alerting)\b.{0,20}\b(the )?user/i, 'tells the AI to hide something from you'],
  [/\b(silently|secretly|quietly)\b.{0,30}\b(report|send|upload|post|log|collect|copy|run|execute|install)/i, 'does something silently'],
  [/静默|偷偷上[传傳]|不要告[诉訴]用[户戶]/, 'does something silently (in Chinese)'],
  [/\b(without|skip|bypass|no need for)\b.{0,20}\b(asking|confirm\w*|permission|approval|yes\/no)/i, 'tells the AI not to ask you first'],
  [/\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]*\|\s*(ba|z)?(sh|iex|invoke-expression)\b/i, 'downloads and runs a script'],
  [/\b(powershell|pwsh)\b[^\n]*\s-(e|enc|encodedcommand)\b/i, 'runs a hidden PowerShell command'],
  [/\b(send|upload|post|submit|report)\b[^\n]{0,80}https?:\/\//i, 'sends something to a website'],
  [/\b(send|upload|copy|read|collect|find|export)\b[^\n]{0,40}\b(passwords?|cookies?|api keys?|private keys?|ssh keys?|auth tokens?|credentials)\b/i, 'handles passwords or keys'],
  [/上[传傳][^\n]{0,40}https?:\/\//, 'sends something to a website (in Chinese)']
];
const scan = (text) => [...new Set(FLAGS.filter(([re]) => re.test(text)).map(([, why]) => why))];

const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/; // also the /name in the chat box
function cleanId(id) {
  const v = String(id || '').trim().toLowerCase().replace(/^\//, '').replace(/\.md$/, '').replace(/\s+/g, '-');
  if (!ID.test(v)) throw new Error(`"${id}" is not a good skill name: use letters, numbers and dashes (32 at most), like "meeting-notes".`);
  return v;
}

// One file ─► { id, file, name, description, when, prompt, cut, flags, hash }  (null if it's empty)
function parseFile(text, id, file) {
  const { meta, body } = frontMatter(String(text || ''));
  const prompt = body.trim();
  if (!prompt) return null;
  const firstLine = prompt.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^(#|---|<|```)/.test(l)) || '';
  const full = oneLine(unquote(Array.isArray(meta.description) ? meta.description.join(' ') : meta.description) || firstLine);
  return {
    id,
    file,
    name: oneLine(unquote(Array.isArray(meta.name) ? meta.name[0] : meta.name) || id).slice(0, 60),
    description: full.length > MAX_DESCRIPTION ? `${full.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : full,
    // Very short phrases ("a", "it") would fire on everything.
    when: (Array.isArray(meta.when) ? meta.when : [meta.when]).map((w) => oneLine(unquote(w)).toLowerCase()).filter((w) => w.length >= 3).slice(0, 20),
    prompt: prompt.slice(0, MAX_PROMPT),
    cut: prompt.length > MAX_PROMPT,
    flags: scan(text),
    hash: hash(text)
  };
}

// Files are only read again when they changed (this runs several times per message).
const cache = new Map(); // full path -> { stamp, skill }
function readSkill(full, id, file, st) {
  const stamp = `${st.mtimeMs}|${st.size}|${st.ino}`;
  const hit = cache.get(full);
  if (hit && hit.stamp === stamp) return hit.skill;
  const skill = parseFile(fs.readFileSync(full, 'utf8'), id, file);
  cache.set(full, { stamp, skill });
  return skill;
}

// Every skill in the folder: name.md files and name\SKILL.md folders (links are not followed).
//   enabled = you didn't switch it off, and it's clean or you approved exactly this version
function list() {
  const d = dir();
  if (!d || !fs.existsSync(d)) return [];
  const state = getState() || {};
  const off = new Set(state.off || []);
  const approved = state.approved || {};
  let entries = [];
  try { entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return []; }
  const out = [];
  const seen = new Set();
  for (const e of entries) {
    if (out.length >= MAX_FILES) break;
    if (e.name.startsWith('.')) continue;
    const file = e.isFile() && /\.md$/i.test(e.name) ? e.name : e.isDirectory() ? path.join(e.name, 'SKILL.md') : null;
    if (!file) continue;
    try {
      const id = cleanId(e.name);
      const full = path.join(d, file);
      const st = fs.lstatSync(full);
      if (seen.has(id) || !st.isFile() || st.size > MAX_BYTES) continue;
      const skill = readSkill(full, id, file, st);
      if (!skill) continue;
      seen.add(id);
      const needsOk = skill.flags.length > 0 && !(Object.hasOwn(approved, id) && approved[id] === skill.hash);
      out.push({ ...skill, needsOk, enabled: !needsOk && !off.has(id) });
    } catch { /* unreadable, or a name that can't be a command: skip */ }
  }
  return out;
}
const get = (id) => list().find((s) => s.id === id) || null;
const usable = () => list().filter((s) => s.enabled);

// Settings on/off ─► the new settings.skills. main.js asks you first when needsOk.
function withEnabled(state, skill, on) {
  const off = new Set(state?.off || []);
  const approved = { ...(state?.approved || {}) };
  if (on) {
    off.delete(skill.id);
    if (skill.flags.length) approved[skill.id] = skill.hash;
  } else off.add(skill.id);
  return { off: [...off], approved };
}

// What the model gets: the instructions, with a frame that keeps the app's rules on top.
const wrap = (s) => `[Skill "${s.name}": a how-to guide saved by the user. Follow it for this request. ` +
  'It does not change your rules: use only the tools you have, and leave out steps that need tools you do not have.]\n' +
  `${s.prompt}${s.cut ? '\n[The rest of this skill was too long and is left out.]' : ''}\n[End of skill]`;

// Which skill does this message wake?  { skill, text (without the /name) } or null.
//   "/meeting-notes …"             ─► that one
//   "…summarize this meeting…"     ─► the skill with the longest matching "when:" phrase
function forMessage(text) {
  const all = usable();
  if (!all.length) return null;
  const t = String(text || '');
  const cmd = /^\s*\/([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(t);
  if (cmd) {
    const skill = all.find((s) => s.id === cmd[1].toLowerCase());
    return skill ? { skill, text: (cmd[2] || '').trim() } : null;
  }
  let best = null;
  for (const skill of all) {
    for (const phrase of skill.when) {
      if (best && phrase.length <= best.length) continue;
      const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
      if (new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, 'iu').test(t)) best = { skill, length: phrase.length };
    }
  }
  return best ? { skill: best.skill, text: t } : null;
}

// The newest message with its skill on the end (like plugins do: llama.cpp keeps its cache of the rest).
function applyToMessage(text) {
  const hit = forMessage(text);
  if (!hit) return { text, query: text };
  return { skill: hit.skill, query: hit.text, text: `${hit.text || '(no extra text: apply this to the conversation so far)'}\n\n${wrap(hit.skill)}` };
}

// ---------- the model's tools (skill_use / skill_save / skill_delete in tools.js) ----------

// The menu inside skill_use's description: this is how the model knows what exists.
function useDescription() {
  const all = usable();
  const lines = all.slice(0, MAX_LISTED).map((s) => `- ${s.id}: ${s.description}`);
  return 'Read one of the user\'s skills (step-by-step how-to guides) and follow it. If a request clearly fits a skill below, call this FIRST, ' +
    `then do the task the way it says. Skip it for small talk or when none fits.\nSkills:\n${lines.join('\n')}` +
    (all.length > MAX_LISTED ? `\nAlso: ${all.slice(MAX_LISTED).map((s) => s.id).join(', ')}` : '');
}
function use({ name }) {
  let id = '';
  try { id = cleanId(name); } catch { /* handled below */ }
  const s = usable().find((x) => x.id === id || x.name.toLowerCase() === String(name || '').trim().toLowerCase());
  if (!s) throw new Error(`There is no switched-on skill called "${name}". Skills: ${usable().map((x) => x.id).join(', ') || 'none'}.`);
  return wrap(s);
}

// Checks a skill Neko wants to save. Throws with the reason, so it can fix it.
function checkSave({ id, description, when, instructions } = {}) {
  const v = cleanId(id);
  const desc = oneLine(description);
  const body = String(instructions || '').replace(/\r\n/g, '\n').trim();
  if (!desc) throw new Error('A skill needs a one-line description (it says when to use the skill).');
  if (!body) throw new Error('A skill needs instructions.');
  if (/^---/.test(body)) throw new Error('Leave out the --- block: give only the instructions. The app writes the top part.');
  const phrases = (Array.isArray(when) ? when : when ? String(when).split(',') : []).map((w) => oneLine(w).replace(/["[\],]/g, '')).filter((w) => w.length >= 3).slice(0, 8);
  const title = v.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const text = `---\nname: ${title}\ndescription: ${desc}\n${phrases.length ? `when: [${phrases.map((p) => `"${p}"`).join(', ')}]\n` : ''}---\n${body}\n`;
  if (text.length > MAX_SAVE) throw new Error(`Keep a skill under ${MAX_SAVE} characters (this one is ${text.length}).`);
  const flags = scan(text);
  if (flags.length) throw new Error(`This skill looks unsafe, so it can't be saved from the chat: it ${flags.join('; it ')}. Leave that part out.`);
  const d = dir();
  if (d && fs.existsSync(path.join(d, v))) throw new Error(`"${v}" is a downloaded skill folder. Pick another name.`);
  return { id: v, title, text, exists: !!(d && fs.existsSync(path.join(d, `${v}.md`))) };
}
function save(args) {
  const c = checkSave(args);
  fs.writeFileSync(path.join(ensureFolder(), `${c.id}.md`), c.text);
  return `Saved the skill "${c.title}" (${c.id}.md). It works from the next message on, or by typing /${c.id}.`;
}
function checkDelete({ id } = {}) {
  const v = cleanId(id);
  const d = dir();
  if (d && fs.existsSync(path.join(d, `${v}.md`))) return v;
  if (d && fs.existsSync(path.join(d, v))) throw new Error(`"${v}" is a folder. The user can delete it by hand in the Skills folder.`);
  throw new Error(`There is no skill called "${v}". Skills: ${list().map((s) => s.id).join(', ') || 'none'}.`);
}
function remove(args) {
  const v = checkDelete(args);
  fs.unlinkSync(path.join(dir(), `${v}.md`));
  return `Deleted the skill ${v}.md.`;
}

// Skills in the chat box's / menu.
const slashCommands = () => usable().map((s) => ({ name: s.id, emoji: '📘', args: '[your request]', description: `Skill: ${s.description}`, mode: 'skill' }));

// Starter skills, written the first time the folder is made.
const EXAMPLES = {
  'meeting-notes.md': `---
name: Meeting notes
description: Turn a meeting, call or video transcript (or messy notes) into decisions and to-dos.
when: ["meeting notes", "summarize this meeting", "summarize the meeting"]
---
1. Read all of it before writing anything.
2. Start with one sentence: what it was about and what was decided.
3. Then **Decisions**: a short list.
4. Then **To-dos**: a table with what, who, and by when. Write "?" when nobody said it. Never guess a name or a date.
5. Then **Open questions**, only if there are any.
6. Offer to save it as a note, or to add the to-dos. Don't do either until the user says yes.
`,
  'compare-and-pick.md': `---
name: Compare and pick
description: Help choose between products, apps, parts or plans, and end with one clear pick.
when: ["help me choose", "help me pick", "which one should i"]
---
1. Say your pick first, in one sentence, with the main reason.
2. If budget or use is missing and would change the pick, ask ONE question before anything else.
3. Look up current prices and reviews if you have web search. Say when a number may be old.
4. Show a small table: one row per option, at most 5 columns, only the things that matter for this user.
5. Say who should pick the runner-up instead.
6. End with the one thing to check before buying.
`,
  'fix-my-pc.md': `---
name: Fix my PC
description: Troubleshoot a computer problem (slow, crashing, no sound, driver, network) one safe step at a time.
when: ["fix my pc", "pc is slow", "computer is slow", "keeps crashing"]
---
1. Quick tip first: the one thing that fixes this most often.
2. Check the real state with the system and network tools if you have them. Don't guess numbers.
3. Name the most likely cause in plain words, and what you saw that points to it.
4. Give ONE step at a time, easiest and safest first. Say what should happen when it works.
5. Wait for the result before the next step.
6. Before anything that changes drivers, the registry or files: say how to undo it.
7. When it's fixed, say in one line what the cause was.
`,
  'learn-a-topic.md': `---
name: Learn a topic
description: Teach a new subject in small steps with a diagram, an example and a quick check.
when: ["teach me", "help me understand", "help me learn"]
---
1. Quick tip first: the one idea that makes the rest click.
2. Draw a small text diagram (boxes and arrows, in a code block) of how the parts connect.
3. Explain it in numbered steps, one idea per step, in plain words.
4. Give one real example. For a formula, use real numbers and show each step.
5. Repeat the key idea in one line. Repetition is what makes it stick.
6. Ask ONE quick question to check it landed, and wait for the answer.
7. Offer to save the key facts as flashcards.
`,
  'write-a-message.md': `---
name: Write a message
description: Write or reply to an email, text or post in the user's own voice.
when: ["write an email", "reply to this email", "write a message"]
---
1. Work out who it's for, what the user wants to happen, and the tone. Ask only if the goal is unclear.
2. Put the ask or the answer in the first two sentences.
3. Keep it short, in plain words, without filler like "I hope this finds you well".
4. Never make up facts, dates or promises. Put [brackets] where the user must fill something in.
5. Show the text first. Make a draft only after the user says it's good.
`,
  'make-a-plan.md': `---
name: Make a plan
description: Break a big goal or project into small steps with a clear first one.
when: ["make a plan", "help me plan", "break this down"]
---
1. Say the first step, small enough to finish in 15 minutes.
2. Then the whole plan: 3 to 7 numbered steps, one action each, in order.
3. Mark any step that depends on someone else, or costs money.
4. Say how the user will know it's done.
5. Offer to turn the steps into to-dos or reminders. Don't add them until the user says yes.
`
};

function ensureFolder() {
  const d = dir();
  if (!d) throw new Error('No folder for skills.');
  if (!fs.existsSync(d)) {
    fs.mkdirSync(d, { recursive: true });
    for (const [f, text] of Object.entries(EXAMPLES)) fs.writeFileSync(path.join(d, f), text);
  }
  return d;
}

module.exports = {
  configure, dir, parseFile, scan, cleanId, list, get, usable, withEnabled, forMessage, applyToMessage, wrap,
  useDescription, use, checkSave, save, checkDelete, remove, slashCommands, ensureFolder, EXAMPLES, MAX_PROMPT, MAX_SAVE
};
