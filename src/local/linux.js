// local/linux.js
// ------------------------------------------------------------
// 🐧 Everything the app does differently on Linux (made for CachyOS / Arch, works on others).
//
//   what the cat wants          Windows                     Linux (this file)
//   ─────────────────────────   ─────────────────────────   ─────────────────────────────
//   open an app                 Start menu shortcuts        .desktop files  (gio launch)
//   play / pause / next         media key codes             playerctl       (any player)
//   volume                      volume key codes            wpctl (PipeWire) or pactl
//   screenshot                  Electron                    spectacle (KDE) / grim / gnome-screenshot
//   start when you log in       registry                    ~/.config/autostart/angry-blob-cat.desktop
//   a cat that floats and walks normal window               X11 window (see needsX11 below)
//
// Programs are always started with a list of arguments (execFile), never through a
// shell, so nothing the model writes can turn into a command.
// Hardware and network checks are in linux-system.js.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const isLinux = process.platform === 'linux';

// The AppImage adds its own library folders to our environment. Other programs must not
// get those (they could load the wrong library), so take every AppImage folder out again.
function cleanEnv(env = process.env) {
  const out = { ...env };
  const own = env.APPDIR;
  if (!own) return out;
  for (const key of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
    if (!out[key]) continue;
    const kept = out[key].split(':').filter((p) => p && !p.startsWith(own));
    if (kept.length) out[key] = kept.join(':'); else delete out[key];
  }
  for (const key of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']) delete out[key];
  return out;
}

function run(file, args, { timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 4 * 1024 * 1024, env: { ...cleanEnv(), LC_ALL: 'C.UTF-8' } }, (err, out, errOut) => {
      if (!err) return resolve(String(out));
      const e = new Error(err.code === 'ENOENT' ? `${file} isn't installed.` : String(errOut || err.message).trim().slice(0, 300));
      e.code = err.code;
      reject(e);
    });
  });
}

// "CachyOS", "Arch Linux", "Ubuntu 24.04"… from /etc/os-release.
function distroName(text) {
  let src = text;
  if (src === undefined) { try { src = fs.readFileSync('/etc/os-release', 'utf8'); } catch { return 'Linux'; } }
  const pick = (key) => (new RegExp(`^${key}=(.*)$`, 'm').exec(src) || [])[1]?.trim().replace(/^["']|["']$/g, '');
  return pick('PRETTY_NAME') || pick('NAME') || 'Linux';
}

// ---------- 🐈 The floating cat needs X11 ----------
//
//   Wayland (KDE Plasma, Hyprland, GNOME) doesn't let an app place its own windows or keep
//   them on top. So the cat couldn't walk, be dragged, or remember its spot. X11 windows can,
//   and every Wayland desktop shows them through XWayland:
//
//     app starts ─► Wayland session with XWayland? ─► start again with --ozone-platform=x11
//
//   Electron picks this before our code runs, so it has to be on the command line.
//   ABC_WAYLAND=1 keeps native Wayland (sharper on fractional scaling, but a cat that can't move).
const X11_FLAG = '--ozone-platform=x11';
function needsX11({ env = process.env, argv = process.argv, platform = process.platform } = {}) {
  return platform === 'linux' && !!env.WAYLAND_DISPLAY && !!env.DISPLAY && env.ABC_WAYLAND !== '1' &&
    !argv.some((a) => a.startsWith('--ozone-platform'));
}
// Inside an AppImage, process.execPath is a temporary folder: start the .AppImage file itself.
const appFile = () => process.env.APPIMAGE || process.execPath;

// ---------- 🚀 Apps: .desktop files ----------
function appDirs(env = process.env) {
  const home = os.homedir();
  const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const shared = (cleanEnv(env).XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
  return [...new Set([data, ...shared, path.join(data, 'flatpak', 'exports', 'share'), '/var/lib/flatpak/exports/share'])]
    .map((d) => path.join(d, 'applications'));
}

// The parts we need from the [Desktop Entry] section. null = not an app you'd open.
function parseDesktop(text) {
  const main = /^\[Desktop Entry\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(text)?.[1];
  if (!main) return null;
  const get = (key) => (new RegExp(`^${key}\\s*=\\s*(.*)$`, 'm').exec(main) || [])[1]?.trim() || '';
  if ((get('Type') || 'Application') !== 'Application' || /^true$/i.test(get('NoDisplay')) || /^true$/i.test(get('Hidden'))) return null;
  if (!get('Name')) return null;
  return { name: get('Name'), generic: get('GenericName'), exec: get('Exec') };
}

// Your own folder comes first, so your version of an app wins (that's the desktop standard too).
function listApps(dirs = appDirs()) {
  const seen = new Set();
  const out = [];
  const walk = (dir, prefix, depth) => {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      const full = path.join(dir, it.name);
      if (it.isDirectory()) { if (depth < 3) walk(full, `${prefix}${it.name}-`, depth + 1); continue; }
      if (!it.name.endsWith('.desktop')) continue;
      const id = `${prefix}${it.name.slice(0, -8)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const d = parseDesktop(fs.readFileSync(full, 'utf8'));
        if (d) out.push({ id, file: full, ...d });
      } catch { /* broken link or not readable */ }
    }
  };
  for (const d of dirs) walk(d, '', 0);
  return out;
}

// Everyday words → the programs that do that job, best known first (KDE, then the others).
const JOBS = {
  notepad: ['org.kde.kate', 'org.kde.kwrite', 'org.gnome.TextEditor', 'org.gnome.gedit', 'org.xfce.mousepad'],
  calculator: ['org.kde.kcalc', 'org.gnome.Calculator', 'org.kde.kalk', 'qalculate-gtk', 'galculator'],
  files: ['org.kde.dolphin', 'org.gnome.Nautilus', 'thunar', 'nemo', 'pcmanfm-qt', 'com.system76.CosmicFiles'],
  settings: ['systemsettings', 'org.gnome.Settings', 'com.system76.CosmicSettings', 'xfce-settings-manager'],
  'task manager': ['org.kde.plasma-systemmonitor', 'org.gnome.SystemMonitor', 'io.missioncenter.MissionCenter', 'btop', 'htop'],
  terminal: ['org.kde.konsole', 'Alacritty', 'kitty', 'com.mitchellh.ghostty', 'foot', 'org.gnome.Ptyxis', 'org.gnome.Console', 'org.gnome.Terminal', 'xterm'],
  'snipping tool': ['org.kde.spectacle', 'org.gnome.Screenshot', 'org.flameshot.Flameshot']
};
const SAME_JOB = {
  'text editor': 'notepad', calc: 'calculator', 'file explorer': 'files', explorer: 'files', 'file manager': 'files',
  'system settings': 'settings', 'windows settings': 'settings', 'control panel': 'settings', 'system monitor': 'task manager',
  console: 'terminal', 'command prompt': 'terminal', cmd: 'terminal', powershell: 'terminal', screenshot: 'snipping tool'
};
const ALIASES = { 'vs code': 'visual studio code', vscode: 'visual studio code', chrome: 'google chrome', edge: 'microsoft edge', obs: 'obs studio' };
const norm = (t) => String(t).toLowerCase().replace(/\.desktop$/, '').replace(/[^a-z0-9]+/g, ' ').trim();

function findApp(name, apps = listApps()) {
  const asked = norm(name);
  if (!asked) throw new Error('Which app?');
  const job = JOBS[asked] || JOBS[SAME_JOB[asked]];
  for (const id of job || []) {
    const hit = apps.find((a) => a.id.toLowerCase() === id.toLowerCase());
    if (hit) return { name: hit.name, target: hit.file };
  }
  // Exact name, then "starts with", then "contains", then all the words. Shorter names win ties.
  const score = (text, want) => (!text ? 9 : text === want ? 0 : text.startsWith(want) ? 1 : text.includes(want) ? 2
    : want.split(' ').every((w) => text.includes(w)) ? 3 : 9);
  const wants = [asked, ALIASES[asked]].filter(Boolean);
  const best = apps.map((a) => ({ a, n: norm(a.name),
    s: Math.min(...wants.flatMap((w) => [score(norm(a.name), w), score(norm(a.id), w) + 0.5, score(norm(a.generic), w) + 0.7])) }))
    .filter((x) => x.s < 9).sort((x, y) => x.s - y.s || x.n.length - y.n.length)[0];
  if (!best) throw new Error(`I couldn't find an app called "${name}" in your app menu. Try its exact name, like "Discord" or "Firefox".`);
  return { name: best.a.name, target: best.a.file };
}
const openApp = (found) => run('gio', ['launch', found.target]);

// ---------- ⏯️ Media and 🔊 volume ----------
const MEDIA = { play_pause: 'play-pause', next: 'next', previous: 'previous', stop: 'stop' };
async function mediaKey(key, times = 1) {
  if (MEDIA[key]) {
    try { await run('playerctl', [MEDIA[key]]); } catch (err) {
      if (err.code === 'ENOENT') throw new Error('Media keys need playerctl. Install it in a terminal: sudo pacman -S playerctl');
      if (/no players/i.test(err.message)) throw new Error('No music or video player is open right now.');
      throw err;
    }
    return;
  }
  if (key === 'mute') return void await audio(['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']);
  const step = 2 * times; // the same 2% per press as on Windows
  const sign = key === 'volume_up' ? '+' : '-';
  // -l 1.0 = never louder than 100%
  await audio(['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', `${step}%${sign}`], ['set-sink-volume', '@DEFAULT_SINK@', `${sign}${step}%`]);
}
const volumeSet = (percent) => audio(['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', `${percent}%`], ['set-sink-volume', '@DEFAULT_SINK@', `${percent}%`]);
async function audio(wpctl, pactl) {
  try { return await run('wpctl', wpctl); } catch { /* no PipeWire: try PulseAudio's tool */ }
  try { return await run('pactl', pactl); } catch (err) { throw new Error(`Couldn't change the volume: ${err.message}`); }
}

// ---------- 📸 Screenshot ----------
// On Wayland, Electron's own screenshot opens a "share your screen?" box every time.
// The desktop's screenshot tool doesn't, so try those first. Returns a .png path, or '' (then
// desk.js uses Electron's way). Every tool takes ALL screens in one picture; desk.js cuts out one.
const SHOTS = [['spectacle', (f) => ['-b', '-n', '-f', '-o', f]], ['grim', (f) => [f]], ['gnome-screenshot', (f) => ['-f', f]]];
async function screenshot(dir = os.tmpdir(), runner = run) {
  const folder = fs.mkdtempSync(path.join(dir, 'abc-shot-')); // a private folder: only you can read it
  const file = path.join(folder, 'screen.png');
  for (const [cmd, args] of SHOTS) {
    try { await runner(cmd, args(file)); } catch { continue; }
    if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  }
  fs.rmSync(folder, { recursive: true, force: true });
  return '';
}
// Which part of the all-screens picture is this screen? (Counted in fractions, so scaling doesn't matter.)
function cropFor(target, displays, size) {
  const b = displays.map((d) => d.bounds);
  const left = Math.min(...b.map((r) => r.x));
  const top = Math.min(...b.map((r) => r.y));
  const width = Math.max(...b.map((r) => r.x + r.width)) - left;
  const height = Math.max(...b.map((r) => r.y + r.height)) - top;
  const t = target.bounds;
  const x = Math.round(((t.x - left) / width) * size.width);
  const y = Math.round(((t.y - top) / height) * size.height);
  return { x, y, width: Math.min(size.width - x, Math.round((t.width / width) * size.width)),
    height: Math.min(size.height - y, Math.round((t.height / height) * size.height)) };
}

// ---------- 🔑 Start when you log in ----------
const autostartFile = (env = process.env) => path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'angry-blob-cat.desktop');
// In a .desktop file's Exec line, " \ $ and ` need a backslash, the file format then wants every
// backslash written twice, and % is written %%. One pass, so nothing gets escaped again.
const quoteExec = (p) => `"${String(p).replace(/["\\$`%]/g, (c) => (c === '%' ? '%%' : c === '\\' ? '\\\\\\\\' : `\\\\${c}`))}"`;
function setAutostart(on, { file = autostartFile(), exe = appFile() } = {}) {
  if (!on) { fs.rmSync(file, { force: true }); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Angry Blob Cat\nIcon=angry-blob-cat\nExec=${quoteExec(exe)} ${X11_FLAG} --hidden\nX-GNOME-Autostart-enabled=true\n`);
}

module.exports = {
  isLinux, cleanEnv, run, distroName, needsX11, X11_FLAG, appFile, appDirs, parseDesktop, listApps, findApp, openApp, norm,
  mediaKey, MEDIA, volumeSet, screenshot, cropFor, autostartFile, setAutostart, quoteExec
};
