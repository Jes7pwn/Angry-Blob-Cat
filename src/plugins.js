// plugins.js
// ------------------------------------------------------------
// 🧩 Slash-command plugins: type "/name" in the chat box.
//
//   You type                 What happens
//   ─────────────────────    ───────────────────────────────────────────────
//   /btw what's a GPU?       💬 side question: quick answer, no tools, and it is
//                            NOT added to the chat, so the main task stays on track
//   /caveman                 🪨 a built-in switch (handled in the chat window)
//   /eli5 how do magnets…    🧩 YOUR plugin: a .md file in the plugins folder
//                            whose text is added to that one message
//   /steps                   🧩 YOUR plugin with "mode: toggle": stays on for
//                            every message until you type /steps again
//
// Your plugins live in   %APPDATA%\desktop-assistant\plugins\*.md
// (type "/plugins folder" to open it). One file = one plugin:
//
//   ---
//   name: eli5                       ← the command (letters, numbers, - and _)
//   emoji: 🧸
//   description: Explain like I'm five
//   mode: once                       ← once (default) = this message only
//   ---                                toggle = on/off, stays on
//   Explain it like the user is five years old. Use one small example.
//
// They work with any model (llama.cpp, Claude, OpenAI-style), because a plugin
// is just extra instructions. Built-in names always win over a file's name.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

// The commands built into the app (most are handled in src/renderer/renderer.js).
// "args" is shown in the menu; "kind" decides the highlight colour.
const BUILTIN = [
  { name: 'btw', emoji: '💬', args: '<question>', description: 'Side question. Quick answer that is not added to the chat, so the main task stays on track.' },
  { name: 'caveman', emoji: '🪨', description: 'Me talk short. Small words. Stays on until /normal.' },
  { name: 'short', emoji: '⚡', description: 'Short answers (1-3 sentences). Stays on until /normal.' },
  { name: 'normal', emoji: '😼', description: 'Back to normal answers (turns /caveman and /short off).' },
  { name: 'think', emoji: '💭', args: '[low|medium|high|xhigh|auto]', description: 'Thinking on: slower, more careful answers.' },
  { name: 'model', emoji: '⇄', args: '[part of a name]', description: 'Switch Main ⇄ Second model. "/model gemma" makes that model Main.' },
  { name: 'nothink', emoji: '⚡', description: 'Thinking off: answers start right away.' },
  { name: 'coach', emoji: '🧑‍🏫', description: 'Teaching mode on/off: hints first, lessons, quizzes.' },
  { name: 'quiz', emoji: '🃏', description: 'Quiz me on the flashcards due today.' },
  { name: 'animate', emoji: '🎬', args: '<what happens>', description: 'Make a video from the last picture.' },
  { name: 'focus', emoji: '🎯', description: 'Focus mode on/off (the cat holds still).' },
  { name: 'cat', emoji: '🐾', description: 'Cat cursor mode on/off: your buddy turns into a cat and follows your mouse.' },
  { name: 'plugins', emoji: '🧩', args: '[folder]', description: 'List every plugin. "/plugins folder" opens the folder for your own.' }
].map((c) => ({ ...c, builtin: true, mode: 'builtin' }));
const BUILTIN_NAMES = new Set(BUILTIN.map((c) => c.name));

// Two examples written the first time the folder is made, so you can copy them.
const EXAMPLES = {
  'eli5.md': '---\nname: eli5\nemoji: 🧸\ndescription: Explain like I\'m five\nmode: once\n---\n' +
    'Explain the answer like the user is five years old: tiny words, short sentences, and one everyday example ' +
    '(toys, food, games). End with one sentence that sums it up.\n',
  'steps.md': '---\nname: steps\nemoji: 🪜\ndescription: Numbered steps + a small diagram, quick tip first.\nmode: toggle\n---\n' +
    'Put any quick tip FIRST. Then answer with short numbered steps, one action per step. When something has parts that ' +
    'connect or happen in order, add a small text diagram (boxes and arrows, in a code block). Repeat key ideas at the end.\n'
};

// Where your plugin files live. Set by main.js (needs Electron's userData path).
let folder = null;
function setFolder(dir) { folder = dir; }
function dir() { return folder; }

// Make the folder (with the two examples) if it doesn't exist yet.
function ensureFolder() {
  if (!folder || fs.existsSync(folder)) return folder;
  fs.mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries(EXAMPLES)) fs.writeFileSync(path.join(folder, file), text);
  return folder;
}

// "/name rest of text" ─► { name: 'name', args: 'rest of text' }  (null if not a command)
function parseCommand(text) {
  const m = /^\/([a-z0-9][a-z0-9_-]{0,31})(?:\s+([\s\S]*))?$/i.exec(String(text || '').trim());
  return m ? { name: m[1].toLowerCase(), args: (m[2] || '').trim() } : null;
}

// Read one plugin file: front matter (name, emoji, description, mode) + the instructions below it.
function parseFile(text, fileName = '') {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const meta = {};
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^\s*([a-zA-Z_]+)\s*:\s*(.*?)\s*$/.exec(line);
      if (kv) meta[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '');
    }
  }
  const prompt = (m ? m[2] : text).trim();
  const name = String(meta.name || path.basename(fileName, path.extname(fileName))).toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name) || !prompt) return null;
  return {
    name,
    emoji: meta.emoji || '🧩',
    description: (meta.description || prompt.split('\n')[0]).slice(0, 160),
    mode: /^(toggle|always|on)$/i.test(meta.mode || '') ? 'toggle' : 'once',
    prompt: prompt.slice(0, 4000) // keep the prompt small: a local model reads it every time
  };
}

// Your plugins (from the folder). Built-in names and duplicates are skipped.
function userPlugins() {
  if (!folder) return [];
  let files = [];
  try { files = fs.readdirSync(folder).filter((f) => /\.(md|txt)$/i.test(f)).sort(); } catch { return []; }
  const out = [];
  const seen = new Set(BUILTIN_NAMES);
  for (const f of files) {
    let p = null;
    try { p = parseFile(fs.readFileSync(path.join(folder, f), 'utf8'), f); } catch { /* unreadable: skip */ }
    if (!p || seen.has(p.name)) continue;
    seen.add(p.name);
    out.push({ ...p, file: f });
  }
  return out;
}

// Everything the chat box menu shows: built-ins first, then yours (with on/off for toggles).
function list(s = {}) {
  const on = new Set(s.plugins?.on || []);
  return [...BUILTIN, ...userPlugins().map(({ prompt, ...p }) => ({ ...p, on: p.mode === 'toggle' ? on.has(p.name) : undefined }))];
}

// The instructions of the toggle plugins that are switched on (go in the system prompt).
function activePrompt(s = {}) {
  const on = new Set(s.plugins?.on || []);
  if (!on.size) return '';
  return userPlugins().filter((p) => p.mode === 'toggle' && on.has(p.name))
    .map((p) => `\n\nPLUGIN /${p.name} IS ON (the user turned it on):\n${p.prompt}`).join('');
}

const BTW_NOTE = '[This is a quick side question ("by the way"). Answer it briefly from what you already know, in a few ' +
  'sentences. Do not use tools and do not continue or change the main task. Afterwards the conversation goes back to the main task.]';

// Look at the newest message before it goes to the model.
//   "/btw …"          ─► { side: true,  text: '…' + side note }
//   "/eli5 …" (yours) ─► { plugin: 'eli5', text: '…' + the plugin's instructions }
//   anything else     ─► { text } unchanged
// "query" is the text without the command (used to look up memories).
// The instructions go at the end of THIS message (not the system prompt), so
// llama.cpp can still reuse its cache of everything before it.
function applyToMessage(text) {
  const cmd = parseCommand(text);
  if (!cmd) return { text, query: text };
  if (cmd.name === 'btw') return { side: true, query: cmd.args, text: `${cmd.args || 'Anything?'}\n\n${BTW_NOTE}` };
  if (BUILTIN_NAMES.has(cmd.name)) return { text, query: text };
  const p = userPlugins().find((x) => x.name === cmd.name);
  if (!p) return { text, query: text };
  if (p.mode === 'toggle' && !cmd.args) return { text, query: text }; // a bare toggle is handled by the chat window
  return { plugin: p.name, query: cmd.args, text: `${cmd.args || '(no extra text: apply this to the conversation so far)'}\n\n[Plugin /${p.name}: ${p.prompt}]` };
}

// /name for a toggle plugin: switch it on or off. Returns { name, on } or null.
function toggle(s, name) {
  const p = userPlugins().find((x) => x.name === name && x.mode === 'toggle');
  if (!p) return null;
  const on = new Set(s.plugins?.on || []);
  const now = !on.has(name);
  if (now) on.add(name); else on.delete(name);
  return { name, on: now, list: [...on] };
}

module.exports = { BUILTIN, EXAMPLES, setFolder, dir, ensureFolder, parseCommand, parseFile, userPlugins, list, activePrompt, applyToMessage, toggle };
