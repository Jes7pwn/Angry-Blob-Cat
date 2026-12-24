// local/desk.js
// ------------------------------------------------------------
// 👀 "See and act" on your desk (Windows; the Linux way of each is in linux.js):
//
//   screen_look     📸 take a screenshot → the local vision model looks at it
//   clipboard_read  📋 what you copied        clipboard_write  📋 copy text for you
//   app_open        🚀 open an app by name (asks first)
//   media_key       ⏯️ play/pause, next, previous, volume up/down, mute
//   volume_set      🔊 set the volume to about N %
//   reminder_*      ⏰ timers and reminders as Windows notifications
//
//   "what's this error on my screen?"
//        │
//        ▼
//   hide the cat's windows ─► screenshot ─► show them again
//        │
//        ▼
//   vision model (llama.cpp, on your PC) describes it ─► the cat explains
//
// Nothing leaves your PC: screenshots only go to your local llama.cpp.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { app, clipboard, desktopCapturer, nativeImage, screen, shell } = require('electron');
const { runPS } = require('./system');
const linux = require('./linux');
const { isLinux } = linux;

let ctx = {
  settings: null,
  attachments: null,
  hideWindows: async () => () => {},  // returns a function that shows them again
  notify: () => {},                    // (title, body) Windows notification
  onReminder: () => {}                 // the cat reacts, a sound plays
};
function configure(c) { ctx = { ...ctx, ...c }; }

const isWin = process.platform === 'win32';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 📸 Screen ----------
// 🐧 The desktop's own screenshot tool, cut down to the screen we want. null = it has none.
async function linuxShot(target, all) {
  const file = await linux.screenshot();
  if (!file) return null;
  try {
    const pic = nativeImage.createFromBuffer(fs.readFileSync(file));
    if (pic.isEmpty()) return null;
    return all.length > 1 ? pic.crop(linux.cropFor(target, all, pic.getSize())) : pic;
  } finally { fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
}
async function screenLook({ question = '', display = 'main' } = {}) {
  const showAgain = await ctx.hideWindows();
  let shot;
  try {
    await wait(350); // let the windows finish hiding
    const all = screen.getAllDisplays();
    const target = display === 'main' || !display ? screen.getPrimaryDisplay() : all[Number(display) - 1] || screen.getPrimaryDisplay();
    if (isLinux) shot = await linuxShot(target, all);
    // Grab at real size (capped), then shrink to max 1536 px for the vision model.
    if (!shot) {
      const { width, height } = target.size;
      const sf = target.scaleFactor || 1;
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(width * sf), height: Math.round(height * sf) } });
      const src = sources.find((s) => String(s.display_id) === String(target.id)) || sources[0];
      if (!src || src.thumbnail.isEmpty()) {
        throw new Error(isLinux ? 'I couldn\'t take a screenshot. Install your desktop\'s screenshot tool: spectacle (KDE) or grim (Hyprland, Sway, Niri).'
          : 'Windows didn\'t give me a screenshot.');
      }
      shot = src.thumbnail;
    }
  } finally {
    showAgain();
  }
  const size = shot.getSize();
  const scale = Math.min(1, 1536 / Math.max(size.width, size.height));
  const small = scale < 1 ? shot.resize({ width: Math.round(size.width * scale), quality: 'best' }) : shot;
  const s = small.getSize();
  const entry = ctx.attachments.addImage({
    name: `screenshot ${new Date().toLocaleTimeString()}.png`,
    dataUrl: `data:image/png;base64,${small.toPNG().toString('base64')}`,
    width: s.width, height: s.height
  });
  const seen = await ctx.attachments.describeImage(ctx.attachments.get(entry.id),
    question || 'What is on the screen? If there is an error message or code, copy it exactly.');
  return {
    screenshot: entry.id,
    screens: screen.getAllDisplays().length,
    whatIsOnScreen: seen,
    note: 'Saved as the latest picture, so draw_image with from_image can change it.'
  };
}

// ---------- 📋 Clipboard ----------
async function clipboardRead() {
  const text = clipboard.readText();
  if (text) return text.length > 20000 ? `${text.slice(0, 20000)}\n…(cut)` : text;
  if (!clipboard.readImage().isEmpty()) return 'The clipboard has a picture (no text). Ask me to look at it with Ctrl+V in the chat box.';
  return 'The clipboard is empty.';
}
async function clipboardWrite({ text }) {
  clipboard.writeText(String(text ?? ''));
  return 'Copied! Paste it with Ctrl+V.';
}

// ---------- 🚀 Open an app ----------
// Built-in Windows apps by friendly name, then a search of your Start menu shortcuts.
const BUILT_IN = {
  notepad: 'notepad.exe', calculator: 'calc.exe', calc: 'calc.exe', paint: 'mspaint.exe',
  'file explorer': 'explorer.exe', explorer: 'explorer.exe', files: 'explorer.exe',
  'task manager': 'taskmgr.exe', settings: 'ms-settings:', 'windows settings': 'ms-settings:',
  'sound settings': 'ms-settings:sound', 'display settings': 'ms-settings:display', 'wifi settings': 'ms-settings:network-wifi',
  'bluetooth settings': 'ms-settings:bluetooth', 'snipping tool': 'ms-screenclip:', terminal: 'wt.exe',
  'command prompt': 'cmd.exe', cmd: 'cmd.exe', powershell: 'powershell.exe', 'control panel': 'control.exe'
};

function startMenuDirs() {
  return [
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(app.getPath('desktop'))
  ];
}
function findShortcuts(dir, out = [], depth = 0) {
  if (depth > 4) return out;
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    const full = path.join(dir, it.name);
    if (it.isDirectory()) findShortcuts(full, out, depth + 1);
    else if (/\.(lnk|url)$/i.test(it.name) && !/uninstall|readme|help|website/i.test(it.name)) out.push(full);
  }
  return out;
}
// Nicknames → the name in the Start menu.
const ALIASES = { 'vs code': 'visual studio code', vscode: 'visual studio code', code: 'visual studio code',
  chrome: 'google chrome', edge: 'microsoft edge', obs: 'obs studio', word: 'word', excel: 'excel',
  powerpoint: 'powerpoint', comfy: 'comfyui', comfyui: 'comfyui', 'lm studio': 'lm studio' };
const norm = (t) => String(t).toLowerCase().replace(/\.(lnk|url|exe)$/, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Best match: exact name, then "starts with", then "contains". Shorter names win ties.
function findApp(name) {
  if (isLinux) return linux.findApp(name);
  let want = norm(name);
  if (!want) throw new Error('Which app?');
  want = ALIASES[want] || want;
  if (BUILT_IN[want]) return { name: want, target: BUILT_IN[want] };
  const list = startMenuDirs().flatMap((d) => findShortcuts(d)).map((f) => ({ file: f, n: norm(path.basename(f)) }));
  const score = (x) => (x.n === want ? 0 : x.n.startsWith(want) ? 1 : x.n.includes(want) ? 2 : want.split(' ').every((w) => x.n.includes(w)) ? 3 : 9);
  const best = list.map((x) => ({ ...x, s: score(x) })).filter((x) => x.s < 9).sort((a, b) => a.s - b.s || a.n.length - b.n.length)[0];
  if (!best) throw new Error(`I couldn't find an app called "${name}" in your Start menu. Try its exact name, like "Discord" or "Visual Studio Code".`);
  return { name: path.basename(best.file).replace(/\.(lnk|url)$/i, ''), target: best.file };
}

async function appCheck({ name }) {
  if (/^\s*(youtube|yt)\s*music\s*$/i.test(String(name || ''))) return;
  if (!isWin && !isLinux) throw new Error('Opening apps only works on Windows and Linux.');
  findApp(name);
}
async function appOpen({ name }) {
  // "YouTube Music" is built in: open the 🎵 music window, not a browser shortcut.
  if (/^\s*(youtube|yt)\s*music\s*$/i.test(String(name || ''))) return require('../music').openUrl('https://music.youtube.com/');
  const found = findApp(name);
  if (isLinux) await linux.openApp(found);
  else if (/^[a-z-]+:/i.test(found.target) && !/^[a-z]:\\/i.test(found.target)) await shell.openExternal(found.target);
  else if (/\.exe$/i.test(found.target) && !found.target.includes('\\')) {
    require('child_process').spawn(found.target, [], { detached: true, stdio: 'ignore', shell: false }).unref();
  } else {
    const err = await shell.openPath(found.target);
    if (err) throw new Error(err);
  }
  return `Opened ${found.name}.`;
}
// Shown in the Yes/No pop-up, so you see exactly what will open.
function appPreview({ name }) {
  try { const f = findApp(name); return `Open this app?\n\n${f.name}\n${f.target}`; } catch { return `Open "${name}"?`; }
}

// 🛡️ As administrator: only from an action file's allow-admin list (actions.js),
// after a Yes/No, and Windows still shows its own UAC prompt.
async function appOpenAdmin({ name }) {
  if (isLinux) throw new Error('On Linux apps don\'t start as administrator. Open it the normal way: it asks for your password itself when it needs to.');
  if (!isWin) throw new Error('Opening apps only works on Windows.');
  const found = findApp(name);
  if (/^[a-z-]+:/i.test(found.target) && !/^[a-z]:\\/i.test(found.target)) throw new Error(`${found.name} is a Windows page, not a program, so it can't run as administrator.`);
  const quoted = `'${found.target.replace(/'/g, "''")}'`;
  try {
    await runPS(`Start-Process -FilePath ${quoted} -Verb RunAs`, 60000);
  } catch (err) {
    if (/cancel/i.test(err.message)) throw new Error('You said no in the Windows (UAC) box, so it did not open.');
    throw err;
  }
  return `Opened ${found.name} as administrator.`;
}

// ---------- ⏯️ Media keys and volume ----------
// Windows "virtual key" codes for the media keys on a keyboard.
const KEYS = { play_pause: 179, next: 176, previous: 177, stop: 178, volume_up: 175, volume_down: 174, mute: 173 };

function pressKeys(code, times) {
  // keybd_event presses and releases the key, like your keyboard would.
  const ps = `
Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.UIntPtr e);'
for ($i = 0; $i -lt ${times}; $i++) { [W.K]::keybd_event(${code}, 0, 1, [UIntPtr]::Zero); [W.K]::keybd_event(${code}, 0, 3, [UIntPtr]::Zero); Start-Sleep -Milliseconds 15 }`;
  return runPS(ps, 15000);
}

async function mediaKey({ key, times = 1 }) {
  if (!isWin && !isLinux) throw new Error('Media keys only work on Windows and Linux.');
  const code = KEYS[key];
  if (!code) throw new Error(`Unknown key "${key}". Use: ${Object.keys(KEYS).join(', ')}.`);
  const n = /^volume/.test(key) ? Math.min(50, Math.max(1, Number(times) || 1)) : 1;
  await (isLinux ? linux.mediaKey(key, n) : pressKeys(code, n));
  return /^volume/.test(key) ? `Pressed ${key.replace('_', ' ')} ${n} time${n > 1 ? 's' : ''} (each press is about 2%).` : `Pressed ${key.replace('_', ' ')}.`;
}

// Windows has no simple "set volume" command, so: all the way down, then up.
// Each press is 2%, so 50 presses = 100%.
async function volumeSet({ percent }) {
  if (!isWin && !isLinux) throw new Error('Volume only works on Windows and Linux.');
  const p = Math.min(100, Math.max(0, Math.round(Number(percent))));
  if (Number.isNaN(p)) throw new Error('Give a number from 0 to 100.');
  if (isLinux) { await linux.volumeSet(p); return `Volume set to ${p}%.`; }
  await pressKeys(KEYS.volume_down, 50);
  if (p > 0) await pressKeys(KEYS.volume_up, Math.round(p / 2));
  return `Volume set to about ${p}%.`;
}

// ---------- ⏰ Reminders and timers (on this PC) ----------
const remFile = () => path.join(app.getPath('userData'), 'local-reminders.json');
function loadRem() { try { return JSON.parse(fs.readFileSync(remFile(), 'utf8')); } catch { return []; } }
function saveRem(list) { fs.writeFileSync(remFile(), JSON.stringify(list, null, 1)); }

// "in 20 minutes", "in 1h 30m", "at 5pm", "tomorrow 9:00", "2026-12-24 18:00"
function parseWhen(when) {
  const w = String(when || '').trim().toLowerCase().replace(/^in\s+/, 'in ');
  const now = Date.now();
  const parts = /^in\s+(.+)$/.exec(w);
  if (parts) {
    const units = { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 };
    let total = 0;
    const re = /(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/g;
    let m;
    let used = '';
    while ((m = re.exec(parts[1]))) { total += Number(m[1]) * units[m[2][0]]; used += m[0]; }
    if (total > 0 && used) return new Date(now + total);
  }
  if (/^(half an hour|an hour)$/.test(w.replace(/^in /, ''))) return new Date(now + (w.includes('half') ? 1.8e6 : 3.6e6));
  let m;
  if ((m = /^(tomorrow\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(w))) {
    let h = Number(m[2]);
    if (m[4] === 'pm' && h < 12) h += 12;
    if (m[4] === 'am' && h === 12) h = 0;
    const d = new Date(now);
    d.setHours(h, Number(m[3] || 0), 0, 0);
    if (m[1]) d.setDate(d.getDate() + 1);
    else if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d;
  }
  const d = new Date(when);
  if (!Number.isNaN(d.getTime())) return d;
  throw new Error('I couldn\'t understand the time. Use "in 20 minutes", "in 1h 30m", "at 5pm", "tomorrow 9:00" or "2026-12-24 18:00".');
}

let nextId = 1;
async function reminderSet({ when, text = 'Time\'s up!' }) {
  const at = parseWhen(when);
  if (at.getTime() < Date.now() - 30000) throw new Error('That time is in the past.');
  const list = loadRem();
  nextId = Math.max(nextId, ...list.map((r) => r.id + 1), 1);
  const r = { id: nextId++, at: at.getTime(), text: String(text).slice(0, 300) };
  list.push(r);
  saveRem(list);
  const mins = Math.round((r.at - Date.now()) / 60000);
  return `⏰ Reminder #${r.id} set for ${at.toLocaleString()}${mins < 120 ? ` (in ${mins < 1 ? 'under a minute' : `${mins} min`})` : ''}: "${r.text}". The app must be running then.`;
}
async function reminderList() {
  const list = loadRem().sort((a, b) => a.at - b.at);
  return list.length ? list.map((r) => `#${r.id} · ${new Date(r.at).toLocaleString()} · ${r.text}`).join('\n') : 'No reminders set.';
}
async function reminderCancel({ id }) {
  const list = loadRem();
  const keep = list.filter((r) => String(r.id) !== String(id).replace('#', ''));
  if (keep.length === list.length) throw new Error(`There's no reminder #${id}.`);
  saveRem(keep);
  return `Cancelled reminder #${String(id).replace('#', '')}.`;
}

// Checked every 10 seconds while the app runs. Late ones (PC was asleep) still fire.
function checkReminders() {
  const list = loadRem();
  const due = list.filter((r) => r.at <= Date.now());
  if (!due.length) return;
  saveRem(list.filter((r) => r.at > Date.now()));
  for (const r of due) {
    const late = Date.now() - r.at > 120000 ? ` (late: was for ${new Date(r.at).toLocaleTimeString()})` : '';
    ctx.notify('⏰ Reminder', `${r.text}${late}`);
    ctx.onReminder(r);
  }
}
let timer = null;
function start() { if (!timer) { timer = setInterval(checkReminders, 10000); checkReminders(); } }

module.exports = {
  configure, start, screenLook, clipboardRead, clipboardWrite, appCheck, appOpen, appOpenAdmin, appPreview, findApp, normApp: norm,
  mediaKey, volumeSet, reminderSet, reminderList, reminderCancel, parseWhen, checkReminders, KEYS
};
