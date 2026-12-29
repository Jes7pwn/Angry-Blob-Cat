// scripts/ipc-contract.js
// ------------------------------------------------------------
// 📜 The IPC contract: every message between the screens and the engine.
//
//   screens (preload.js: window.assistant.*)          engine (main.js and friends)
//   ─────────────────────────────────────────          ────────────────────────────
//   invoke('models:list')  ── asks, waits ──────────►  ipcMain.handle('models:list')
//   send('some:thing')     ── tells, no answer ─────►  ipcMain.on('some:thing')   (none today)
//   on('chat:token')       ◄── pushed by the engine ─  webContents.send('chat:token')
//
// Why: Stage 1 of the Rust plan (Tauri) must answer every one of these
// the same way, so this file lists them all. It reads the code, so the
// list can't go stale:
//
//   node scripts/ipc-contract.js          writes docs/IPC-CONTRACT.md
//   npm test                              fails if that file is out of date
//                                         or a screen asks for a channel
//                                         the engine doesn't answer
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DOC = path.join(ROOT, 'docs', 'IPC-CONTRACT.md');

// Every .js file under src/ (the engine side), except the screens' own folders.
function engineFiles(dir = SRC) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['renderer', 'dashboard', 'preview3d', 'nook', 'petcursor', 'host'].includes(e.name)) continue; // web pages and the Tauri bridge, not the engine
      out.push(...engineFiles(p));
    } else if (e.name.endsWith('.js') && e.name !== 'preload.js') out.push(p);
  }
  return out.sort();
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// The screens' side: each window.assistant.<name> and the channel it uses.
function scanPreload() {
  const file = path.join(SRC, 'preload.js');
  const text = fs.readFileSync(file, 'utf8');
  const out = [];
  // Each entry starts on its own line, e.g.
  //   listModels: () => ipcRenderer.invoke('models:list'),
  //   onToken: (callback) => {            <- several lines; the first ipcRenderer call counts
  const starts = [...text.matchAll(/^ {2}([A-Za-z0-9_]+)\s*:/gm)];
  starts.forEach((s, i) => {
    const body = text.slice(s.index, i + 1 < starts.length ? starts[i + 1].index : text.length);
    const m = /ipcRenderer\.(invoke|send|on|once)\(\s*'([^']+)'/.exec(body);
    if (m) out.push({ fn: s[1], kind: m[1] === 'once' ? 'on' : m[1], channel: m[2], line: lineOf(text, s.index) });
  });
  return out;
}

// The engine's side: what it answers (handle / on) and what it pushes (send).
function scanEngine() {
  const handles = [];
  const ons = [];
  const sends = [];
  for (const file of engineFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    let m;
    const reIpc = /ipcMain\.(handle|on|once)\(\s*'([^']+)'/g;
    while ((m = reIpc.exec(text))) {
      const item = { channel: m[2], file: rel(file), line: lineOf(text, m.index) };
      (m[1] === 'handle' ? handles : ons).push(item);
    }
    // webContents.send('x', ...), win.webContents.send(...), ctx.send? only quoted channels with a colon
    const reSend = /\.send\(\s*'([a-z0-9]+:[A-Za-z0-9:_-]+)'/g;
    while ((m = reSend.exec(text))) sends.push({ channel: m[1], file: rel(file), line: lineOf(text, m.index) });
  }
  return { handles, ons, sends };
}

function scan() {
  return { preload: scanPreload(), ...scanEngine() };
}

// Problems that would break a screen (or that Stage 1 must know about).
function problems(c = scan()) {
  const has = (list, ch) => list.some((x) => x.channel === ch);
  const out = [];
  for (const p of c.preload) {
    if (p.kind === 'invoke' && !has(c.handles, p.channel)) out.push(`window.assistant.${p.fn}: nobody answers invoke('${p.channel}')`);
    if (p.kind === 'send' && !has(c.ons, p.channel)) out.push(`window.assistant.${p.fn}: nobody listens for send('${p.channel}')`);
    if (p.kind === 'on' && !has(c.sends, p.channel)) out.push(`window.assistant.${p.fn}: the engine never sends '${p.channel}'`);
  }
  return out;
}

const uniq = (list) => [...new Set(list)];

function markdown(c = scan()) {
  const where = (list, ch) => uniq(list.filter((x) => x.channel === ch).map((x) => x.file)).join(', ');
  const row = (p) => {
    const engine = p.kind === 'invoke' ? where(c.handles, p.channel) : p.kind === 'send' ? where(c.ons, p.channel) : where(c.sends, p.channel);
    return `| \`${p.channel}\` | \`${p.fn}\` | ${engine || '**missing**'} |`;
  };
  const section = (kind, title, blurb, head) => {
    const rows = c.preload.filter((p) => p.kind === kind);
    if (!rows.length) return []; // e.g. no one-way sends today
    return [`## ${title} (${rows.length})`, '', blurb, '', `| Channel | window.assistant | ${head} |`, '| --- | --- | --- |', ...rows.map(row), ''];
  };
  const preloadChannels = new Set(c.preload.map((p) => p.channel));
  const engineOnly = uniq([...c.handles, ...c.ons].map((x) => x.channel)).filter((ch) => !preloadChannels.has(ch)).sort();
  const totalChannels = new Set([...c.preload.map((p) => p.channel), ...c.handles.map((x) => x.channel), ...c.ons.map((x) => x.channel)]).size;
  return [
    '# IPC contract',
    '',
    '<!-- Made by `node scripts/ipc-contract.js`. Do not edit by hand: `npm test` checks it. -->',
    '',
    `Every message between the screens (\`src/preload.js\` → \`window.assistant\`) and the engine (\`src/main.js\` and friends): ${c.preload.length} bridge functions over ${totalChannels} channels.`,
    'Stage 1 of the Rust plan (Tauri) must answer each of these the same way, so nothing on screen notices the change.',
    '',
    '```',
    'screens                                   engine',
    "invoke('models:list') ── asks, waits ──► ipcMain.handle('models:list')",
    "on('chat:token')      ◄── pushed ─────── webContents.send('chat:token')",
    '```',
    '',
    ...section('invoke', 'Asks and waits for an answer', 'The screen calls `ipcRenderer.invoke` and gets a value back. In Tauri: a `#[tauri::command]`.', 'Answered in'),
    ...section('send', 'Tells the engine (no answer)', 'The screen calls `ipcRenderer.send`. In Tauri: a command that returns nothing, or an event.', 'Heard in'),
    ...section('on', 'Pushed by the engine', 'The engine calls `webContents.send`; the screen listens with `ipcRenderer.on`. In Tauri: `emit` + `listen`.', 'Sent from'),
    `## Engine channels no screen uses (${engineOnly.length})`,
    '',
    engineOnly.length ? engineOnly.map((ch) => `- \`${ch}\` (${where([...c.handles, ...c.ons], ch)})`).join('\n') : 'None.',
    ''
  ].join('\n');
}

module.exports = { scan, problems, markdown, DOC };

if (require.main === module) {
  const c = scan();
  fs.mkdirSync(path.dirname(DOC), { recursive: true });
  fs.writeFileSync(DOC, markdown(c));
  const bad = problems(c);
  console.log(`Wrote ${rel(DOC)}: ${c.preload.length} bridge functions.`);
  if (bad.length) { console.log('Problems:\n- ' + bad.join('\n- ')); process.exitCode = 1; }
}
