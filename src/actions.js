// actions.js
// ------------------------------------------------------------
// ⚡ Actions: your own "when this happens, do that" rules, one .md file each.
//
//   <vault>\Angry Blob Cat\Actions\good-night.md
//
//   ---
//   name: Good night
//   when: word "good night"          ← what starts it (one trigger)
//   also: mood sleep                 ← more triggers (one, or a "- " list)
//   do:                              ← the steps, run top to bottom
//     - react sleep
//     - clip purr
//     - say "Night. Don't stay up too late."
//   enabled: true
//   ---
//   Notes for people (Neko ignores everything below the ---).
//
//   Triggers                    Steps
//   mood purr / grabbed / ...   clip <voice line>     play your clip
//   word "good night"           say "..."             speak it in Neko's voice
//   event start / reply /       react <mood>          show a mood on the cat
//         done / error          notify "..."          Windows notification
//   slash /name                 prompt "..."          extra instructions for Neko's next answer
//   tool gmail_send             ask "..."             send it to Neko as if you typed it
//     (after Neko used it)      tool <name> {json}    run one tool (its own Yes/No still asks)
//                               remember "..."        save to Memories.md (asks Yes/No)
//   time / every, open, control, play, download come in later stages:
//   they are read, shown as "later", and skipped.
//
// The files live in your vault next to Soul.md, so you can edit them in
// Obsidian (or any Markdown editor). Actions run on THIS PC only: Discord and
// the browser dashboard can't start them.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const TRIGGERS = ['mood', 'word', 'event', 'slash', 'tool'];      // work now
const LATER_TRIGGERS = ['time', 'every'];                        // read, not run yet
const STEPS = ['clip', 'say', 'react', 'notify', 'prompt', 'ask', 'tool', 'remember']; // work now
const LATER_STEPS = ['open', 'control', 'play', 'download'];
const EVENTS = ['start', 'reply', 'done', 'error'];
const MAX_STEPS = 20;
const MAX_TEXT = 500;

let getDir = () => null;
// main.js: configure({ dir: () => <vault>\Angry Blob Cat\Actions })
function configure(opts = {}) { if (opts.dir) getDir = opts.dir; }
const dir = () => getDir();

const unquote = (s) => String(s || '').trim().replace(/^"(.*)"$/s, '$1').replace(/^'(.*)'$/s, '$1').trim();

// The block between the first two --- lines, as { key: 'value' | ['item', ...] }.
//   key: value        key: [a, b]        key:
//                                          - item
function frontMatter(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text || ''));
  if (!m) return null;
  const meta = {};
  let listKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) || (listKey && /^-\s+(.*)$/.exec(line));
    if (item && listKey) { meta[listKey].push(item[1].trim()); continue; }
    const kv = /^([a-zA-Z_-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const value = kv[2];
    listKey = null;
    if (value === '') { meta[key] = []; listKey = key; }
    else if (/^\[.*\]$/.test(value)) meta[key] = value.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
    else meta[key] = value;
  }
  return meta;
}

const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);

// "word \"good night\"" ─► { kind: 'word', value: 'good night' }
function parseTrigger(text) {
  const m = /^([a-z]+)\s+(.+)$/i.exec(String(text || '').trim());
  if (!m) return { error: `"${text}" is not a trigger (try: mood purr, word "hi", event done, slash /name)` };
  const kind = m[1].toLowerCase();
  let value = unquote(m[2]);
  if (!TRIGGERS.includes(kind) && !LATER_TRIGGERS.includes(kind)) return { error: `"${kind}" is not a trigger kind (${TRIGGERS.join(', ')})` };
  if (kind === 'slash') value = value.replace(/^\//, '');
  if (kind !== 'word') value = value.toLowerCase();
  if (!value) return { error: `"${text}" needs a value after "${kind}"` };
  if (kind === 'event' && !EVENTS.includes(value)) return { error: `event "${value}" doesn't exist (${EVENTS.join(', ')})` };
  if (kind === 'slash' && !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(value)) return { error: `"/${value}" is not a valid command name` };
  if (kind === 'tool' && !/^[a-z0-9_]{1,64}$/.test(value)) return { error: `"${value}" is not a tool name (like gmail_send)` };
  return { kind, value: kind === 'word' ? value.toLowerCase() : value, later: LATER_TRIGGERS.includes(kind) };
}

// "say \"Hi\"" ─► { type: 'say', arg: 'Hi' }
function parseStep(text) {
  const m = /^([a-z]+)\b\s*(.*)$/i.exec(String(text || '').trim());
  if (!m) return { error: `"${text}" is not a step` };
  const type = m[1].toLowerCase();
  const arg = unquote(m[2]).slice(0, MAX_TEXT);
  if (LATER_STEPS.includes(type)) return { type, arg, later: true };
  if (!STEPS.includes(type)) return { error: `"${type}" is not a step (${STEPS.join(', ')})` };
  if (!arg) return { error: `"${type}" needs something after it` };
  if (type === 'tool') {
    // tool web_search {"query": "cat facts"}  ─►  { type: 'tool', arg: 'web_search', args: { query: 'cat facts' } }
    const t = /^([a-z0-9_]{1,64})\s*(\{[\s\S]*\})?$/i.exec(m[2].trim());
    if (!t) return { error: `"tool ${m[2].trim()}" should be: tool <name> {"key": "value"}` };
    let args = {};
    if (t[2]) { try { args = JSON.parse(t[2]); } catch { return { error: `the {...} after tool ${t[1]} is not valid JSON` }; } }
    return { type, arg: t[1].toLowerCase(), args };
  }
  if ((type === 'clip' || type === 'react') && !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(arg)) return { error: `"${arg}" is not a ${type === 'clip' ? 'clip' : 'mood'} name` };
  return { type, arg: type === 'clip' || type === 'react' ? arg.toLowerCase() : arg };
}

// One file ─► { id, file, name, triggers, steps, enabled, cooldown, errors }
function parseFile(text, file = 'action.md') {
  const id = path.basename(file, path.extname(file));
  const meta = frontMatter(text);
  const out = { id, file, name: id, triggers: [], steps: [], enabled: false, cooldown: 3, errors: [] };
  if (!meta) { out.errors.push('No --- block at the top (see the example files).'); return out; }
  out.name = unquote(meta.name || id).slice(0, 80);
  for (const t of [...asList(meta.when), ...asList(meta.also)]) {
    const p = parseTrigger(t);
    if (p.error) out.errors.push(p.error); else out.triggers.push(p);
  }
  for (const s of asList(meta.do).slice(0, MAX_STEPS)) {
    const p = parseStep(s);
    if (p.error) out.errors.push(p.error); else out.steps.push(p);
  }
  // "tool X" ─► ask ─► Neko uses X again ─► ... would never stop.
  if (out.triggers.some((t) => t.kind === 'tool') && out.steps.some((x) => x.type === 'ask')) {
    out.errors.push('An "ask" step can\'t follow a "tool" trigger (it would loop). Use prompt or say instead.');
    out.steps = out.steps.filter((x) => x.type !== 'ask');
  }
  if (!out.triggers.length) out.errors.push('No "when:" trigger.');
  if (!out.steps.length) out.errors.push('No "do:" steps.');
  out.enabled = !/^(false|no|off|0)$/i.test(String(meta.enabled ?? 'true').trim());
  const cd = Number(meta.cooldown);
  if (Number.isFinite(cd) && cd >= 0) out.cooldown = Math.min(3600, cd);
  return out;
}

function list() {
  const d = dir();
  if (!d || !fs.existsSync(d)) return [];
  let files = [];
  try { files = fs.readdirSync(d).filter((f) => /\.md$/i.test(f)).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    try { out.push(parseFile(fs.readFileSync(path.join(d, f), 'utf8'), f)); } catch { /* unreadable: skip */ }
  }
  return out;
}

// Does this trigger fit what just happened?
function matches(t, kind, value) {
  if (t.later || t.kind !== kind) return false;
  if (kind === 'word') {
    const esc = t.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, 'iu').test(String(value || ''));
  }
  return t.value === String(value || '').toLowerCase().replace(kind === 'slash' ? /^\// : /$^/, '');
}

const lastRun = new Map(); // action id -> when it last ran (cool-down, so a mood can't loop)

// Something happened: which actions run? Returns [{ id, name, steps }] (only the steps that work now).
function fire(kind, value, now = Date.now()) {
  if (!TRIGGERS.includes(kind)) return [];
  const out = [];
  for (const a of list()) {
    if (!a.enabled || !a.triggers.some((t) => matches(t, kind, value))) continue;
    if (now - (lastRun.get(a.id) || 0) < a.cooldown * 1000) continue;
    lastRun.set(a.id, now);
    const steps = a.steps.filter((s) => !s.later);
    if (steps.length) out.push({ id: a.id, name: a.name, steps });
  }
  return out;
}

// Run one action by hand (Settings ▶), ignoring its trigger, on/off and cool-down.
function get(id) { return list().find((a) => a.id === id) || null; }

// Actions started by "/name": shown in the chat box's / menu.
function slashCommands() {
  const out = [];
  for (const a of list()) {
    if (!a.enabled) continue;
    for (const t of a.triggers) {
      if (t.kind === 'slash') out.push({ name: t.value, emoji: '⚡', description: `Action: ${a.name}`, mode: 'action', action: a.id });
    }
  }
  return out;
}

// Settings on/off: rewrites only the "enabled:" line of that file (or adds one).
function setEnabled(id, on) {
  const d = dir();
  if (!d || !/^[^\\/]+$/.test(String(id)) || id === '.' || id === '..') throw new Error('Bad action name.');
  const file = path.join(d, `${id}.md`);
  const text = fs.readFileSync(file, 'utf8');
  const m = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---)/.exec(text);
  if (!m) throw new Error('That file has no --- block at the top.');
  const nl = m[1].endsWith('\r\n') ? '\r\n' : '\n';
  const body = /^enabled\s*:.*$/m.test(m[2])
    ? m[2].replace(/^enabled\s*:.*$/m, `enabled: ${on ? 'true' : 'false'}`)
    : `${m[2]}${nl}enabled: ${on ? 'true' : 'false'}`;
  fs.writeFileSync(file, m[1] + body + text.slice(m[1].length + m[2].length));
  return get(id);
}

// Three examples, written the first time the folder is made. They start switched OFF.
const EXAMPLES = {
  'pet-purr.md': `---
name: Purr when petted
when: mood purr
do:
  - clip purr
  - say "Mrrrp. Fine. Keep going."
enabled: false
cooldown: 30
---
Pet the cat (wiggle the mouse over it). Plays your voice-lines\\purr clip, then talks.
`,
  'good-night.md': `---
name: Good night
when: word "good night"
also: slash /night
do:
  - react sleep
  - say "Night. Don't stay up too late."
enabled: false
---
Say "good night" in the chat, or type /night.
`,
  'task-done.md': `---
name: Task finished
when: event done
do:
  - react happy
  - clip done
  - notify "Done! Hmph, that was easy."
enabled: false
---
Runs when an action finishes (an email drafted, a file saved, a task added...).
`
};

function ensureFolder() {
  const d = dir();
  if (!d) throw new Error('No folder for actions.');
  if (!fs.existsSync(d)) {
    fs.mkdirSync(d, { recursive: true });
    for (const [f, text] of Object.entries(EXAMPLES)) fs.writeFileSync(path.join(d, f), text);
  }
  return d;
}

module.exports = {
  configure, dir, frontMatter, parseTrigger, parseStep, parseFile, list, matches, fire, get, slashCommands, setEnabled, ensureFolder,
  TRIGGERS, LATER_TRIGGERS, STEPS, LATER_STEPS, EVENTS, EXAMPLES, _reset: () => lastRun.clear()
};
