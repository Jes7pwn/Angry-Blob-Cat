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
//   time 08:00 [weekdays]       (time = once a day; every 30m / 2h / 1h30m = repeating;
//   every 2h                     both only while the app runs, see due())
//   Apps and music:
//     open Discord                 open an app (Desk service)
//     open "MSI Afterburner" admin as administrator: only names in the file's
//                                  allow-admin: ["MSI Afterburner"] list, Yes/No + Windows UAC
//     control Notepad "type hi"    hand a task to Computer control (its own rules + Stop)
//     play local "lofi"            songs from your own music folder (🎶 My music)
//     download music <https link>  save the audio into <music folder>\Downloads (Yes/No)
//
// The files live in your vault next to Soul.md, so you can edit them in
// Obsidian (or any Markdown editor). Actions run on THIS PC only: Discord and
// the browser dashboard can't start them.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const TRIGGERS = ['mood', 'word', 'event', 'slash', 'tool'];      // something happened: fire()
const CLOCK_TRIGGERS = ['time', 'every'];                        // the clock: due()
const LATER_TRIGGERS = [];                                       // read, not run yet
const STEPS = ['clip', 'say', 'react', 'notify', 'prompt', 'ask', 'tool', 'remember', 'open', 'control', 'play', 'download'];
const LATER_STEPS = []; // read, shown as "(later)", skipped
const EVENTS = ['start', 'reply', 'done', 'error'];
const MAX_STEPS = 20;
const MAX_TEXT = 500;

let getDir = () => null;
// main.js: configure({ dir: () => <vault>\Angry Blob Cat\Actions })
function configure(opts = {}) {
  if (opts.dir) getDir = opts.dir;
  if (opts.stateFile) { stateFile = opts.stateFile; clockState = null; }
}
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

const appKey = (t) => String(t || '').toLowerCase().replace(/\.(lnk|url|exe)$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);

// "word \"good night\"" ─► { kind: 'word', value: 'good night' }
function parseTrigger(text) {
  const m = /^([a-z]+)\s+(.+)$/i.exec(String(text || '').trim());
  if (!m) return { error: `"${text}" is not a trigger (try: mood purr, word "hi", event done, slash /name)` };
  const kind = m[1].toLowerCase();
  let value = unquote(m[2]);
  if (!TRIGGERS.includes(kind) && !CLOCK_TRIGGERS.includes(kind) && !LATER_TRIGGERS.includes(kind)) return { error: `"${kind}" is not a trigger kind (${[...TRIGGERS, ...CLOCK_TRIGGERS].join(', ')})` };
  if (kind === 'time') return parseTime(value);
  if (kind === 'every') return parseEvery(value);
  if (kind === 'slash') value = value.replace(/^\//, '');
  if (kind !== 'word') value = value.toLowerCase();
  if (!value) return { error: `"${text}" needs a value after "${kind}"` };
  if (kind === 'event' && !EVENTS.includes(value)) return { error: `event "${value}" doesn't exist (${EVENTS.join(', ')})` };
  if (kind === 'slash' && !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(value)) return { error: `"/${value}" is not a valid command name` };
  if (kind === 'tool' && !/^[a-z0-9_]{1,64}$/.test(value)) return { error: `"${value}" is not a tool name (like gmail_send)` };
  return { kind, value: kind === 'word' ? value.toLowerCase() : value, later: LATER_TRIGGERS.includes(kind) };
}

// ⏰ "time 8:30pm weekdays" ─► { kind: 'time', value: '20:30 weekdays', minutes: 1230, days: [1,2,3,4,5] }
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function parseTime(text) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s+(.+))?$/i.exec(String(text).trim());
  if (!m) return { error: `"time ${text}" should look like: time 08:00, time 7:30pm, time 08:00 weekdays` };
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const ampm = (m[3] || '').toLowerCase();
  if (ampm && (h < 1 || h > 12)) return { error: `"${m[1]}${ampm}" is not a time` };
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59 || (!ampm && !m[2])) return { error: `"time ${text}" should look like: time 08:00 or time 8am` };
  let days = null;
  const when = (m[4] || '').toLowerCase().trim();
  if (when === 'weekdays') days = [1, 2, 3, 4, 5];
  else if (when === 'weekends') days = [0, 6];
  else if (when && when !== 'daily' && when !== 'every day') {
    days = [];
    for (const d of when.split(/[\s,]+/).filter(Boolean)) {
      const i = DAY_NAMES.indexOf(d.slice(0, 3));
      if (i < 0) return { error: `"${d}" is not a day (mon, tue, ..., weekdays, weekends)` };
      if (!days.includes(i)) days.push(i);
    }
    days.sort();
  }
  const hhmm = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  return { kind: 'time', value: when ? `${hhmm} ${when}` : hhmm, minutes: h * 60 + min, days };
}

// ⏰ "every 1h30m" ─► { kind: 'every', value: '1h30m', ms: 5400000 }  (at least 1 minute)
function parseEvery(text) {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, '');
  const m = /^(?:(\d+)h)?(?:(\d+)m(?:in)?)?$/.exec(t.replace(/hours?|hrs?/, 'h').replace(/minutes?|mins?/, 'm'));
  const ms = m ? (Number(m[1] || 0) * 60 + Number(m[2] || 0)) * 60000 : 0;
  if (!m || !ms) return { error: `"every ${text}" should look like: every 30m, every 2h, every 1h30m` };
  if (ms > 7 * 24 * 3600000) return { error: `"every ${text}" is longer than a week` };
  const mins = ms / 60000;
  return { kind: 'every', value: `${mins >= 60 ? `${Math.floor(mins / 60)}h` : ''}${mins % 60 ? `${mins % 60}m` : ''}`, ms };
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
  if (type === 'open') {
    // open Discord  /  open "MSI Afterburner" admin
    const raw = m[2].trim();
    const admin = /\s+(as\s+)?admin(istrator)?$/i.test(raw);
    const name = unquote(raw.replace(/\s+(as\s+)?admin(istrator)?$/i, '')).slice(0, 80);
    if (!name) return { error: '"open" needs an app name, like: open Discord' };
    return admin ? { type, arg: name, admin: true } : { type, arg: name };
  }
  if (type === 'control') {
    // control Notepad "type hello and save it"
    const c = /^(?:"([^"]+)"|(\S.*?))\s+"(.+)"$/s.exec(m[2].trim());
    if (!c) return { error: `"control ${m[2].trim()}" should be: control <app> "what to do"` };
    return { type, app: (c[1] || c[2]).trim().slice(0, 80), arg: c[3].trim().slice(0, MAX_TEXT) };
  }
  if (type === 'play') {
    // play local "lofi"  /  play local  (= shuffle everything)
    const q = unquote(m[2].trim().replace(/^local\b\s*/i, '')).slice(0, 200);
    return { type, arg: q || 'anything' };
  }
  if (type === 'download') {
    // download music https://...
    const link = unquote(m[2].trim().replace(/^(music|audio|song)\b\s*/i, ''));
    if (!/^https:\/\/\S+$/i.test(link)) return { error: '"download" needs an https:// link, like: download music https://www.youtube.com/watch?v=...' };
    return { type, arg: link.slice(0, 500) };
  }
  if ((type === 'clip' || type === 'react') && !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(arg)) return { error: `"${arg}" is not a ${type === 'clip' ? 'clip' : 'mood'} name` };
  return { type, arg: type === 'clip' || type === 'react' ? arg.toLowerCase() : arg };
}

// One file ─► { id, file, name, triggers, steps, enabled, cooldown, errors }
function parseFile(text, file = 'action.md') {
  const id = path.basename(file, path.extname(file));
  const meta = frontMatter(text);
  const out = { id, file, name: id, triggers: [], steps: [], enabled: false, cooldown: 3, allowAdmin: [], errors: [] };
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
  // "tool X" ─► ask ─► Neko uses X again ─► ... would never stop. (control asks Neko too.)
  if (out.triggers.some((t) => t.kind === 'tool') && out.steps.some((x) => x.type === 'ask' || x.type === 'control')) {
    out.errors.push('An "ask" or "control" step can\'t follow a "tool" trigger (it would loop). Use prompt or say instead.');
    out.steps = out.steps.filter((x) => x.type !== 'ask' && x.type !== 'control');
  }
  // 🛡️ "open X admin" only for apps you listed yourself: allow-admin: ["MSI Afterburner"]
  out.allowAdmin = asList(meta['allow-admin']).map(unquote).filter(Boolean).slice(0, 20);
  const allowed = new Set(out.allowAdmin.map(appKey));
  for (const x of out.steps.filter((y) => y.admin && !allowed.has(appKey(y.arg)))) {
    out.errors.push(`"open ${x.arg} admin" needs ${x.arg} in this file's allow-admin list, like: allow-admin: ["${x.arg}"]`);
  }
  out.steps = out.steps.filter((y) => !y.admin || allowed.has(appKey(y.arg)));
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
  const said = String(value || '').toLowerCase();
  return t.value === (kind === 'slash' ? said.replace(/^\//, '') : said);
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

// ⏰ The clock: main.js asks every 30 seconds which time / every actions are due.
//   time 08:00   runs once that day, at 08:00 or, if the PC was asleep or the app
//                closed, when it is back within the hour (8:40 yes, 9:30 no).
//   every 2h     runs 2 hours after the app started, then every 2 hours.
// "Already ran today" is kept in a small file (configure({ stateFile })), so
// restarting the app at 8:05 doesn't run your 8:00 action twice.
const CATCH_UP_MS = 60 * 60 * 1000;
let stateFile = null;
let clockState = null; // { 'id|time|08:00': 'YYYY-MM-DD' }
const everyLast = new Map(); // 'id|every|2h' -> last run (ms); not saved: counts from app start
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function loadClock() {
  if (clockState) return clockState;
  try { clockState = stateFile ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {}; } catch { clockState = {}; }
  return clockState;
}
function saveClock() {
  if (!stateFile) return;
  try { fs.writeFileSync(stateFile, JSON.stringify(clockState)); } catch { /* not saved: worst case it runs again after a restart */ }
}

function due(now = Date.now()) {
  const date = new Date(now);
  const today = dayKey(date);
  const sinceMidnight = now - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const state = loadClock();
  const out = [];
  let changed = false;
  for (const a of list()) {
    if (!a.enabled) continue;
    let run = false;
    for (const t of a.triggers) {
      const key = `${a.id}|${t.kind}|${t.value}`;
      if (t.kind === 'time') {
        if (state[key] === today || (t.days && !t.days.includes(date.getDay()))) continue;
        const late = sinceMidnight - t.minutes * 60000;
        if (late < 0) continue;
        state[key] = today; // ran, or too late to bother: either way, done for today
        changed = true;
        if (late <= CATCH_UP_MS) run = true;
      } else if (t.kind === 'every') {
        if (!everyLast.has(key)) { everyLast.set(key, now); continue; }
        if (now - everyLast.get(key) < t.ms) continue;
        everyLast.set(key, now);
        run = true;
      }
    }
    if (!run) continue;
    lastRun.set(a.id, now);
    const steps = a.steps.filter((x) => !x.later);
    if (steps.length) out.push({ id: a.id, name: a.name, steps });
  }
  if (changed) saveClock();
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

// 🤖 Neko writes actions (tools action_list / action_save / action_delete in tools.js).
// Each save or delete asks you Yes/No first, showing the whole file.
const ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
function cleanId(id) {
  const v = String(id || '').trim().toLowerCase().replace(/\.md$/, '').replace(/[\s_]+/g, '-');
  if (!ID.test(v)) throw new Error(`"${id}" is not a good file name: use letters, numbers and dashes, like "good-night".`);
  return v;
}
// Checks a file Neko wants to save. Throws with every mistake, so it can fix them.
function checkText(id, text) {
  const v = cleanId(id);
  const t = String(text || '').replace(/\r\n/g, '\n').trim();
  if (t.length > 4000) throw new Error('Keep an action under 4000 characters.');
  const a = parseFile(`${t}\n`, `${v}.md`);
  if (a.errors.length) throw new Error(`The action has mistakes: ${a.errors.join(' ')}`);
  // Admin apps are only ever added by you, by hand (never by Neko).
  if (a.allowAdmin.length || /^allow-admin\s*:/im.test(t)) throw new Error('Actions with "allow-admin" (apps run as administrator) can only be written by the user, by hand, in the file. Leave out allow-admin and any "open ... admin" step.');
  return { id: v, text: `${t}\n`, action: a, exists: !!(dir() && fs.existsSync(path.join(dir(), `${v}.md`))) };
}
function save({ id, text }) {
  const c = checkText(id, text);
  const d = ensureFolder();
  fs.writeFileSync(path.join(d, `${c.id}.md`), c.text);
  const later = c.action.steps.filter((x) => x.later).map((x) => x.type);
  return `Saved ${c.id}.md ("${c.action.name}", ${c.action.enabled ? 'on' : 'off'}).` +
    (later.length ? ` Note: ${later.join(', ')} steps don't run yet (a later update).` : '');
}
function remove({ id }) {
  const v = cleanId(id);
  const file = dir() && path.join(dir(), `${v}.md`);
  if (!file || !fs.existsSync(file)) throw new Error(`There is no action called "${v}". Use action_list to see them.`);
  fs.unlinkSync(file);
  return `Deleted ${v}.md.`;
}
// A short list for Neko: what exists and what each does.
function summary() {
  const all = list();
  if (!all.length) return 'No actions yet.';
  return all.map((a) => `- ${a.id}: "${a.name}" ${a.enabled ? 'ON' : 'off'}; when ${a.triggers.map((t) => `${t.kind} ${t.value}`).join(' / ') || '?'}; do ${a.steps.map((x) => x.type + (x.arg ? ` ${x.arg}` : '')).join(', ') || '?'}` +
    (a.errors.length ? ` (problems: ${a.errors.join(' ')})` : '')).join('\n');
}
// The file format, for Neko (part of action_list's answer).
const FORMAT = `Action file format (one .md file per action, in the vault's Angry Blob Cat/Actions folder):
---
name: Good night
when: word "good night"
also: slash /night
do:
  - react sleep
  - clip purr
  - say "Night. Don't stay up too late."
enabled: true
---
Triggers: mood <purr|grabbed|angry|dizzy|startled|happy|love|sleep|wake>, word "<words>", event <start|reply|done|error>, slash /<name>, tool <tool_name>, time <08:00|7:30pm> [weekdays|weekends|mon,wed], every <30m|2h|1h30m>.
Steps: clip <voice line>, say "<text>", react <mood>, notify "<text>", prompt "<extra instructions for the next answer>", ask "<message to you>", tool <tool_name> {json args}, remember "<fact>", open <app name>, control <app> "<what to do in its window>", play local "<song, artist, album or playlist>", download music <https link>.
Optional: cooldown: <seconds> (default 3). An ask or control step can't follow a tool trigger. You can't write "open ... admin" steps or allow-admin: only the user adds those by hand.`;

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
  configure, dir, frontMatter, cleanId, checkText, save, remove, summary, FORMAT, parseTrigger, parseStep, parseFile, list, matches, fire, due, get, slashCommands, setEnabled, ensureFolder,
  TRIGGERS, CLOCK_TRIGGERS, LATER_TRIGGERS, STEPS, LATER_STEPS, EVENTS, EXAMPLES,
  _reset: () => { lastRun.clear(); everyLast.clear(); clockState = null; }
};
