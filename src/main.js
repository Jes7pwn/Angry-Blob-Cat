// main.js
// ------------------------------------------------------------
// The "main process": the boss of the app. It runs in Node.js and
// can do things a web page can't, such as:
//   - open windows
//   - put an icon in the system tray
//   - listen for a keyboard shortcut anywhere in Windows
//   - talk to llama.cpp (the local AI)
//
// The chat window itself is a web page (the "renderer").
// The two sides talk through "IPC" messages:
//
//   [ Chat window (renderer) ]  <--IPC-->  [ main.js ]  <--HTTP-->  [ llama.cpp ]
//                                              |
//                                              +--> tools.js --> Gmail / Calendar / Drive
//                                              +--> images.js --> ComfyUI (🎨 pictures)
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, dialog, screen, clipboard, shell } = require('electron');
// Keep settings in %APPDATA%\\desktop-assistant, even in the installed version
// (otherwise Windows would use a new folder named after "Desktop Assistant"
// and you'd lose your settings and Google sign-in).
app.setPath('userData', path.join(app.getPath('appData'), 'desktop-assistant'));
// 🐧 Linux: the floating cat can only move and stay on top as an X11 window (src/local/linux.js
// says why), so on Wayland we start once more with that switch. If the app is already open,
// we carry on: the "only one copy" check below hands over to it and quits.
const linux = require('./local/linux');
if (linux.isLinux) {
  // Saved keys sit in this folder. Without KWallet/GNOME Keyring they can't be encrypted (src/secrets.js), so only you may open it.
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.chmodSync(app.getPath('userData'), 0o700); } catch { /* not ours to change */ }
  app.commandLine.appendSwitch('enable-speech-dispatcher'); // real-words voice
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal'); // the show/hide hotkey on Wayland
  if (linux.needsX11() && app.requestSingleInstanceLock()) {
    app.releaseSingleInstanceLock();
    app.relaunch({ execPath: linux.appFile(), args: [...process.argv.slice(1), linux.X11_FLAG] });
    app.exit(0);
  }
}
app.setAppUserModelId('com.jes7pwn.desktopassistant'); // groups the taskbar icon correctly

const settings = require('./settings');
const localAi = require('./localai');
const llamacpp = require('./llamacpp');
const llamaServer = require('./local/llama-server');
const strata = require('./local/strata-server'); // ⚡ the other engine for the chat model
const modelLog = require('./local/model-log');
const llamaUpdate = require('./local/llama-update'); // 🔄 newer llama.cpp? one-click update with backup
const modelErrors = require('./local/model-errors'); // 🩺 "needs a newer llama.cpp" instead of "answered 500"
const modelSlots = require('./model-slots'); // ⇄ Main + Second model, switch any time
const carry = require('./carry'); // 🎒 what the last answer's tools found, for "keep going"
const subagents = require('./subagents'); // 🤖 helpers: agent_run sends tasks to fresh chats
const rust = require('./host/rust'); // 🦀 Tauri preview: Rust runs the chat rounds (Electron: not plugged in)
const usage = require('./local/usage');
const gpu = require('./local/gpu');
const toolpick = require('./toolpick');
const thinkpick = require('./thinkpick');
const plugins = require('./plugins');
const spellcheck = require('./spellcheck');
const skills = require('./skills');
const timecap = require('./timecap');
const fitchat = require('./fitchat');
const providers = require('./providers');
const secrets = require('./secrets'); // 🔐 the only place that saves keys and sign-ins
const mcp = require('./mcp');
const control = require('./local/control');
const tools = require('./tools');
const google = require('./google/auth');
const updater = require('./updater');
const obsidian = require('./local/obsidian');
const pc = require('./local/pc');
const code = require('./local/code');
const alerts = require('./alerts');
const music = require('./music');
const dictation = require('./dictation');
const wakeword = require('./local/wakeword');
const images = require('./images');
const memory = require('./memory');
const attachments = require('./attachments');
const discordBot = require('./discord');
const presence = require('./discord-presence');
const system = require('./local/system');
const search = require('./search');
search.configure({ settings, braveKey: () => providers.readKey('brave') });
const runner = require('./local/runner');
const github = require('./github');
const dashboard = require('./dashboard');
const desk = require('./local/desk');
const gpuReset = require('./local/gpu-reset');
const learn = require('./learn');
const video = require('./video');
const preview3d = require('./preview3d');
const nook = require('./nook');
const petcursor = require('./petcursor');
const mousewatch = require('./local/mousewatch');
const pagepreview = require('./pagepreview');
const blender = require('./local/blender');
const meshy = require('./meshy');
const piper = require('./local/piper'); // 🎙️ custom voice (Piper .onnx)
const actions = require('./actions'); // ⚡ your own "when this happens, do that" .md files
const actionSteps = require('./action-steps'); // ⚡ open / control / play / download steps
const localmusic = require('./local/localmusic'); // 🎶 your own music folder + downloads
const voicelines = require('./local/voicelines'); // 🐱 your own clips ("Mrrp") for moods and *mrrp* in answers
// 🧠 The system prompt and which services are on now
const { PERSONAS, SERVICE_LABELS, buildSystemPrompt, enabledServices } = require('./prompt');
preview3d.registerScheme(); // 🧊 must happen before the app is ready
preview3d.applyGpuChoice(settings.load().preview3dGpu); // 🎮 built-in graphics by default, so the model keeps the NVIDIA memory
learn.configure({ memoryDir: () => memory.memoryDir() });
runner.configure({ settings, memoryDir: () => memory.memoryDir() });
github.configure({ settings });

// The local tools read their folders from settings each time they run.
obsidian.configure(() => settings.load().obsidian);
pc.configure(() => settings.load().pcFolders);
code.configure(() => settings.load().codeEditor);

// 🎨 Images: before drawing, ask llama.cpp to unload every model on the graphics
// card. A chat model (~12-22 GB) + Z-Image (~12-19 GB) don't fit in 24 GB together. The model loads again by itself for the next answer.
// 🧠 Where the chat model runs (Settings → 🦙 Models → "Run the chat model on"):
//
//   auto  graphics card, and the models step aside while ComfyUI draws/animates
//   ram   system RAM, on the CPU: slower, the graphics card stays 100% free
//   (gpu  saved by versions before v0.64: works the same as auto)
//
// llama.cpp can't switch per answer: RAM mode starts llama-server with 0 GPU layers
// (src/local/llama-server.js), and "auto" unloads the models while ComfyUI draws.
let comfyBusy = 0;
const comfyJob = (on) => { comfyBusy = Math.max(0, comfyBusy + (on ? 1 : -1)); };

const unloadChatModels = () => localAi.unloadAll();
images.configure({
  settings,
  picturesPath: () => app.getPath('pictures'),
  unloadChatModel: unloadChatModels,
  jobState: comfyJob,
  getSignal: () => currentChat?.signal,
  // A finished picture goes to the big chat window (as an image card)
  // and to the floating cat's mini chat (as a small preview).
  onImages: ({ files, dataUrls, prompt, width, height }) => {
    const pics = files.map((file, i) => ({ file, dataUrl: dataUrls[i] }));
    if (win && !win.isDestroyed()) win.webContents.send('chat:image', { prompt, pics });
    if (buddyWin && !buddyWin.isDestroyed()) buddyWin.webContents.send('mini:image', { pic: pics[0] });
    alerts.actionFinished('🎨 Picture ready', files[0]);
    currentIo?.onImages?.(files); // e.g. Discord sends the picture back
    if (currentIo?.from !== 'discord') discordBot.alert('picture', '🎨 Your picture is ready.', files[0]);
    // Remember it as "the last picture", so "now make it pink" works next.
    try { return { imageId: attachments.addExistingImage(files[0], { width, height }).id }; } catch { return {}; }
  },
  // from_image: an attached picture id, "last", or one of our saved pictures.
  resolveImage: (ref) => {
    if (ref === 'last') return attachments.lastImage();
    const a = attachments.get(ref);
    if (a?.kind === 'image') return a;
    if (images.isOurPicture(ref) && fs.existsSync(ref)) return attachments.get(attachments.addExistingImage(ref).id);
    return null;
  }
});

// 🎬 Videos (src/video.js) share ComfyUI and the picture lookup with images.
video.configure({
  settings,
  unloadChatModel: unloadChatModels,
  jobState: comfyJob,
  getSignal: () => currentChat?.signal,
  captureIo: () => currentIo,
  // ❌ A background video failed: say so in the chat (or Discord).
  onVideoError: (err, { prompt, io }) => {
    if (err.name === 'AbortError') return;
    alerts.failed();
    if (io?.from === 'discord') { io.onVideoError?.(err.message); return; }
    if (win && !win.isDestroyed()) win.webContents.send('chat:media', { prompt, error: err.message });
  },
  onVideo: ({ files, prompt, io, seconds }) => {
    const main = files.mp4 || files.webm || files.webp || files.gif;
    const mime = { mp4: 'video/mp4', webm: 'video/webm', webp: 'image/webp', gif: 'image/gif' }[path.extname(main).slice(1)];
    const isVideo = /^video/.test(mime);
    const dataUrl = `data:${mime};base64,${fs.readFileSync(main).toString('base64')}`;
    // Background job: it arrives as its own new message (the chat may have moved on).
    if (io?.from !== 'discord' && win && !win.isDestroyed()) win.webContents.send('chat:media', { prompt, seconds, pics: [{ file: main, dataUrl, video: isVideo, gif: files.gif || '' }] });
    // The mini chat shows the looping .webp/.gif (an <img> plays those like a GIF).
    const loop = files.gif || files.webp;
    if (loop && buddyWin && !buddyWin.isDestroyed()) {
      buddyWin.webContents.send('mini:image', { pic: { file: loop, dataUrl: `data:image/${path.extname(loop).slice(1)};base64,${fs.readFileSync(loop).toString('base64')}` } });
    }
    alerts.actionFinished('🎬 Video ready', main);
    if (io?.from === 'discord') io.onBackgroundFiles?.([files.mp4 || files.gif || files.webp].filter(Boolean)); // Discord sends it back
    if (io?.from !== 'discord') discordBot.alert('picture', '🎬 Your video is ready.', files.gif || files.mp4 || main);
  },
  resolveImage: (ref) => {
    if (ref === 'last') return attachments.lastImage();
    const a = attachments.get(ref);
    if (a?.kind === 'image') return a;
    if (images.isOurPicture(ref) && fs.existsSync(ref) && /\.(png|jpe?g|webp)$/i.test(ref)) return attachments.get(attachments.addExistingImage(ref).id);
    return null;
  }
});

// 🔧 Tool steps for one message (Settings → Memory & Answers). A limit stops a model that loops forever.
const toolSteps = (s) => Math.round(Math.max(4, Math.min(60, Number(s.speed.toolSteps) || 24)));

let win = null;          // the chat window
let buddyWin = null;     // the small floating buddy (shown when minimized)
let tray = null;         // the tray icon
let quitting = false;    // true when the user really wants to quit
let currentChat = null;  // lets the Stop button cancel a reply

// When Windows starts the app at login, it passes --hidden so it starts quietly.
const startHidden = process.argv.includes('--hidden');

// ---------- Start with Windows ----------
// Only works in the installed version (not with "npm start").
function applyStartWithWindows(on) {
  if (!app.isPackaged) return;
  if (linux.isLinux) return linux.setAutostart(!!on);
  app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
}

// Only allow one copy of the app. Opening it again just shows the window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // "angry-blob-cat --toggle" = show or hide the window. On Linux you can put that on any key
  // in your desktop's own shortcut settings.
  app.on('second-instance', (_event, argv) => (argv.includes('--toggle') ? toggleWindow() : showWindow()));
}

// ---------- Window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 480,
    height: 680,
    minWidth: 340,
    minHeight: 380,
    title: 'Angry Blob Cat',
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png'),
    show: false, // shown once it's ready (or kept hidden when starting with Windows)
    backgroundColor: '#15151c',
    autoHideMenuBar: true,
    webPreferences: {
      // preload.js is the only bridge between the page and main.js.
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, // keeps the page sandboxed (safer)
      nodeIntegration: false
    }
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  applyGlass(settings.load().look);
  openLinksOutside(win);
  safely('spellcheck', () => spellcheck.attach(win));
  win.once('ready-to-show', () => {
    if (startHidden) showBuddy(); // started with Windows: just the buddy
    else win.show();
  });

  // The minimize button turns the window into the floating buddy.
  // Windows is shutting down or signing out (the app gets no normal goodbye then).
  win.on('session-end', () => modelLog.shutdown(llamaServer.status().running));
  win.on('minimize', (event) => {
    event.preventDefault();
    minimizeToBuddy();
  });

  // Clicking X hides the window to the tray instead of quitting.
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
}

// ---------- Floating buddy (minimize mode) ----------
//
//   [ Chat window ]  --click "–" or minimize-->  [ floating buddy ]
//   [ Chat window ]  <--------click buddy-------  [ floating buddy ]
//
// The buddy is a second window with no frame and a see-through background,
// so only the buddy shows. It stays on top of other windows.
// 📏 Size of the floating buddy (Settings → General, or Ctrl + mouse wheel on it).
// 1 = 140×150 window with a 120 px buddy. 2 = twice as big, and so on.
const BUDDY_BASE = { width: 140, height: 150 };
const buddyScale = () => Math.min(4, Math.max(0.75, Number(settings.load().buddy.size) || 1));
const buddySize = () => ({ width: Math.round(BUDDY_BASE.width * buddyScale()), height: Math.round(BUDDY_BASE.height * buddyScale()) });

function createBuddyWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const saved = settings.load().buddyPosition;
  buddyWin = new BrowserWindow({
    ...buddySize(),
    // Start where you last left it, or bottom-right of the screen.
    x: saved?.x ?? workArea.x + workArea.width - buddySize().width - 20,
    y: saved?.y ?? workArea.y + workArea.height - buddySize().height - 20,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  buddyWin.loadFile(path.join(__dirname, 'renderer', 'mini.html'));
  openLinksOutside(buddyWin);
  safely('spellcheck', () => spellcheck.attach(buddyWin));
  buddyWin.on('close', (event) => {
    if (!quitting) { event.preventDefault(); buddyWin.hide(); }
  });
}

// ---------- Mini chat box on the floating cat ----------
// Opening it makes the window taller. We keep the cat's bottom-center in
// the same spot, so the box grows up and out from the cat.
// The chat box sits under the buddy, so a bigger buddy needs a taller (and wider) window.
const chatSize = () => ({ width: Math.max(300, buddySize().width), height: 400 + Math.round(120 * (buddyScale() - 1)) });
let miniChatOpen = false;

// 📐 A whole-pixel number Electron accepts. Math.round(-0.4) gives "-0", and Electron's
// setPosition/setBounds crash on -0, NaN and decimals ("conversion failure"). `|| 0` turns -0/NaN into 0.
const px = (v) => Math.round(Number(v)) || 0;

// 🛟 Start one optional feature. If it breaks, log it and keep starting the rest
// (one broken feature must never stop the tray, hotkey or updater from starting).
function safely(name, fn) {
  try { return fn(); } catch (e) { console.error(`[startup] ${name} failed:`, e); return undefined; }
}

function resizeBuddy(size) {
  const b = buddyWin.getBounds();
  const centerX = b.x + b.width / 2;
  const bottom = b.y + b.height;
  const { workArea } = screen.getDisplayMatching(b);
  const x = Math.min(Math.max(Math.round(centerX - size.width / 2), workArea.x), workArea.x + workArea.width - size.width);
  const y = Math.min(Math.max(bottom - size.height, workArea.y), workArea.y + workArea.height - size.height);
  buddyWin.setBounds({ x: px(x), y: px(y), width: px(size.width), height: px(size.height) });
}

ipcMain.handle('mini:setChat', (_event, open) => {
  miniChatOpen = !!open;
  stopRoaming();
  resizeBuddy(open ? chatSize() : buddySize());
  if (open) buddyWin.focus(); // so you can type right away
});

// The mini box hands its question to the big chat window, so both share one conversation.
// files = 📎 attachments added in the mini box (already read and stored by attachments.js).
// While an answer is running, the big window queues it and asks it next.
ipcMain.handle('mini:send', (_event, text, files = []) => {
  win.webContents.send('mini:ask', { text, files });
  return { ok: true, queued: busy };
});

// "New" chat in the big window: the mini box forgets the old answer too.
ipcMain.handle('chat:cleared', () => buddyWin?.webContents.send('mini:clear'));

// 🗑️ Settings → Memory & Answers → "Delete saved chats". The chats are kept by the window
// (renderer.js); here we ask first and delete the copies of files you attached.
ipcMain.handle('chat:deleteSaved', async () => {
  const ok = await askUser('Delete your saved chats?\n\nThis removes the chat on screen, the last chat you could bring back, ' +
    'and the copies of files you attached. It can\'t be undone.\n\nMemories, notes and pictures you asked me to remember stay.', { defaultNo: true });
  if (!ok) return { ok: false };
  const files = attachments.deleteAll();
  buddyWin?.webContents.send('mini:clear');
  return { ok: true, files };
});

// ---------- Roaming: the cat scoots around when it's bored ----------
//
//   every 8-20 s, if: roaming is on, cat is showing, mini chat closed,
//                     not busy, and you haven't touched it for 30 s
//        |
//        v
//   pick a spot along the same height, then scoot there in little
//   hops (move... pause... move...) like a blob inching along
const ROAM_SPEED = 90;          // pixels per second while hopping
let roamTimer = null;
let roamAnim = null;
let lastTouched = 0;
let busy = false;

function stopRoaming() {
  if (roamAnim) { clearInterval(roamAnim); roamAnim = null; }
  buddyWin?.webContents.send('buddy:scoot', { moving: false });
}

function scheduleRoam() {
  clearTimeout(roamTimer);
  roamTimer = setTimeout(roamOnce, 8000 + Math.random() * 12000);
}

function roamOnce() {
  scheduleRoam();
  const s = settings.load();
  const bored = Date.now() - lastTouched > 30 * 1000;
  // No scooting while asleep or in focus mode (he holds perfectly still).
  if (!s.roam || s.buddy.focus || buddyAsleep || !buddyWin.isVisible() || miniChatOpen || busy || !bored || roamAnim) return;

  const b = buddyWin.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const minX = workArea.x;
  const maxX = workArea.x + workArea.width - b.width;
  // Scoot 80-300 px left or right (turning around at the screen edges).
  let distance = (80 + Math.random() * 220) * (Math.random() < 0.5 ? -1 : 1);
  if (b.x + distance < minX || b.x + distance > maxX) distance = -distance;
  const targetX = Math.min(Math.max(b.x + distance, minX), maxX);
  const dir = targetX < b.x ? 'left' : 'right';

  let x = b.x;
  let t = 0;
  buddyWin.webContents.send('buddy:scoot', { moving: true, dir });
  roamAnim = setInterval(() => {
    t += 16;
    // Hop for 400 ms, rest for 250 ms, repeat.
    const hopping = t % 650 < 400;
    if (hopping) {
      const step = (ROAM_SPEED * 16) / 1000;
      x += dir === 'left' ? -step : step;
      buddyWin.setPosition(px(x), px(b.y));
    }
    if ((dir === 'left' && x <= targetX) || (dir === 'right' && x >= targetX)) {
      stopRoaming();
      settings.save({ buddyPosition: { x: px(x), y: px(b.y) } });
    }
  }, 16);
}

// While the voice is reading an answer aloud, both cats move their mouths.
ipcMain.handle('buddy:talking', (_e, on) => setBuddyState(on ? 'talking' : 'idle'));

ipcMain.handle('buddy:touched', () => {
  lastTouched = Date.now();
  stopRoaming();
});

// ---------- Buddy moods (see src/renderer/buddy-moods.js) ----------
let buddyAsleep = false;

// Play a short reaction (happy, love, angry, startled...) in BOTH windows.
function reactBuddy(name) {
  for (const w of [win, buddyWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('buddy:react', name);
  }
}
ipcMain.handle('buddy:react', (_e, name) => reactBuddy(String(name)));

// The sleeping cat doesn't wander around.
ipcMain.handle('buddy:asleep', (_e, on) => { buddyAsleep = !!on; if (on) stopRoaming(); });

// Where the mouse is on screen, so the "stare" mood can follow it like a laser dot.
ipcMain.handle('cursor:point', () => screen.getCursorScreenPoint());

// Focus mode: he holds perfectly still (no moods, no roaming, no reactions).
function setFocusMode(on) {
  const next = settings.save({ buddy: { ...settings.load().buddy, focus: !!on } });
  stopRoaming();
  for (const w of [win, buddyWin]) w?.webContents.send('buddy:config', next.buddy);
  createTray.refresh?.();
  return next.buddy;
}
ipcMain.handle('buddy:focus', (_e, on) => setFocusMode(on));

// Ctrl + mouse wheel on the floating buddy: bigger / smaller in 10% steps.
ipcMain.handle('buddy:resize', (_e, step) => {
  const now = settings.load().buddy;
  const size = Math.round(Math.min(4, Math.max(0.75, (Number(now.size) || 1) + (step > 0 ? 0.1 : -0.1))) * 100) / 100;
  const next = settings.save({ buddy: { ...now, size } });
  for (const w of [win, buddyWin]) w?.webContents.send('buddy:config', next.buddy);
  resizeBuddy(miniChatOpen ? chatSize() : buddySize());
  return size;
});

function minimizeToBuddy() {
  win.hide();
  showBuddy();
}
// Show the buddy without stealing focus from what you're doing. In cat cursor mode the buddy IS the cat, so it stays away.
function showBuddy() { if (!petcursor.isOn()) buddyWin.showInactive(); }

// ---------- 🐾 Cat cursor mode (src/petcursor.js) ----------
// The buddy shrinks into the smoke when the cat comes, and grows out of it when the cat goes home.
const morphBuddy = (into) => buddyWin?.webContents.send('buddy:morph', into);
let morphTimer = null;
function buddyBox() { // the buddy itself, without the small chat box above it
  const b = buddyWin.getBounds(), s = buddySize();
  return { x: b.x + (b.width - s.width) / 2, y: b.y + b.height - s.height, ...s };
}
petcursor.configure({
  settings,
  icon: path.join(__dirname, '..', 'assets', 'icon-256.png'),
  onChange: () => createTray.refresh?.(),
  buddy: {
    box: () => (buddyWin?.isVisible() ? buddyBox() : null),
    home: () => (win?.isVisible() || !buddyWin ? null : buddyBox()),
    hide: () => {
      if (!buddyWin?.isVisible()) return;
      stopRoaming();
      morphBuddy('cat');
      clearTimeout(morphTimer);
      morphTimer = setTimeout(() => { if (petcursor.isOn()) buddyWin.hide(); }, 300);
    },
    show: () => {
      if (quitting || !buddyWin || win?.isVisible()) return;
      clearTimeout(morphTimer);
      buddyWin.showInactive();
      morphBuddy('buddy');
    }
  }
});
ipcMain.handle('pet:toggle', () => petcursor.toggle());

// Tell both windows what the buddy should look like right now.
// tool = the tool being used (if any), so the buddy can put on its
// reading glasses, laptop, headphones... while it works.
function setBuddyState(state, label = '', tool = '') {
  for (const w of [win, buddyWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('buddy:state', { state, label, tool });
  }
  // 🎮 Discord Rich Presence shows it on your profile too.
  presence.update({ state, label, music: state === 'idle' ? nowPlaying : '' });
  nook.react({ state }); // 🏠 and so does the character in the nook
  petcursor.react(state); // 🐾 and the cat on your desktop
}

function showWindow() {
  if (!win) return;
  if (buddyWin && buddyWin.isVisible()) buddyWin.hide();
  if (miniChatOpen) {
    miniChatOpen = false;
    resizeBuddy(buddySize());
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleWindow() {
  if (win && win.isVisible() && win.isFocused()) minimizeToBuddy();
  else showWindow();
}

// ---------- Tray icon ----------
function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'));
  tray = new Tray(icon);
  tray.setToolTip('Angry Blob Cat');
  const buildMenu = () => tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Angry Blob Cat', click: showWindow },
      { label: '🏠 The nook', type: 'checkbox', checked: nook.isOpen(), click: () => nook.toggle() },
      { label: '🐾 Cat cursor mode', type: 'checkbox', checked: petcursor.isOn(), click: () => petcursor.toggle() },
      { label: '🎯 Focus mode (hold still)', type: 'checkbox', checked: !!settings.load().buddy.focus, click: (item) => setFocusMode(item.checked) },
      ...(settings.load().wake.enabled ? [{ label: `👂 Listen for "${(wakeword.PHRASES[settings.load().wake.phrase] || wakeword.PHRASES.cat).label}"`, type: 'checkbox', checked: !settings.load().wake.paused, click: (item) => pauseWake(!item.checked) }] : []),
      ...(dashboard.info().running ? [{ label: '🌐 Open in browser', click: () => shell.openExternal(dashboard.link()) }] : []),
      ...(settings.load().services.control ? [{ label: '🛑 Stop computer control', click: stopControl }] : []),
      { label: '💤 Unload models now (free RAM + VRAM)', click: () => unloadNow() },
      ...(linux.isLinux || !mayHaveNvidia() ? [] : [{ label: '🛠️ GPU', submenu: [
        { label: 'Reset NVIDIA driver…', click: trayResetGpu },
        { label: 'Copy reset script to Desktop', click: trayCopyGpuScript }
      ] }]),
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } }
    ])
  );
  buildMenu();
  createTray.refresh = buildMenu; // re-draw the checkbox when focus mode changes elsewhere
  tray.on('click', toggleWindow); // left-click the icon to show/hide
}

// ---------- 📊 Memory use: chat chip, tray hover, taskbar hover + 📥 download bar ----------
//
//   every 5 s (every 2 s while a model downloads)
//     usage.snapshot() ─► chat window  'usage:update'  (chip under the header)
//                      ─► tray icon     hover text
//                      ─► taskbar button hover text + green progress bar while downloading
let usageTimer = null;
let lastUsage = null;
async function refreshUsage() {
  clearTimeout(usageTimer);
  let snap = null;
  try {
    snap = { ...await usage.snapshot(await localAi.modelStatus()), gpuWarning };
    lastUsage = snap;
    tray?.setToolTip(usage.tooltip(snap));
    if (win && !win.isDestroyed()) {
      if (process.platform === 'win32') win.setThumbnailToolTip(usage.tooltip(snap).replace(/\n/g, '  ·  '));
      win.setProgressBar(usage.downloadFraction(snap)); // -1 = no bar
      win.webContents.send('usage:update', snap);
    }
    if (buddyWin && !buddyWin.isDestroyed()) buddyWin.webContents.send('usage:update', snap);
  } catch { /* try again next time */ }
  usageTimer = setTimeout(refreshUsage, snap?.downloads.length ? 2000 : 5000);
}
ipcMain.handle('usage:get', async () => lastUsage || refreshUsage().then(() => lastUsage));

// 🎮 Is there a graphics card that llama.cpp can't use? (src/local/gpu.js)
//   the llama-server we started begins to answer ─► check ─► gpuWarning
//     ─► "⚠️ On the CPU" next to the memory numbers, and the reason in Settings → 🦙 Models
let gpuWarning = '';
let gpuCards = null; // the PC's cards, read once
async function checkGpu() {
  if (llamaServer.isHeld()) return; // llama.cpp is being updated: keep off its files
  try {
    const s = settings.load();
    if (!gpuCards) { gpuCards = await gpu.readCards(); createTray.refresh?.(); }
    if (!llamaServer.status().running) { gpuWarning = ''; return; } // started outside the app: maybe another llama-server
    const exe = llamaServer.findExe(s.llamacpp);
    const devices = await gpu.listDevices(exe);
    gpuWarning = gpu.warning({ devices, cards: gpuCards, s, flavor: exe ? llamaUpdate.flavorOfExe(exe, devices) : {} });
  } catch { gpuWarning = ''; } // can't tell: say nothing
}
// The driver reset is NVIDIA's. Offer it until we know there's no NVIDIA card in this PC.
const mayHaveNvidia = () => !gpuCards?.length || gpuCards.some((c) => c.vendor === 'nvidia');

// 💤 Unload every model now (tray, chip, Settings). They load again on the next message.
async function unloadNow() {
  await localAi.unloadAll(settings.load(), { force: true, why: 'you clicked Unload' }).catch(() => {});
  nook.react({ asleep: true });
  setTimeout(refreshUsage, 1500);
  return { ok: true };
}
ipcMain.handle('localai:unload', () => unloadNow());

// ⇄ Main + Second model (src/model-slots.js). The chat window's ⇄ button and /model call this.
//   {}                 swap: Second becomes Main, Main becomes Second
//   { pick: 'gemma' }  the model whose name has "gemma" in it becomes Main
// The old Main is unloaded first (local models only), so the new one gets the whole graphics card.
ipcMain.handle('models:swap', async (_event, { pick } = {}) => {
  const s = settings.load();
  let names = [];
  try { names = (await providers.listAll(s)).map((m) => m.id); } catch { /* llama.cpp off: swap by name only */ }
  const r = modelSlots.swap(s, { pick, names });
  if (!r.ok) return r;
  settings.save(r.changes);
  if (providers.isLocal(s.model) || providers.isStrata(s.model)) await localAi.unloadAll(settings.load(), { force: true, why: 'switching the Main model' }).catch(() => {});
  applyLlamaSettings(s, settings.load()); // ⚡ a speed-up can belong to one chat model only
  for (const w of [win, buddyWin]) w?.webContents.send('models:changed', { main: r.main, second: r.second });
  setTimeout(refreshUsage, 1500);
  return r;
});

// ---------- 🛠️ NVIDIA driver reset (tray → GPU) ----------
// Works even when the model can't answer, because it doesn't go through chat.
async function trayResetGpu() {
  const ok = await askUser(`Reset the NVIDIA driver and restart ${localAi.name()}?\n\n` +
    '• Windows will ask for admin rights.\n• Your screen goes black for a few seconds.\n' +
    '• Games or apps using the GPU may close.\n\nQuick tip: Win + Ctrl + Shift + B is a lighter reset to try first.');
  if (!ok) return;
  try {
    const r = await gpuReset.resetNvidiaDriver({ restartAi: () => localAi.restart() });
    dialog.showMessageBox({ type: 'info', title: 'NVIDIA driver reset',
      message: [r.result, r.ai].filter(Boolean).join('\n\n'), detail: r.details || '' });
  } catch (err) {
    dialog.showMessageBox({ type: 'error', title: 'NVIDIA driver reset', message: err.message });
  }
}

function trayCopyGpuScript() {
  try {
    const file = gpuReset.copyToDesktop(app.getPath('desktop'));
    dialog.showMessageBox({ type: 'info', title: 'Reset script copied',
      message: 'reset-nvidia-driver.cmd is on your Desktop.\n\nDouble-click it when the driver crashes and this app is frozen.', detail: file });
  } catch (err) {
    dialog.showMessageBox({ type: 'error', title: 'Reset script', message: err.message });
  }
}

// ---------- Global hotkey ----------
function registerHotkey(hotkey) {
  globalShortcut.unregisterAll();
  registerStopHotkey();
  const petKey = settings.load().petCursor.hotkey;
  if (petKey && petKey !== hotkey) { try { globalShortcut.register(petKey, () => petcursor.toggle()); } catch { /* invalid or taken */ } }
  try {
    return globalShortcut.register(hotkey, toggleWindow);
  } catch {
    return false; // the hotkey text was not valid
  }
}

// ---------- 🛑 Computer control: the Stop hotkey and the red banner ----------
//   Ctrl + Shift + Backspace (or tray → Stop computer control)
//     ─► stops the answer now ─► no more clicks/typing in this answer ─► banner goes away
function stopControl() {
  control.halt();
  currentChat?.abort();
  hideControlBanner();
  alerts.notify('🛑 Stopped', 'Computer control stopped. Nothing else will be clicked or typed.');
}
function registerStopHotkey() {
  const s = settings.load();
  if (!s.services.control) return;
  try { globalShortcut.register(s.control?.stopHotkey || 'Control+Shift+Backspace', stopControl); } catch { /* invalid or taken */ }
}

// A thin red bar at the top of the screen while the cat is clicking or typing,
// so you always know it's in control and how to stop it. Clicks go through it.
let controlBanner = null;
function showControlBanner(text) {
  const stopKeys = (settings.load().control?.stopHotkey || 'Control+Shift+Backspace').replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ');
  const label = `🖱️ ${text}  ·  🛑 ${stopKeys} to stop`;
  if (!controlBanner || controlBanner.isDestroyed()) {
    const { width } = screen.getPrimaryDisplay().workAreaSize;
    controlBanner = new BrowserWindow({
      width: 620, height: 34, x: Math.round((width - 620) / 2), y: 4, frame: false, resizable: false, movable: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, transparent: true, hasShadow: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    controlBanner.setAlwaysOnTop(true, 'screen-saver');
    controlBanner.setIgnoreMouseEvents(true);
    controlBanner.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
      '<body style="margin:0;font:600 14px system-ui,sans-serif;background:transparent">' +
      '<div id="t" style="background:#c62828;color:#fff;border-radius:8px;height:34px;line-height:34px;text-align:center;' +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 12px"></div></body>'));
  }
  const set = () => controlBanner.webContents.executeJavaScript(`document.getElementById('t').textContent = ${JSON.stringify(label)}`).catch(() => {});
  if (controlBanner.webContents.isLoading()) controlBanner.webContents.once('did-finish-load', set); else set();
  controlBanner.showInactive();
}
function hideControlBanner() { if (controlBanner && !controlBanner.isDestroyed()) controlBanner.hide(); }

// ---------- IPC: requests coming from the chat window ----------
ipcMain.handle('settings:get', () => settings.load());

// 🦙 llama.cpp settings changed (its folders, memory model, RAM mode, or the chat model a speed-up
// belongs to): restart llama-server if needed, then check again so the model list follows.
function applyLlamaSettings(before, next) {
  llamaServer.ensureEmbed(next).catch(() => {}); // 🧠 memory search moves (card ↔ RAM) only if its own settings changed
  if (llamaServer.configKey(before) === llamaServer.configKey(next)) return;
  llamaServer.applySettings(next).catch(() => {}).finally(() => { aiUp = null; checkAiNow(); });
}

ipcMain.handle('settings:save', (_event, changes) => {
  const before = settings.load();
  const next = settings.save(modelSlots.keepBoth(before, changes));
  if ('startWithWindows' in changes) applyStartWithWindows(next.startWithWindows);
  if ('preview3dGpu' in changes) preview3d.setWindowsGpuPreference(next.preview3dGpu).catch(() => {}); // used from the next start
  if ('character' in changes) {
    for (const w of [win, buddyWin]) w?.webContents.send('character:changed');
  }
  if ('look' in changes) {
    applyGlass(next.look);
    for (const w of [win, buddyWin]) w?.webContents.send('look:changed', next.look);
  }
  if ('buddy' in changes) {
    for (const w of [win, buddyWin]) w?.webContents.send('buddy:config', next.buddy);
    if (before.buddy.size !== next.buddy.size && buddyWin) resizeBuddy(miniChatOpen ? chatSize() : buddySize());
    createTray.refresh?.();
  }
  if ('character' in changes || 'theme' in changes) nook.characterChanged();
  if ('nook' in changes) nook.applySettings();
  if ('petCursor' in changes) petcursor.applySettings(before.petCursor, next.petCursor);
  if ('character' in changes && before.character !== next.character && next.petCursor.animal === 'auto') petcursor.characterChanged();
  if ('discord' in changes) {
    // Restart the bot only if something it uses at login changed.
    const key = (d) => JSON.stringify([d.enabled, d.ownerId]);
    if (key(before.discord) !== key(next.discord)) discordBot.start();
    if (JSON.stringify(before.discord.presence) !== JSON.stringify(next.discord.presence)) presence.restart();
  }
  if ('theme' in changes) {
    for (const w of [win, buddyWin]) w?.webContents.send('theme:changed', next.theme);
  }
  // 🌐 Restart the browser dashboard if its settings changed.
  if ('dashboard' in changes && JSON.stringify(before.dashboard) !== JSON.stringify(next.dashboard)) {
    dashboard.start().then(() => createTray.refresh?.()).catch(() => {});
  }
  // 🖱️ Computer control switched on or off: the Stop hotkey and tray item follow.
  if ('services' in changes && before.services.control !== next.services.control) createTray.refresh?.();
  if ('wake' in changes && JSON.stringify(before.wake) !== JSON.stringify(next.wake)) {
    win?.webContents.send('wake:changed', next.wake);
    createTray.refresh?.();
  }
  applyLlamaSettings(before, next);
  // 🧩 Connect or disconnect the MCP tool servers when their switch changes.
  if ('services' in changes && before.services.mcp !== next.services.mcp) {
    if (next.services.mcp) mcp.start().catch(() => {});
    else mcp.stop().then(() => tools.setExternal({}));
  }
  let ok = registerHotkey(next.hotkey);
  let saved = next;
  // A new shortcut that doesn't work: go back to the one that did, instead of having none.
  if (!ok && next.hotkey !== before.hotkey) {
    saved = settings.save({ hotkey: before.hotkey });
    registerHotkey(before.hotkey);
  } else if (!('hotkey' in changes)) ok = true;
  return { settings: saved, hotkeyOk: ok };
});

// ---------- Waiting for llama.cpp ----------
// The app starts llama-server itself, and a big model folder can take a moment,
// so one check at startup isn't enough. We keep asking until it answers:
//
//   app starts ─► ask llama.cpp ─► no answer? start llama-server, ask again in 2 s
//                     │                        (for 2 min), then every 15 s
//                     └─ answers ─► tell the window (it reloads the model list)
//                                 ─► warm up the model, build the memory index
//
// After that we keep checking every 30 s, so if llama-server stops or restarts
// the window finds out by itself.
let aiUp = null;               // null = don't know yet
let memoryUp = false;          // 🧠 the memory-search server answers
let llamaStarting = null;      // llama-server is being started
let aiTimer = null;
const aiStarted = Date.now();

async function checkAiNow() {
  const s = settings.load();
  let models = [];
  let up = false;
  try { models = await localAi.listModels(s); up = true; } catch { up = false; }
  // 🦙 llama.cpp isn't answering: start llama-server (if the app manages it and it isn't running).
  if (!up && !llamaServer.status().running && !llamaStarting) {
    llamaStarting = llamaServer.start(s).finally(() => { llamaStarting = null; });
  }
  // 🧠 The memory-search server next door: keep it running (also next to your own llama-server),
  // and build the memory index the moment it's ready (the first start downloads the model).
  llamaServer.ensureEmbed(s).catch(() => {});
  const memUp = (await localAi.memoryStatus(s).catch(() => ({}))).ready;
  if (memUp && !memoryUp) memory.scheduleIndex(1000);
  memoryUp = !!memUp;
  if (up !== aiUp) {
    aiUp = up;
    win?.webContents.send('localai:up', { up, models });
    if (up) {
      checkGpu().catch(() => {});
      // Only a local model can be warmed up (a cloud or other-server model has nothing to load here).
      const first = models.find((m) => !/embed/i.test(m));
      if (s.speed.warmUp && providers.isLocal(s.model || first)) localAi.warmUp(s.model || first, s);
      memory.scheduleIndex(2000);
    }
  }
  return { up, models };
}

function watchAi() {
  clearTimeout(aiTimer);
  checkAiNow().finally(() => {
    const delay = aiUp ? 30000 : (Date.now() - aiStarted < 120000 ? 2000 : 15000);
    aiTimer = setTimeout(watchAi, delay);
  });
}

// The window's ↻ button: check right now.
ipcMain.handle('localai:check', () => checkAiNow());

ipcMain.handle('models:list', async () => localAi.listModels());
// 🦙 Local AI status for Settings → Services (which one, is it up, did the app start it).
ipcMain.handle('localai:status', async () => {
  const s = settings.load();
  // needed: your Main model runs on llama.cpp (not on Strata, a cloud service or another server)
  return { up: await localAi.online(s), needed: providers.isLocal(s.model), gpuWarning, server: llamaServer.status(),
    exe: llamaServer.findExe(s.llamacpp), models: llamaServer.scanModels(s.llamacpp?.modelsDir).length,
    modelsDir: s.llamacpp?.modelsDir || '', modelsDirFound: llamaServer.isFolder(s.llamacpp?.modelsDir) };
});
ipcMain.handle('localai:restart', async () => {
  let s = settings.load();
  // "Start llama-server for me" is off. A server of your own answers? Leave it alone.
  // Nothing answers? You pressed the button to get it running, so switch the setting on again.
  const wake = s.llamacpp?.manage === false;
  if (wake && await localAi.online(s)) return { ok: false, message: 'You run llama-server yourself: restart it there.' };
  if (wake) s = settings.save({ llamacpp: { ...s.llamacpp, manage: true } });
  llamaStarting = llamaServer.restart(s).finally(() => { llamaStarting = null; }); // the 15-second check mustn't start a second one
  const r = await llamaStarting;
  if (wake && r.ok) r.message = 'I switched "Start llama-server for me" on again.';
  aiUp = null; checkAiNow();
  return r;
});
// 📥 Settings → 🦙 Models: what's there, suggestions, download / pause / delete.
ipcMain.handle('localai:models', () => localAi.modelList());
ipcMain.handle('localai:memory', () => localAi.memoryStatus());
ipcMain.handle('localai:download', async (_e, id) => {
  try { await localAi.download(id); return { ok: true }; } catch (err) { return { ok: false, message: err.message }; }
});
ipcMain.handle('localai:pause', async (_e, id) => { await localAi.pauseDownload(id); return { ok: true }; });
ipcMain.handle('localai:remove', async (_e, id) => {
  const ok = await askUser(`Delete the model "${id}" from your PC?\n\nYou can download it again later.`);
  if (!ok) return { ok: false, message: 'Kept.' };
  try { await localAi.removeModel(id); aiUp = null; checkAiNow(); return { ok: true }; } catch (err) { return { ok: false, message: err.message }; }
});
ipcMain.handle('localai:pickCache', async () => (await pickFolder('Pick the folder for downloaded models')) || '');
ipcMain.handle('localai:openLog', () => shell.openPath(llamaServer.status().log));
// 📒 Every model load and unload, with date and time (src/local/model-log.js).
ipcMain.handle('localai:openLoadLog', () => shell.openPath(modelLog.path()));
ipcMain.handle('localai:pickExe', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: linux.isLinux ? 'Find llama-server' : 'Find llama-server.exe',
    properties: ['openFile'], filters: [{ name: 'llama-server', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }] });
  return canceled ? '' : filePaths[0];
});
ipcMain.handle('localai:pickDraft', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Pick a small helper model (.gguf)',
    properties: ['openFile'], filters: [{ name: 'GGUF model', extensions: ['gguf'] }] });
  return canceled ? '' : filePaths[0];
});
ipcMain.handle('localai:pickModels', async () => (await pickFolder('Pick your folder of .gguf models')) || '');

// ---------- ⚡ Strata (Settings → 🦙 Models → ⚡ Strata) ----------
//
//   [Switch to Strata] ─► what will it download? (changes nothing) ─► Yes/No
//        ─► download, prepare, start ─► answers? ─ yes ─► it becomes Main, your old Main becomes Second
//                                          └─ no ──► the reason; nothing changes
//   [Back to llama.cpp] ─► your old Main is Main again ─► Strata stops
const strataModels = (s) => {
  const mine = strata.localFiles(llamaServer.cacheEnv(s.llamacpp).LLAMA_CACHE || '');
  return [...mine, ...strata.MODELS];
};
ipcMain.handle('strata:status', async () => {
  const s = settings.load();
  return { installed: !!strata.find(s), install: strata.INSTALL, models: strataModels(s), settings: s.strata, busy: strataBusy || strata.isStarting(), starting: strata.isStarting(),
    stillRuns: !s.strata.on && !strataBusy && strata.inUse(), ...await strata.health(s),
    folder: s.strata.dataDir || (s.llamacpp.cacheDir ? path.join(s.llamacpp.cacheDir, 'strata') : '') };
});
let strataBusy = false;
const strataSay = (text) => win?.webContents.send('strata:progress', text);
// The switch is done (or failed): memory search follows the saved settings again.
function embedFollows() {
  llamaServer.holdEmbedInRam(false);
  llamaServer.ensureEmbed(settings.load()).catch(() => {});
}
ipcMain.handle('strata:use', async (_e, choice = {}) => {
  if (strataBusy) return { ok: false, message: 'Strata is already being set up.' };
  strataBusy = true;
  try {
    const s = settings.load();
    const model = strataModels(s).find((m) => m.id === choice.model);
    if (!model) return { ok: false, message: 'Pick a model first.' };
    const next = { ...s.strata, model: model.id, modelPath: model.path || '', dataDir: String(choice.dataDir || '').trim(),
      contextSize: Math.min(262144, Math.max(8192, Math.round(Number(choice.contextSize)) || 65536)) };
    const trial = { ...s, strata: { ...next, on: true } };
    strataSay('🔎 Asking Strata what it needs…');
    const plan = await strata.check(trial);
    const ok = await askUser(`Switch the chat engine to Strata?\n\nModel: ${model.name}\n${plan.text}` +
      `${plan.warnings.length ? `\n\nStrata says:\n${plan.warnings.map((w) => `• ${w}`).join('\n')}` : ''}\n\n` +
      'Your llama.cpp models stay on this PC. Memory search keeps using llama.cpp.');
    if (!ok) return { ok: false, message: 'Nothing was changed.' };
    await localAi.unloadAll(s, { force: true, why: 'switching to Strata' }).catch(() => {});
    if (next.dataDir) fs.mkdirSync(next.dataDir, { recursive: true });
    // 🧠 Memory search leaves the card first: Strata measures the free space when it starts.
    llamaServer.holdEmbedInRam(true);
    await llamaServer.ensureEmbed(s).catch(() => {});
    const start = strata.start(trial, { onLine: strataSay });
    strataSay('Starting Strata…'); // now there is something to cancel
    await start;
    // Read the settings again: a download can take an hour, and you may have changed something.
    const now = settings.load();
    const old = providers.isStrata(now.model) ? now.strata.before : now.model;
    const second = providers.isStrata(now.model) ? now.routing.fallbackModel : (old || now.routing.fallbackModel);
    const saved = settings.save({ strata: { ...next, on: true, before: old || '' }, model: strata.spec(trial), routing: { fallbackModel: second } });
    applyLlamaSettings(now, saved);
    for (const w of [win, buddyWin]) w?.webContents.send('models:changed', { main: saved.model, second });
    return { ok: true, message: `✅ Strata answers now. ⇄ switches to ${modelSlots.short(second) || 'your Second model, once you pick one'}.` };
  } catch (err) { return { ok: false, message: err.message }; } finally { strataBusy = false; embedFollows(); setTimeout(refreshUsage, 1500); }
});
// ✋ Ends a start that is going on, also one a chat message began.
ipcMain.handle('strata:cancel', () => strata.cancel());
ipcMain.handle('strata:off', async () => {
  if (strataBusy) return { ok: false, message: 'Strata is still being set up. Wait until it is done, or press Cancel.' };
  const s = settings.load();
  const keep = (id) => (providers.isStrata(id) ? '' : id);
  const main = keep(s.model) || s.strata.before || keep(s.routing.fallbackModel) || '';
  const second = keep(s.routing.fallbackModel);
  // Going back needs llama.cpp: start it, unless a llama-server of your own answers already.
  const wake = s.llamacpp.manage === false && (!main || providers.isLocal(main)) && !(await localAi.online(s));
  const saved = settings.save({ ...(wake ? { llamacpp: { ...s.llamacpp, manage: true } } : {}), strata: { on: false }, model: main, routing: { fallbackModel: second === main ? '' : second, quickModel: keep(s.routing.quickModel) } });
  llamaServer.holdEmbedInRam(true); // stay in RAM until Strata has left the card
  applyLlamaSettings(s, saved);
  for (const w of [win, buddyWin]) w?.webContents.send('models:changed', { main, second: saved.routing.fallbackModel });
  // Didn't stop? Then memory search stays in RAM too: Strata still fills the card.
  try { await strata.stop(s); } catch (err) { return { ok: false, message: `Back on llama.cpp, but Strata did not stop: ${err.message.replace(/\.+$/, '')}. Press "Stop Strata" to try again.` }; }
  embedFollows();
  setTimeout(refreshUsage, 1500);
  return { ok: true, message: `✅ Back on llama.cpp (${modelSlots.short(main) || 'pick a model at the top'}).${wake ? ' I switched "Start llama-server for me" on again.' : ''}` };
});
ipcMain.handle('strata:openLog', () => shell.openPath(strata.log()));
ipcMain.handle('strata:pickFolder', async () => (await pickFolder('Pick a folder for Strata\'s files')) || '');

// ---------- 🔄 llama.cpp update check (Settings → 🦙 Models → 🦙 llama.cpp) ----------
//
//   2 min after start, then every 6 h: last check > 24 h ago? ─► ask GitHub (src/local/llama-update.js)
//     newer build that is at least "minAgeDays" old ─► one Windows notification per build
//   Check now / Update / Undo last update buttons ─► the IPC calls below
// The last answer is kept in llama-update.json (not settings.json: saving settings can restart llama-server).
const llamaUpdateFile = () => path.join(app.getPath('userData'), 'llama-update.json');
function llamaUpdateState() { try { return JSON.parse(fs.readFileSync(llamaUpdateFile(), 'utf8')); } catch { return {}; } }
function saveLlamaUpdateState(st) { try { fs.writeFileSync(llamaUpdateFile(), JSON.stringify(st, null, 2)); } catch { /* read-only: check again next time */ } }
function llamaUpdateView(extra = {}) {
  const s = settings.load();
  const exe = llamaServer.findExe(s.llamacpp);
  return { ...llamaUpdateState(), ...extra, prefs: s.llamaUpdates, backup: llamaUpdate.backupInfo(exe), busy: llamaUpdate.isBusy() };
}
async function checkLlamaUpdate({ notify = false } = {}) {
  const s = settings.load();
  const exe = llamaServer.findExe(s.llamacpp);
  const result = await llamaUpdate.check({ exe, devices: await gpu.listDevices(exe), serverUrl: s.llamacpp?.url, minAgeDays: s.llamaUpdates?.minAgeDays ?? 3 });
  const st = { ...llamaUpdateState(), lastCheck: new Date().toISOString(), result };
  if (notify && result.newer && result.latest && st.notified !== result.latest.build) {
    st.notified = result.latest.build;
    alerts.notify('🦙 llama.cpp update', `${result.message} Settings → 🦙 Models has an Update button.`);
  }
  saveLlamaUpdateState(st);
  const view = llamaUpdateView();
  if (win && !win.isDestroyed()) win.webContents.send('llamaupdate:status', view);
  return view;
}
function dailyLlamaUpdateCheck() {
  const s = settings.load();
  if (s.llamaUpdates?.check === false || llamaUpdate.isBusy()) return;
  const last = Date.parse(llamaUpdateState().lastCheck || 0) || 0;
  if (Date.now() - last < 24 * 60 * 60 * 1000) return;
  checkLlamaUpdate({ notify: true }).catch(() => {});
}
ipcMain.handle('llamaupdate:get', () => llamaUpdateView());
ipcMain.handle('llamaupdate:check', () => checkLlamaUpdate());
ipcMain.handle('llamaupdate:prefs', (_e, prefs = {}) => {
  const days = Math.min(60, Math.max(0, Math.round(Number(prefs.minAgeDays))));
  settings.save({ llamaUpdates: { check: prefs.check !== false, minAgeDays: Number.isFinite(days) ? days : 3 } });
  return llamaUpdateView();
});
// Both servers stay stopped while files are replaced; afterwards the usual 30-second check takes over.
const llamaHold = () => llamaServer.hold('llama.cpp is being updated. It starts again by itself in a moment.');
const llamaRelease = async () => { await llamaServer.hold(''); aiUp = null; await llamaServer.start(settings.load()).catch(() => {}); checkAiNow(); };
const llamaProgress = (text) => { if (win && !win.isDestroyed()) win.webContents.send('llamaupdate:progress', text); };
ipcMain.handle('llamaupdate:run', async () => {
  const s = settings.load();
  const exe = llamaServer.findExe(s.llamacpp);
  const { result } = llamaUpdateState();
  if (!result?.latest) return { ok: false, message: 'Click "Check now" first.' };
  if (aiUp && !llamaServer.status().running) return { ok: false, message: 'llama-server was started outside the app. Close it first (or tick "Start llama-server for me"), then try again.' };
  const from = result.installed ? `b${result.installed}` : 'your build';
  const ok = await askUser(`Update llama.cpp ${from} → ${result.latest.tag}?\n\nllama-server stops for a minute or two while the files are replaced. The old files are kept, so "Undo last update" can put them back.`);
  if (!ok) return { ok: false, message: 'Not updated.' };
  try {
    const r = await llamaUpdate.update({ exe, latest: result.latest, installed: result.installed, serverUrl: s.llamacpp?.url,
      stopServers: llamaHold, startServers: llamaRelease, onProgress: llamaProgress });
    saveLlamaUpdateState({ ...llamaUpdateState(), result: { ...result, installed: r.to, newer: false, message: r.message } });
    return { ok: true, message: r.message, view: llamaUpdateView() };
  } catch (err) {
    if (llamaServer.isHeld()) await llamaRelease();
    return { ok: false, message: err.message, view: llamaUpdateView() };
  }
});
ipcMain.handle('llamaupdate:undo', async () => {
  const exe = llamaServer.findExe(settings.load().llamacpp);
  const b = llamaUpdate.backupInfo(exe);
  if (!b) return { ok: false, message: 'There is no backup to go back to.' };
  const ok = await askUser(`Go back to llama.cpp ${b.from ? `b${b.from}` : 'the old build'}?\n\nllama-server stops for a moment.`);
  if (!ok) return { ok: false, message: 'Kept the new one.' };
  try {
    const r = await llamaUpdate.rollback({ exe, stopServers: llamaHold, startServers: llamaRelease });
    saveLlamaUpdateState({ ...llamaUpdateState(), result: null });
    return { ok: true, message: r.message, view: llamaUpdateView() };
  } catch (err) {
    if (llamaServer.isHeld()) await llamaRelease();
    return { ok: false, message: err.message, view: llamaUpdateView() };
  }
});

// Models plus what each can do (tools, vision, thinking), for the marked drop-down.
// Includes an OpenAI-compatible server's models and ☁️ cloud services, when you turned those on.
ipcMain.handle('models:info', async () => providers.listAll(settings.load()));
// 👀 Which model will look at pictures (for the Vision badge in Settings).
ipcMain.handle('vision:status', async (_e, model) => {
  const s = settings.load();
  return localAi.visionStatus(model === undefined ? s : { ...s, vision: { ...s.vision, model } });
});
// weakKeys: this PC has nothing to lock keys with, so Settings shows a warning
const keyStatus = () => ({ weakKeys: !secrets.strong(), braveKey: providers.hasKey('brave'), openaiKey: providers.hasKey('openai'), meshyKey: providers.hasKey('meshy') });
ipcMain.handle('providers:status', () => keyStatus());
ipcMain.handle('providers:saveKey', (_e, kind, key) => { providers.saveKey(kind, key); return keyStatus(); });
// ☁️ Cloud services (src/cloud.js). The window sends a key in, and only ever gets "saved: yes or no" back.
ipcMain.handle('cloud:status', () => providers.cloudStatus(settings.load()));
ipcMain.handle('cloud:set', (_e, id, changes) => {
  try {
    const own = providers.cloudChange(id, changes);
    const s = settings.load();
    settings.save(id === 'claude' ? { providers: { claude: { ...s.providers.claude, ...own } } } : { cloud: { [id]: { ...s.cloud[id], ...own } } });
    return { ok: true, services: providers.cloudStatus(settings.load()) };
  } catch (err) { return { ok: false, error: err.message, services: providers.cloudStatus(settings.load()) }; }
});
ipcMain.handle('cloud:check', (_e, id) => providers.cloudCheck(id));
// 🧱 Is Blender found? (Settings → Services → Blender shows the answer.)
ipcMain.handle('blender:info', async (_e, exePath) => {
  if (exePath !== undefined) settings.save({ blender: { ...settings.load().blender, exePath: String(exePath || '').trim() } });
  return blender.info();
});
ipcMain.handle('models3d:openFolder', async () => { const dir = blender.workFolder(); await shell.openPath(dir); return dir; });

// Ask you yes/no in a pop-up before the assistant changes anything.
async function askUser(text, { defaultNo = false } = {}) {
  // Attach the pop-up to whichever window you can see (the big chat or the floating cat).
  const parent = win.isVisible() ? win : buddyWin;
  const { response } = await dialog.showMessageBox(parent, {
    type: 'question',
    buttons: ['Yes, do it', 'No'],
    defaultId: defaultNo ? 1 : 0,
    cancelId: 1,
    title: 'Angry Blob Cat wants to do something',
    message: text
  });
  return response === 0;
}

//
// The "tool loop":
//   ask model -> did it call tools? -- no --> done, show the answer
//                       | yes
//                       v
//            run each tool, add results to the conversation, ask model again
// ---------- The chat engine ----------
//
// Used by the chat window AND by Discord. `io` says where things go:
//   io.onToken(piece)    each new piece of the answer (streaming)
//   io.onTool(label)     a tool started ("🔧 Checking the hardware")
//   io.askUser(text)     yes/no before an action (pop-up, or Discord buttons)
//   io.onImages(files)   a picture was drawn during this answer
//   io.guest / io.from   who's asking ('app' | 'discord') and whether they're a guest
//   io.extraSystem       extra instructions (e.g. "you're replying on Discord")
let currentIo = null; // the answer being made right now (only one at a time)

// The tools sent this round: the picked services, plus tools_enable for the ones left out.
function offeredTools(enabled, active) {
  const defs = tools.definitions(active);
  const missing = toolpick.leftOut(enabled, active);
  if (missing.length) defs.push(toolpick.enableToolDefinition(missing));
  return defs;
}
async function runChat(history, io) {
  const s = settings.load();
  const enabled = enabledServices(s, io);
  currentChat = new AbortController();
  currentIo = io;
  control.newAnswer(); // a new answer may control the PC again (after a Stop)
  // ⚡ Only the newest messages of a long chat (old ones slow every answer down).
  const recent = history.slice(-(s.speed.historyLimit || 30));
  // 🧩 "/btw …" or one of your plugins ("/eli5 …")? Its instructions go on the end of this message (src/plugins.js).
  //   /btw = side question: no tools, short answer (the chat window keeps it out of the history).
  const newest = recent[recent.length - 1];
  const plug = newest?.role === 'user' ? plugins.applyToMessage(String(newest.content || '')) : { text: '' };
  if (newest?.role === 'user' && plug.text !== newest.content) recent[recent.length - 1] = { ...newest, content: plug.text, original: plug.query };
  if (plug.plugin) io.onTool?.(`🧩 /${plug.plugin}`);
  // 📘 "/skill-name …" or a skill's "when:" phrase: its how-to goes on the end of this message (src/skills.js).
  // Otherwise the model can still pick one by itself with skill_use.
  let skillText = '';
  if (newest?.role === 'user' && enabled.skills && !plug.plugin && !plug.side) {
    const hit = skills.applyToMessage(String(newest.content || ''));
    if (hit.skill) {
      recent[recent.length - 1] = { ...newest, content: hit.text, original: hit.query };
      io.onTool?.(`📘 Skill: ${hit.skill.name}`);
      skillText = hit.skill.prompt;
    }
  }
  // ⚡ prompt "..." steps of your actions: added to this message (this PC's chats only).
  if (io.from === 'app' && actionPrompts.length && recent[recent.length - 1]?.role === 'user') {
    const m = recent[recent.length - 1];
    recent[recent.length - 1] = { ...m, content: `${m.content}\n\n${actionPrompts.join('\n')}`, original: m.original ?? m.content };
    actionPrompts = [];
  }
  // ⚡ Only send the services this message is about (src/toolpick.js). The model can ask
  // for the rest with tools_enable. Settings → Memory & Answers can turn this off.
  const active = plug.side ? {}
    : s.speed.toolPicking === false
      ? { ...enabled }
      : toolpick.pick(enabled, history.filter((m) => m.role === 'user').map((m) => String(m.content || '')));
  // 📘 A started skill brings the tools it names, even if your words didn't ("it looks flat" ─► page_preview_look).
  if (skillText) Object.assign(active, toolpick.named(enabled, skillText, (name) => tools.getTool(name)?.service));
  // 🧩 Which model answers (src/providers.js): your pick, or the quick model for a
  // short everyday message if you set one. The default is always a local model.
  // A short or old name (e.g. "gpt-oss:20b") finds the closest llama.cpp model.
  let spec = await providers.routeSpec(s, providers.chooseModel(s, {
    text: String(history[history.length - 1]?.content || ''),
    attachments: !!history[history.length - 1]?.attachments?.length,
    active
  }));
  // 💭 The thinking level for a model and a question: your setting, or picked per message on Auto (src/thinkpick.js).
  const thinkFor = (sp, text, files = false) => thinkpick.level(s.speed.thinking,
    { model: providers.parseSpec(sp).name, text, attachments: files, extraArgs: s.llamacpp?.extraArgs });
  const asked = String(history[history.length - 1]?.content || '');
  // 🎒 The last answer's tool steps, when this message carries on with it (src/carry.js).
  const steps = io.from === 'app' && !plug.side ? carry.from(history, asked) : [];
  const askedFiles = !!history[history.length - 1]?.attachments?.length;
  // 📎 Attached files become text the model can read. Pictures:
  //   the answering model can see (👀, e.g. a Qwen-VL .gguf + mmproj) ─► sent to it as images
  //   it can't (gpt-oss)                                             ─► the vision model describes them first
  // Descriptions are remembered, so older messages don't get looked at again.
  const hasPictures = recent.some((m) => m.role === 'user' && m.attachments?.length);
  const native = hasPictures && await providers.canSee(s, spec);
  for (let i = 0; i < recent.length; i++) {
    const m = recent[i];
    if (m.role !== 'user' || !m.attachments?.length) { recent[i] = { role: m.role, content: m.content, ...(m.original !== undefined ? { original: m.original } : {}) }; continue; }
    const out = await attachments.expand(m, {
      native,
      onLook: () => { setBuddyState('thinking', '👀 Looking at your picture…', 'image_look'); io.onTool?.('👀 Looking at your picture'); }
    });
    recent[i] = native
      ? { role: 'user', content: out.content, ...(out.images.length ? { images: out.images } : {}), original: m.original ?? m.content }
      : { role: 'user', content: out, original: m.original ?? m.content };
  }
  // 🧠 Add the time and any matching memories/notes to the NEWEST message only.
  const last = recent[recent.length - 1];
  if (last?.role === 'user') {
    const recall = io.guest ? '' : await memory.recall(last.original ?? last.content).catch(() => '');
    const before = carry.note(steps, carry.roomFor({ cloud: providers.isCloud(spec), contextSize: providers.contextSize(s, spec) }));
    const extra = `\n\n[Time now: ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}]` + recall + before;
    recent[recent.length - 1] = { role: 'user', content: last.content + extra, ...(last.images ? { images: last.images } : {}) };
  }
  for (const m of recent) delete m.original;
  // 🧩 Plugins you switched on (mode: toggle) add their instructions to the system prompt.
  const system = buildSystemPrompt(s, active, enabled) + plugins.activePrompt(s) + (io.extraSystem ? `\n\n${io.extraSystem}` : '');
  const messages = [{ role: 'system', content: system }, ...recent];
  // 🔧 A model that can't use tools would fail with "does not support tools".
  // Ask first; if it says no, chat without tools instead of failing.
  const toolsAllowed = async (sp) => !plug.side && (await providers.canUseTools(s, sp)) !== false && Object.values(enabled).some(Boolean);
  let anyTools = await toolsAllowed(spec);
  // In RAM? Only when RAM mode is set (llama-server starts with 0 GPU layers then).
  const ram = providers.isLocal(spec) && s.speed.device === 'ram';
  setBuddyState('thinking', providers.isCloud(spec) ? 'Thinking (☁️ cloud)…' : ram ? 'Thinking (in RAM)…' : 'Thinking…');
  busy = true;
  stopRoaming();
  buddyWin?.webContents.send('mini:start');
  let talking = false;
  // ⏱️ Time cap (src/timecap.js): stop the whole answer after N minutes. Paused while a Yes/No is open.
  const capMinutes = Number(s.speed.answerMinutes ?? 15);
  const cap = timecap.create(capMinutes, () => currentChat?.abort());
  const askOnce = io.askUser || askUser;
  const ask = (...a) => cap.whileWaiting(askOnce(...a));

  // The streamed pieces of the answer go to the chat window and the mini chat box.
  const onToken = (piece) => {
    if (!talking) { talking = true; setBuddyState('talking', 'Answering…'); }
    io.onToken?.(piece);
    buddyWin?.webContents.send('mini:token', piece); // the mini chat box shows it too
  };
  // ✍️ A whole web page can take minutes to write. Show that it's moving (once a second).
  let lastWriting = 0;
  const onToolWriting = (name, code) => {
    if (io.from !== 'app' || code.length < 1500 || Date.now() - lastWriting < 1000) return;
    lastWriting = Date.now();
    const label = `✍️ Writing code: ${code.split('\\n').length} lines`; // line breaks are still "\n" text in there
    io.onTool?.(label);
    setBuddyState('thinking', `${label}…`, name);
  };
  // ✂️ The chat was too long for the model's Context size: say once what was left out (src/fitchat.js).
  let saidFit = false;
  const onFit = (info) => {
    if (saidFit) return;
    saidFit = true;
    io.onTool?.(fitchat.chip(info));
  };
  // Every switched-on tool's name: a written tool call for one of these still runs (see providers.withRescue).
  const knownTools = () => tools.definitions(enabled).map((d) => d.function.name);
  // Out of tool rounds: the last tool result says so, so the model answers in words instead of
  // writing one more tool call that can't run (what left raw <tool_call> text in the chat).
  const lastRoundNote = '\n\n[That was your last tool step for this message. Answer the user NOW in plain words with what you found. ' +
    'Do not call or write any more tools. If you could not finish, say what is left and that they can say "keep going".]';
  const emptyAnswer = (stray) => (stray
    ? `😾 I tried to use one more tool (${stray}) but ran out of steps for this message. Say "keep going" and I'll carry on.`
    : '');
  // ✂️ The answer ran out of room halfway (llama.cpp: finish_reason "length"): say so, or it looks finished.
  const cutNote = '✂️ *Cut off here: I ran out of room for this answer. Say "keep going" and I\'ll carry on.*';
  const maxSteps = toolSteps(s);
  let outOfSteps = false;
  // For the chat window: the steps so far, and whether there is more to do (▶ Keep going).
  const leftover = (unfinished) => {
    const kept = io.from === 'app' && !plug.side ? carry.save(steps, unfinished) : null;
    return { ...(kept ? { steps: kept } : {}), ...(unfinished ? { more: true } : {}) };
  };
  const finished = (answer, cut = false) => {
    const text = cut ? `${answer}\n\n${cutNote}`.trim() : answer;
    buddyWin?.webContents.send('mini:done', { text });
    if (io.from !== 'discord') alerts.replyFinished((PERSONAS[s.character] || PERSONAS.cat).name, text);
    return { ok: true, text, ...(cut ? { cut: true } : {}), ...leftover(cut || outOfSteps) };
  };
  // One tool call the model asked for: run it and give back the result text.
  const runToolCall = async (call) => {
    const result = await useTool(call);
    steps.push(carry.step(call.function.name, call.function.arguments, result));
    return result;
  };
  const useTool = async (call) => {
    const { name, arguments: args } = call.function;
    // ⚡ The model asked for a service we didn't send: add it for the next round.
    if (name === 'tools_enable') {
      let parsed = args || {};
      if (typeof parsed === 'string') { try { parsed = JSON.parse(parsed); } catch { parsed = {}; } }
      const want = String(parsed.service || '');
      if (enabled[want]) active[want] = true;
      return enabled[want]
        ? `The ${want} tools are now available. Use them.`
        : `Error: "${want}" is not switched on. Switched-on services: ${Object.keys(enabled).filter((k) => enabled[k]).join(', ')}.`;
    }
    // 🤖 Helpers (src/subagents.js): fresh chats on Main / Second / Quick, same tools minus agent_run.
    if (name === 'agent_run' && enabled.agents) {
      const helperEnabled = { ...enabled, agents: false };
      const helperActive = { ...active, agents: false };
      const routed = new Map();
      const helperChat = async (sp, msgs, tls) => {
        if (!routed.has(sp)) routed.set(sp, await providers.routeSpec(s, sp));
        return providers.chat({
          s, spec: routed.get(sp), messages: msgs, tools: tls,
          knownTools: tls ? tools.definitions(helperEnabled).map((d) => d.function.name) : [],
          signal: currentChat.signal, keepAlive: s.speed.keepAlive,
          think: thinkFor(routed.get(sp), msgs.find((m) => m.role === 'user')?.content), onToken: () => {}
        });
      };
      setBuddyState('thinking', '🤖 Helpers working…', name);
      return timecap.raceSignal(subagents.runAll({
        s, args, current: spec, chat: helperChat, signal: currentChat.signal,
        tools: tools.definitions(helperActive),
        runTool: (toolName, toolArgs) => tools.runTool(toolName, toolArgs, ask, helperEnabled),
        onStatus: (text) => io.onTool?.(text)
      }), currentChat.signal);
    }
    // 🛟 It called a switched-on tool we didn't offer this round (e.g. obsidian_status while only
    // memory + files were picked): run it, and offer that whole service from the next round on.
    const svc = tools.serviceOf(name);
    if (enabled[svc] && !active[svc]) active[svc] = true;
    let label = tools.label(name);
    if (name === 'skill_use') { // say which one: "📘 Skill: meeting-notes"
      const which = /"name"\s*:\s*"([^"]{1,60})"/.exec(typeof args === 'string' ? args : JSON.stringify(args || {}));
      if (which) label = `📘 Skill: ${which[1]}`;
    }
    io.onTool?.(label);
    talking = false;
    setBuddyState('thinking', `${label}…`, name);
    const result = await timecap.raceSignal(tools.runTool(name, args, ask, enabled), currentChat.signal);
    if (tools.isAction(name) && !/^Error:|^The user said no/.test(result)) {
      alerts.actionFinished(label, result);
      if (io.from !== 'discord') discordBot.alert('action', `✅ ${label}: done.`);
      reactBuddy('happy');
    }
    // ⚡ Your "tool <name>" actions run after Neko used that tool (this PC's chats only).
    if (io.from === 'app' && !/^Error:|^The user said no/.test(result)) {
      try { sendActions(actions.fire('tool', name)); } catch { /* a broken actions folder never breaks an answer */ }
    }
    return result;
  };
  // 🔁 Backup model (Settings → 🦙 Models → Second model): if the model fails
  // (missing, crashed, server off), try the backup once for the rest of this answer.
  // Returns the new spec, or null when there's no (different) backup.
  const logOf = (sp) => (providers.isStrata(sp) ? '' : llamaServer.status().log); // Strata says what's wrong itself
  const switchToBackup = async (err) => {
    const backup = s.routing?.fallbackModel;
    if (err.name === 'AbortError' || !backup || backup === spec || (await providers.routeSpec(s, backup)) === spec) return null;
    const failed = providers.parseSpec(spec).name;
    const why = modelErrors.explain(err, { model: failed, logFile: logOf(spec) });
    const reason = why && why !== err.message ? ` Why: ${why.replace(`${failed}: `, '').replace(`${failed} `, 'it ')}` : '';
    io.onTool?.(`🔁 ${failed} failed, so your Second model (${providers.parseSpec(backup).name}) answers.${reason}`);
    spec = await providers.routeSpec(s, backup);
    anyTools = await toolsAllowed(spec);
    return spec;
  };

  try {
    // 🦀 Tauri preview + a llama.cpp model: Rust runs the rounds (src-tauri/src/chat.rs).
    // Node still builds the prompt, picks the tools of each round and runs every tool.
    const request = rust.ready() ? await providers.llamaRequest({ s, spec, messages, think: thinkFor(spec, asked, askedFiles) }) : null;
    if (request) {
      const out = await rust.runAnswer({
        ...request,
        maxRounds: maxSteps,
        signal: currentChat.signal,
        onToken,
        round: (n) => {
          if (anyTools && n < maxSteps) return { tools: offeredTools(enabled, active), known: knownTools() };
          outOfSteps = anyTools;
          return { tools: null, note: anyTools ? lastRoundNote : '' };
        },
        fit: ({ model, messages: list, tools: offered, error, sent }) => {
          const out = fitchat.prepare({ s, name: model, messages: list, tools: offered, error, sent });
          if (!out.dropped && !out.shortened) return null;
          onFit(out);
          return { messages: out.messages };
        },
        tool: (call) => runToolCall({ id: call.id, function: { name: call.name, arguments: call.arguments } }),
        backup: async (error) => {
          const next = await switchToBackup(Object.assign(new Error(error), { name: 'Error' }));
          if (!next) return null;
          const think = thinkFor(next, asked, askedFiles);
          const req = await providers.llamaRequest({ s, spec: next, messages, think });
          if (!req) return null; // a cloud backup: not from the Rust loop
          return { model: req.body.model, sampling: llamacpp.samplingFields(req.body.model, think, s.llamacpp?.extraArgs), tools: anyTools, stripImages: messages.some((m) => m.images) && !(await providers.canSee(s, next)) };
        }
      });
      if (out.finished) return finished(out.content || (out.cut ? '' : emptyAnswer(out.strayTool)), out.cut);
      buddyWin?.webContents.send('mini:done', { text: '' });
      return { ok: true, text: '' };
    }
    for (let round = 0; round <= maxSteps; round++) {
      const lastRound = round === maxSteps;
      const lastTool = messages[messages.length - 1];
      if (lastRound && anyTools && lastTool?.role === 'tool') {
        outOfSteps = true;
        lastTool.content = `${lastTool.content}${lastRoundNote}`;
      }
      const askModel = (sp) => providers.chat({
        s,
        spec: sp,
        messages,
        tools: anyTools && !lastRound ? offeredTools(enabled, active) : undefined,
        knownTools: anyTools && !lastRound ? knownTools() : [],
        signal: currentChat.signal,
        keepAlive: s.speed.keepAlive,
        think: thinkFor(sp, asked, askedFiles),
        onToken,
        onToolWriting,
        onFit
      });
      let reply;
      try {
        reply = await askModel(spec);
      } catch (err) {
        if (!(await switchToBackup(err))) throw err;
        // 👀 The backup can't see? Then it gets a note instead of the pictures.
        if (messages.some((m) => m.images) && !(await providers.canSee(s, spec))) {
          for (const m of messages) {
            if (!m.images) continue;
            m.content += '\n(The picture can\'t be shown to the backup model.)';
            delete m.images;
          }
        }
        reply = await askModel(spec);
      }

      if (reply.toolCalls.length === 0) return finished(reply.content || (reply.cut ? '' : emptyAnswer(reply.strayTool)), reply.cut);

      // Remember what the model asked for, then run each tool.
      messages.push({ role: 'assistant', content: reply.content, thinking: reply.thinking, tool_calls: reply.toolCalls, ...(reply.raw ? { _raw: reply.raw } : {}) });
      for (const call of reply.toolCalls) {
        const result = await runToolCall(call);
        messages.push({ role: 'tool', tool_name: call.function.name, tool_call_id: call.id, content: result });
      }
    }
    buddyWin?.webContents.send('mini:done', { text: '' });
    return { ok: true, text: '' };
  } catch (err) {
    if (err.name === 'AbortError' && cap.expired) {
      const text = timecap.capMessage(capMinutes);
      buddyWin?.webContents.send('mini:done', { text });
      return { ok: true, text, timedOut: true, ...leftover(true) };
    }
    if (err.name === 'AbortError') {
      buddyWin?.webContents.send('mini:done', { text: '(stopped)' });
      return { ok: true, stopped: true, ...leftover(false) };
    }
    // 🩺 "model failed to load" → the reason from llama-server.log, in plain words.
    const message = modelErrors.explain(err, { model: providers.parseSpec(spec).name, logFile: logOf(spec) });
    buddyWin?.webContents.send('mini:done', { error: message });
    alerts.failed();
    reactBuddy('startled');
    return { ok: false, error: message };
  } finally {
    cap.stop();
    hideControlBanner();
    busy = false;
    currentChat = null;
    currentIo = null;
    setBuddyState('idle');
  }
}

// 🧩 Slash-command plugins (src/plugins.js) for the chat box's "/" menu and highlighting.
//   plugins:list    every command + the words that wake each tool service (to highlight them)
//   plugins:toggle  /name of a "mode: toggle" plugin: on ⇄ off
//   plugins:openFolder  where your own plugin .md files go
function pluginsReady() {
  if (!plugins.dir()) plugins.setFolder(path.join(app.getPath('userData'), 'plugins'));
  try { plugins.ensureFolder(); } catch { /* read-only: the built-ins still work */ }
}
ipcMain.handle('plugins:list', () => {
  pluginsReady();
  const s = settings.load();
  const enabled = enabledServices(s, { from: 'app' });
  const on = Object.keys(enabled).filter((k) => enabled[k]);
  const services = on.map((id) => {
    const re = toolpick.KEYWORDS[id];
    const words = id.startsWith('mcp_') ? id.slice(4).split('_').filter((w) => w.length > 2) : [];
    if (!re && !words.length) return null;
    return {
      id,
      label: SERVICE_LABELS[id] || (id.startsWith('mcp_') ? `🧩 ${id.slice(4)}` : id),
      source: re ? re.source : `\\b(${words.map((w) => w.replace(/[^a-z0-9]/gi, '')).join('|')})`,
      flags: 'i'
    };
  }).filter(Boolean);
  const toolNames = tools.definitions(enabled).map((d) => d.function.name);
  // ⚡ Actions started by "/name" show in the menu too (a plugin with the same name wins).
  const commands = plugins.list(s);
  let mine = [];
  try { mine = actions.slashCommands().filter((a) => !commands.some((c) => c.name === a.name)); } catch { /* no vault folder */ }
  // 📘 Skills too: "/meeting-notes …". Plugins and actions with the same name win.
  if (enabled.skills) {
    try { mine = [...mine, ...skills.slashCommands().filter((k) => ![...commands, ...mine].some((c) => c.name === k.name))]; } catch { /* no vault folder */ }
  }
  return { commands: [...commands, ...mine], services, tools: toolNames, folder: plugins.dir() };
});
ipcMain.handle('plugins:toggle', (_event, name) => {
  pluginsReady();
  const s = settings.load();
  const r = plugins.toggle(s, String(name || '').toLowerCase());
  if (!r) return null;
  settings.save({ plugins: { ...s.plugins, on: r.list } });
  return { name: r.name, on: r.on };
});
ipcMain.handle('plugins:openFolder', async () => { pluginsReady(); await shell.openPath(plugins.dir()); return plugins.dir(); });

// The chat window sends the conversation; we stream the reply back piece by piece.
ipcMain.handle('chat:send', async (event, history) => {
  if (busy) return { ok: false, error: 'Hold on, I\'m still answering something (maybe a Discord message). Try again in a moment.' };
  const sender = event.sender;
  return runChat(history, {
    from: 'app',
    onToken: (piece) => sender.send('chat:token', piece),
    onTool: (label) => sender.send('chat:tool', label)
  });
});

// ---------- IPC: Obsidian vault and PC folders (Settings -> Services) ----------
async function pickFolder(title) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { title, properties: ['openDirectory'] });
  return canceled ? null : filePaths[0];
}

ipcMain.handle('obsidian:chooseVault', async () => {
  const folder = await pickFolder('Choose your Obsidian vault folder');
  if (!folder) return settings.load().obsidian;
  const looksLikeVault = fs.existsSync(path.join(folder, '.obsidian'));
  const next = settings.save({ obsidian: { ...settings.load().obsidian, vault: folder } }).obsidian;
  return { ...next, warning: looksLikeVault ? '' : 'No .obsidian folder found there. Are you sure this is a vault? (It still works with any folder of .md files.)' };
});

ipcMain.handle('pc:addFolder', async () => {
  const folder = await pickFolder('Choose a folder Angry Blob Cat may look in');
  const current = settings.load().pcFolders;
  if (!folder || current.includes(folder)) return current;
  return settings.save({ pcFolders: [...current, folder] }).pcFolders;
});

ipcMain.handle('pc:removeFolder', (_event, folder) =>
  settings.save({ pcFolders: settings.load().pcFolders.filter((f) => f !== folder) }).pcFolders
);

// ---------- IPC: buddy and avatar ----------
ipcMain.handle('app:minimize', () => minimizeToBuddy());
// ---------- IPC: sounds (Settings -> Sounds & Voice) ----------
ipcMain.handle('sound:get', (_event, name) => alerts.soundDataUrl(name));
ipcMain.handle('sound:info', () => alerts.soundInfo());
ipcMain.handle('sound:choose', async (_event, name) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: `Choose a sound for "${name}"`,
    filters: [{ name: 'Sounds', extensions: ['mp3', 'wav'] }],
    properties: ['openFile']
  });
  if (!canceled && filePaths[0]) {
    try { alerts.setCustomSound(name, filePaths[0]); } catch (err) { return { ...alerts.soundInfo(), error: err.message }; }
  }
  return alerts.soundInfo();
});
ipcMain.handle('sound:reset', (_event, name) => { alerts.resetSound(name); return alerts.soundInfo(); });

// ---------- IPC: ⚡ actions (src/actions.js) ----------
//   The chat window reports what happened (a mood, your words, an event, /name)
//   -> actions:fire -> the matching actions' steps go back to it as 'actions:run'
//   (it plays clips and speaks). Only this PC's windows can start actions.
actions.configure({ dir: () => path.join(memory.memoryDir(), 'Actions') });

// ---------- IPC: 📘 skills (src/skills.js) ----------
skills.configure({ dir: () => path.join(memory.memoryDir(), 'Skills'), state: () => settings.load().skills });
ipcMain.handle('skills:list', () => {
  try { return { skills: skills.list().map(({ prompt, hash, ...k }) => k) }; } catch (err) { return { skills: [], error: err.message }; }
});
ipcMain.handle('skills:open', async () => { const dir = skills.ensureFolder(); await shell.openPath(dir); return dir; });
// Switching on a flagged skill asks first, with the reasons. The OK is for exactly this version of the file.
ipcMain.handle('skills:setEnabled', async (_event, id, on) => {
  const skill = skills.get(String(id));
  if (!skill) return { ok: false, error: 'That skill is gone. Press 🔄.' };
  if (on && skill.needsOk && !(await askUser(`🛡️ Switch on the skill "${skill.name}" (${skill.file})?\n\nThis file:\n` +
    `${skill.flags.map((f) => `• ${f}`).join('\n')}\n\nOpen the file and read it first. Say yes only if you trust it.`, { defaultNo: true }))) {
    return { ok: false, error: 'It stays off.' };
  }
  settings.save({ skills: skills.withEnabled(settings.load().skills, skill, !!on) });
  return { ok: true };
});

// ⏰ "time 08:00" and "every 2h" actions: checked every 30 seconds while the app runs
// (also hidden or as the floating cat). Started in app.whenReady below.
function startActionClock() {
  actions.configure({ stateFile: path.join(app.getPath('userData'), 'actions-clock.json') });
  setInterval(() => { try { sendActions(actions.due()); } catch { /* a broken file never stops the clock */ } }, 30 * 1000);
}
function sendActions(list) {
  if (!list.length || !win || win.isDestroyed()) return false;
  for (const a of list) win.webContents.send('actions:run', a);
  return true;
}
ipcMain.handle('actions:fire', (_event, kind, value) => {
  try { return sendActions(actions.fire(String(kind), String(value ?? ''))); } catch { return false; }
});
ipcMain.handle('actions:list', () => {
  try { return { dir: actions.dir(), actions: actions.list() }; } catch (err) { return { dir: '', actions: [], error: err.message }; }
});
ipcMain.handle('actions:open', async () => { const dir = actions.ensureFolder(); await shell.openPath(dir); return dir; });
ipcMain.handle('actions:setEnabled', (_event, id, on) => {
  try { return { ok: true, action: actions.setEnabled(String(id), !!on) }; } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('actions:test', (_event, id) => {
  const a = actions.get(String(id));
  if (!a) return false;
  return sendActions([{ id: a.id, name: a.name, steps: a.steps.filter((x) => !x.later) }]);
});
ipcMain.handle('actions:notify', (_event, title, body) => alerts.notify(String(title || 'Angry Blob Cat').slice(0, 80), String(body || '')));
// prompt "...": waits here and is added to your next message to Neko (from this PC only).
let actionPrompts = [];
ipcMain.handle('actions:prompt', (_event, name, text) => {
  actionPrompts.push(`[Action "${String(name).slice(0, 80)}": ${String(text).slice(0, 500)}]`);
  actionPrompts = actionPrompts.slice(-5);
  return true;
});
// tool <name> {args}: one tool, run like Neko runs it. Switched-off services stay off,
// and a tool that changes something still asks Yes/No first.
ipcMain.handle('actions:tool', async (_event, name, toolName, args) => {
  const enabled = enabledServices(settings.load(), { from: 'app' });
  const tool = String(toolName || '');
  const result = await tools.runTool(tool, args && typeof args === 'object' ? args : {}, (q) => askUser(`⚡ Action "${name}":\n\n${q}`), enabled);
  if (tools.isAction(tool) && !/^Error:|^The user said no/.test(result)) alerts.actionFinished(tools.label(tool), result);
  return { label: tools.label(tool), result: String(result).slice(0, 4000), error: /^Error:/.test(result) };
});
// remember "...": saved to Memories.md only after you click Yes.
ipcMain.handle('actions:remember', async (_event, name, fact) => {
  if (!(await askUser(`⚡ Action "${name}" wants to remember:\n\n"${String(fact).slice(0, 400)}"`))) return { ok: false, error: 'You said no.' };
  try { return { ok: true, result: memory.save({ fact }) }; } catch (err) { return { ok: false, error: err.message }; }
});

// open / control / play / download steps. The file is read again here (by id),
// so only what is really in it runs (admin apps only from its allow-admin list).
ipcMain.handle('actions:step', async (_event, id, index) => {
  const a = actions.get(String(id));
  const step = a && a.steps.filter((x) => !x.later)[Number(index)];
  if (!step || !['open', 'control', 'play', 'download'].includes(step.type)) {
    return { label: 'Action', result: 'Error: that step is gone (the file changed). Try again.', error: true };
  }
  const r = await actionSteps.runStep(a, step, {
    ask: (q) => askUser(`⚡ Action "${a.name}":\n\n${q}`),
    enabled: enabledServices(settings.load(), { from: 'app' }),
    desk,
    runTool: tools.runTool
  });
  return { label: r.label, result: String(r.result).slice(0, 4000), error: !!r.error, ask: r.ask || '' };
});

// ---------- IPC: 🎶 My music (src/local/localmusic.js) ----------
localmusic.configure({ folder: () => settings.load().localMusic.folder });
ipcMain.handle('localmusic:choose', async () => {
  const folder = await pickFolder('Choose your music folder');
  if (folder) { settings.save({ localMusic: { ...settings.load().localMusic, folder } }); localmusic.forget(); }
  return musicFolderInfo();
});
ipcMain.handle('localmusic:info', () => musicFolderInfo());
ipcMain.handle('localmusic:open', async () => { try { await shell.openPath(localmusic.folder()); } catch (err) { return err.message; } return ''; });
function musicFolderInfo() {
  const folder = settings.load().localMusic.folder;
  if (!folder) return { folder: '', count: 0, ytdlp: localmusic.hasYtdlp() };
  try {
    const files = localmusic.scan(localmusic.folder());
    return { folder, count: files.filter((f) => !f.playlist).length, playlists: files.filter((f) => f.playlist).length, ytdlp: localmusic.hasYtdlp() };
  } catch (err) { return { folder, count: 0, error: err.message, ytdlp: localmusic.hasYtdlp() }; }
}

// ---------- IPC: 🐱 voice lines (src/local/voicelines.js) ----------
//   voice.js asks for a clip by name -> one random file from voice-lines\<cue>\ as a data: URL
//   The buddy window's moods are played by the chat window, so both windows share one cool-down.
ipcMain.handle('voicelines:list', () => voicelines.list());
ipcMain.handle('voicelines:clip', (_event, cue) => voicelines.clip(cue));
ipcMain.handle('voicelines:notes', () => memory.soulVoiceLines());
ipcMain.handle('voicelines:editSoul', () => {
  const s = settings.load();
  return shell.openPath(memory.ensureSoulVoiceLines({ basePrompt: s.systemPrompt, defaultPrompt: settings.DEFAULTS.systemPrompt }));
});
ipcMain.handle('voicelines:open', async () => { const dir = voicelines.ensureFolders(); await shell.openPath(dir); return dir; });
ipcMain.handle('voicelines:play', (_event, cue) => {
  if (win && !win.isDestroyed()) win.webContents.send('voicelines:play', String(cue));
});

// ---------- IPC: 🎙️ custom voice (Piper, src/local/piper.js) ----------
//   Settings: "Get Piper engine" -> voice:piperInstall, "Choose .onnx…" -> voice:piperChoose
//   Talking:  voice.js -> voice:piperSay(sentence, overrides) -> data: URL of a .wav
ipcMain.handle('voice:piperStatus', (_event, override) => piper.status({ ...settings.load().voice, ...(override || {}) }));
ipcMain.handle('voice:piperInstall', async (event) => {
  try {
    await piper.install((pct) => { if (event.sender && !event.sender.isDestroyed()) event.sender.send('voice:piperProgress', pct); });
    return { ok: true, ...piper.status(settings.load().voice) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('voice:piperChoose', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose your Piper voice (.onnx)',
    filters: [{ name: 'Piper voice', extensions: ['onnx'] }],
    properties: ['openFile']
  });
  if (canceled || !filePaths[0]) return { ok: false, canceled: true };
  const check = piper.checkModel(filePaths[0]);
  if (!check.ok) return check;
  piper.stop(); // the next sentence starts piper with the new voice
  return { ok: true, model: filePaths[0], ...check };
});
ipcMain.handle('voice:piperSay', (_event, text, override) => piper.say(text, { ...settings.load().voice, ...(override || {}) }));
ipcMain.handle('voice:piperStop', () => { piper.stop(); });

// ---------- IPC: voice input model files ----------
// The speech model is downloaded once and kept in %APPDATA%\desktop-assistant\models.
const modelsDir = () => path.join(app.getPath('userData'), 'models');
const modelFile = (url) => path.join(modelsDir(), require('crypto').createHash('sha256').update(url).digest('hex'));

ipcMain.handle('cache:match', (_event, url) => {
  const f = modelFile(url);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
});
ipcMain.handle('cache:put', (_event, url, data) => {
  fs.mkdirSync(modelsDir(), { recursive: true });
  fs.writeFileSync(modelFile(url), Buffer.from(data));
});
// The onnxruntime engine (WebAssembly) that runs the speech model.
ipcMain.handle('stt:ortWasm', () =>
  fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist', 'ort-wasm-simd-threaded.asyncify.wasm'))
);

// ---------- 🎨 Look: see-through glass and a background picture ----------
//
// Windows 11 can blur the desktop behind a window ("Mica" or "Acrylic").
// For that the window itself must be transparent, and the page lets it show through.
function applyGlass(look = {}) {
  if (!win || process.platform !== 'win32' || typeof win.setBackgroundMaterial !== 'function') return;
  const mat = ['mica', 'acrylic'].includes(look.glass) ? look.glass : 'none';
  win.setBackgroundColor(mat === 'none' ? '#15151c' : '#00000000');
  win.setBackgroundMaterial(mat);
}

const backgroundFile = () => {
  const dir = app.getPath('userData');
  const f = fs.readdirSync(dir).find((n) => /^background\.(png|jpe?g|webp|gif)$/i.test(n));
  return f ? path.join(dir, f) : null;
};
ipcMain.handle('look:background', () => {
  const f = backgroundFile();
  if (!f) return '';
  const ext = path.extname(f).slice(1).toLowerCase().replace('jpg', 'jpeg');
  return `data:image/${ext};base64,${fs.readFileSync(f).toString('base64')}`;
});
ipcMain.handle('look:chooseBackground', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a background picture',
    filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    properties: ['openFile']
  });
  if (canceled || !filePaths[0]) return false;
  if (fs.statSync(filePaths[0]).size > 15 * 1024 * 1024) return false; // keep it under 15 MB
  const old = backgroundFile();
  if (old) fs.unlinkSync(old);
  fs.copyFileSync(filePaths[0], path.join(app.getPath('userData'), `background${path.extname(filePaths[0]).toLowerCase()}`));
  return true;
});
ipcMain.handle('look:clearBackground', () => { const f = backgroundFile(); if (f) fs.unlinkSync(f); return true; });

// ---------- 🧠 Memory (Settings -> Memory) ----------
ipcMain.handle('memory:status', () => memory.getStatus());
ipcMain.handle('memory:reindex', async () => { await memory.buildIndex(); return memory.getStatus(); });
ipcMain.handle('memory:openFolder', () => shell.openPath(memory.memoryDir()));
// 👻 Open Soul.md (made first if it's missing) in your Markdown app, e.g. Obsidian.
ipcMain.handle('soul:open', () => {
  const s = settings.load();
  memory.soulText({ basePrompt: s.systemPrompt, defaultPrompt: settings.DEFAULTS.systemPrompt });
  return shell.openPath(memory.soulFile());
});

// ---------- YouTube Music ----------
// 🎤 with "Windows dictation": focus the window that asked, then press Win+H.
ipcMain.handle('dictation:start', async (event) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  w?.focus();
  try { await dictation.pressWinH(); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
});

// 👂 Wake word: the chat window sends the microphone's sound here in 0.1 s bits (wake.js).
ipcMain.handle('wake:start', (_e, options) => wakeword.start(options || {}));
ipcMain.handle('wake:audio', (_e, samples) => wakeword.feed(samples));
ipcMain.handle('wake:stop', async () => { await wakeword.stop(); });
// Pause / listen again: the 👂 button and the tray menu.
function pauseWake(paused) {
  const next = settings.save({ wake: { paused: !!paused } });
  win?.webContents.send('wake:changed', next.wake);
  createTray.refresh?.();
}
ipcMain.handle('wake:pause', (_e, paused) => { pauseWake(paused); });

ipcMain.handle('music:show', () => music.show());
ipcMain.handle('music:state', () => music.nowPlaying());
ipcMain.handle('music:control', (_e, action) => {
  const fn = { toggle: music.toggle, next: music.next, previous: music.previous, pause: music.pause, resume: music.resume }[action];
  return fn ? fn() : null;
});

// ---------- IPC: 🎨 Images (Settings -> Services, and the picture buttons) ----------
ipcMain.handle('images:test', async (_event, url) => {
  const result = await images.test(url);
  if (result.url && /running/.test(result.lines[0])) result.lines.push(...await video.checkModels(result.url).catch(() => []));
  if (result.url) settings.save({ images: { ...settings.load().images, comfyUrl: result.url } });
  return result;
});
ipcMain.handle('images:info', () => ({ ...settings.load().images, folder: images.saveDir() }));
ipcMain.handle('images:chooseFolder', async () => {
  const folder = await pickFolder('Where should pictures be saved?');
  if (folder) settings.save({ images: { ...settings.load().images, saveFolder: folder } });
  return { ...settings.load().images, folder: images.saveDir() };
});
ipcMain.handle('images:chooseWorkflow', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a ComfyUI workflow saved with Workflow → Export (API)',
    filters: [{ name: 'ComfyUI API workflow', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (!canceled && filePaths[0]) settings.save({ images: { ...settings.load().images, workflow: filePaths[0] } });
  return { ...settings.load().images, folder: images.saveDir() };
});
ipcMain.handle('images:clearWorkflow', () => {
  settings.save({ images: { ...settings.load().images, workflow: '' } });
  return { ...settings.load().images, folder: images.saveDir() };
});
// The buttons under a picture. They only work on pictures in the save folder.
ipcMain.handle('images:action', (_event, action, file) => {
  if (!(images.isOurPicture(file) || memory.isKeptPicture(file)) || !fs.existsSync(file)) return false;
  if (action === 'open') shell.openPath(file);
  else if (action === 'folder') shell.showItemInFolder(file);
  else if (action === 'copy') clipboard.writeImage(nativeImage.createFromPath(file));
  return true;
});

ipcMain.handle('clipboard:write', (_event, text) => clipboard.writeText(String(text)));

// Links in answers open in your normal browser, never inside the app.
function openLinksOutside(w) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^obsidian:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (/^https?:|^obsidian:/i.test(url)) shell.openExternal(url);
  });
}

// ---------- IPC: updates ----------
ipcMain.handle('update:status', () => updater.status());
ipcMain.handle('update:check', () => updater.check());
ipcMain.handle('update:install', () => {
  quitting = true; // let the windows really close so the installer can run
  updater.installNow();
});
ipcMain.handle('buddy:expand', () => showWindow());

// 🐱 Clicking the floating buddy (Settings → General → "Clicking the buddy"):
//   ask   ─► a small menu: 💬 small chat here / ⤢ big chat / ⤢ big chat, maximized
//   mini  ─► the small chat box above the buddy
//   full  ─► the big chat window
//   max   ─► the big chat window, maximized
// Returns 'mini' when the buddy window should open its small chat box itself.
function openBigChat(maximized) {
  showWindow();
  if (maximized && !win.isMaximized()) win.maximize();
  else if (!maximized && win.isMaximized()) win.unmaximize();
}
function openSettingsTab(tab) { showWindow(); win.webContents.send('settings:open', tab); }
ipcMain.handle('nook:open', () => nook.show());
ipcMain.handle('buddy:clicked', () => new Promise((resolve) => {
  const how = settings.load().buddy.clickAction || 'ask';
  if (how === 'mini') return resolve('mini');
  if (how === 'full' || how === 'max') { openBigChat(how === 'max'); return resolve(''); }
  let picked = '';
  const menu = Menu.buildFromTemplate([
    { label: '💬 Chat here (small)', click: () => { picked = 'mini'; } },
    { label: '⤢ Open the chat window', click: () => { picked = 'full'; } },
    { label: '⛶ Open the chat window, maximized', click: () => { picked = 'max'; } },
    { label: '🏠 The nook (3D room)', click: () => { picked = 'nook'; } },
    { label: `🐾 Turn into a ${petcursor.animal()} and follow my mouse`, click: () => { picked = 'pet'; } },
    { type: 'separator' },
    { label: '💤 Unload models now', click: () => { picked = 'unload'; } },
    { label: '⚙ Change what a click does…', click: () => { picked = 'settings'; } }
  ]);
  menu.popup({ window: buddyWin, callback: () => {
    if (picked === 'full' || picked === 'max') openBigChat(picked === 'max');
    if (picked === 'unload') unloadNow();
    if (picked === 'nook') nook.show();
    if (picked === 'pet') petcursor.show();
    if (picked === 'settings') openSettingsTab('general');
    resolve(picked === 'mini' ? 'mini' : '');
  } });
}));

// Move the floating buddy by (dx, dy) pixels while you drag it.
ipcMain.handle('buddy:move', (_event, dx, dy) => {
  const [x, y] = buddyWin.getPosition();
  buddyWin.setPosition(px(x + dx), px(y + dy));
  // Remember the spot, but only save once you stop dragging for half a second.
  clearTimeout(savePositionTimer);
  savePositionTimer = setTimeout(() => {
    const [nx, ny] = buddyWin.getPosition();
    settings.save({ buddyPosition: { x: nx, y: ny } });
  }, 500);
});
let savePositionTimer = null;

// Your own avatar picture is copied into the app's folder as avatar.<ext>.
const AVATAR_TYPES = { png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };

function avatarFile() {
  const dir = app.getPath('userData');
  const name = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => /^avatar\.[a-z]+$/.test(f));
  return name ? path.join(dir, name) : null;
}

// Send the picture to the page as a "data URL" (the image packed into text).
ipcMain.handle('avatar:get', () => {
  const file = avatarFile();
  if (!file) return null;
  const type = AVATAR_TYPES[path.extname(file).slice(1)];
  return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
});

function avatarChanged() {
  for (const w of [win, buddyWin]) w?.webContents.send('avatar:changed');
  nook.characterChanged();
}

ipcMain.handle('avatar:choose', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a picture or GIF for your buddy',
    filters: [{ name: 'Images', extensions: Object.keys(AVATAR_TYPES) }],
    properties: ['openFile']
  });
  if (canceled || !filePaths[0]) return;
  const ext = path.extname(filePaths[0]).slice(1).toLowerCase();
  const old = avatarFile();
  if (old) fs.unlinkSync(old);
  fs.copyFileSync(filePaths[0], path.join(app.getPath('userData'), `avatar.${ext}`));
  avatarChanged();
});

ipcMain.handle('avatar:reset', () => {
  const old = avatarFile();
  if (old) fs.unlinkSync(old);
  avatarChanged();
});

// ---------- 💬 Discord (see discord.js and discord-presence.js) ----------
let nowPlaying = ''; // the song YouTube Music is playing (for Rich Presence)
discordBot.configure({
  settings,
  runChat: (history, io) => runChat(history, io),
  isBusy: () => busy,
  attachments,
  system,
  runTool: (name, args) => tools.runTool(name, args, async () => false, enabledServices(settings.load())),
  focusMode: () => setFocusMode(!settings.load().buddy.focus).focus,
  onStatus: (st) => win?.webContents.send('discord:status', { ...st, hasToken: discordBot.hasToken() }),
  // The bot's application id also works for Rich Presence, so fill it in for you.
  onAppId: (id) => {
    const d = settings.load().discord;
    if (!d.presence.appId) settings.save({ discord: { ...d, presence: { ...d.presence, appId: id } } });
    presence.setAppId(d.presence.appId || id);
  }
});
presence.configure({ settings });

// 🐙 GitHub + 🐍 Python (Settings → Services)
ipcMain.handle('github:status', () => github.status());
ipcMain.handle('mcp:status', () => mcp.status());
ipcMain.handle('control:openLog', () => {
  const f = path.join(app.getPath('userData'), 'control-log.txt');
  if (!fs.existsSync(f)) fs.writeFileSync(f, '');
  return shell.openPath(f);
});
ipcMain.handle('mcp:reload', () => mcp.start());
ipcMain.handle('mcp:openConfig', () => { try { mcp.readConfig(); } catch {} return shell.openPath(mcp.configPath()); });
ipcMain.handle('github:saveToken', (_e, token) => { github.saveToken(token); return github.status(); });
ipcMain.handle('coach:python', () => runner.pythonInfo());
ipcMain.handle('discord:status', () => ({ ...discordBot.getStatus(), presence: presence.status() }));
ipcMain.handle('discord:saveToken', async (_e, token) => { discordBot.saveToken(token); return discordBot.start(); });
ipcMain.handle('discord:restart', () => discordBot.start());
ipcMain.handle('discord:test', () => discordBot.sendTest());
ipcMain.handle('discord:presenceRestart', () => presence.restart());

// ---------- 📎 Attachments (see attachments.js) ----------
// The vision model follows the same GPU/RAM choice as the chat model.
attachments.configure({ dir: () => app.getPath('userData'), settings, describe: (o) => localAi.describe(o) });
setTimeout(() => { try { attachments.cleanOld(); } catch { /* not important */ } }, 30000);

ipcMain.handle('attach:pick', async (event) => {
  // Show the file picker over whichever window asked (big chat or mini box).
  const parent = BrowserWindow.fromWebContents(event.sender) || win;
  const { canceled, filePaths } = await dialog.showOpenDialog(parent, {
    title: 'Attach files',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Everything I can read', extensions: ['pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', ...attachments.TEXT_EXT] },
      { name: 'All files', extensions: ['*'] }
    ]
  });
  return canceled ? [] : filePaths;
});

// Pictures go back to the window to be shrunk; everything else is read here.
const PICTURE_TYPES = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif', bmp: 'bmp' };
ipcMain.handle('attach:file', async (_e, filePath) => {
  try {
    const file = String(filePath);
    if (attachments.kindOf(file) === 'image') {
      if (fs.statSync(file).size > 25 * 1024 * 1024) return { error: 'That picture is over 25 MB.' };
      const type = PICTURE_TYPES[path.extname(file).slice(1).toLowerCase()];
      return { name: path.basename(file), image: `data:image/${type};base64,${fs.readFileSync(file).toString('base64')}` };
    }
    return await attachments.addFile(file);
  } catch (err) {
    return { error: err.message };
  }
});
ipcMain.handle('attach:image', (_e, pic) => {
  try { return attachments.addImage(pic); } catch (err) { return { error: err.message }; }
});

// ---------- Your own buddy design (an SVG drawing) ----------
//
//   Save template... ─► copies assets/templates/<animal>-template.svg
//                       to where you choose (edit it in Inkscape, Figma, VS Code)
//   Load my design.. ─► copies your SVG to the app folder as custom-buddy.svg
//                       (both windows re-draw the buddy with it)
//   Use built-in ... ─► deletes custom-buddy.svg
const designFile = () => path.join(app.getPath('userData'), 'custom-buddy.svg');
const MAX_DESIGN_BYTES = 2 * 1024 * 1024;

ipcMain.handle('design:get', () => {
  try { return fs.readFileSync(designFile(), 'utf8'); } catch { return null; }
});

ipcMain.handle('design:saveTemplate', async (_e, animal) => {
  const name = animal === 'skunk' ? 'skunk' : 'cat';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save the buddy design template',
    defaultPath: path.join(app.getPath('documents'), `my-${name}-design.svg`),
    filters: [{ name: 'SVG drawing', extensions: ['svg'] }]
  });
  if (canceled || !filePath) return { ok: false };
  // read + write (not copy) so it also works from inside the packed app.asar
  fs.writeFileSync(filePath, fs.readFileSync(path.join(__dirname, '..', 'assets', 'templates', `${name}-template.svg`)));
  shell.showItemInFolder(filePath);
  return { ok: true, file: filePath };
});

ipcMain.handle('design:choose', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Load your buddy design (SVG)',
    filters: [{ name: 'SVG drawing', extensions: ['svg'] }],
    properties: ['openFile']
  });
  if (canceled || !filePaths[0]) return { ok: false };
  const stat = fs.statSync(filePaths[0]);
  if (stat.size > MAX_DESIGN_BYTES) return { ok: false, error: 'That SVG is bigger than 2 MB. Try "Save as Plain SVG" or remove embedded pictures.' };
  const text = fs.readFileSync(filePaths[0], 'utf8');
  if (!/<svg[\s>]/i.test(text)) return { ok: false, error: 'That file doesn\'t look like an SVG drawing.' };
  fs.writeFileSync(designFile(), text);
  // A picture avatar would hide the design, so take it away.
  const old = avatarFile();
  if (old) fs.unlinkSync(old);
  avatarChanged();
  return { ok: true, name: path.basename(filePaths[0]) };
});

ipcMain.handle('design:reset', () => {
  try { fs.unlinkSync(designFile()); } catch { /* already gone */ }
  avatarChanged();
});

// ---------- 🎞️ Animated character pack (guide: docs/CHARACTER-PACK.md) ----------
//
//   Load my pack…  ─► you pick a FOLDER with idle.gif, thinking.webp, angry.png …
//                  ─► we copy the files we know into  %APPDATA%\desktop-assistant\character-pack
//                  ─► both windows show your character instead of the drawn cat
//   Remove pack    ─► deletes that copy (back to the drawing)
const PACK_NAMES = ['idle', 'thinking', 'talking', 'walk', 'walk-left', 'sleep', 'waking', 'yawn', 'grabbed', 'angry', 'dizzy', 'happy',
  'love', 'purr', 'startled', 'reading', 'detective', 'typing', 'tinkering', 'vibing', 'painting', 'noted', 'plotting',
  'stare', 'lookaround', 'grooming', 'focus', 'avatar'];
const PACK_TYPES = { gif: 'image/gif', webp: 'image/webp', png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const PACK_MAX_FILE = 15 * 1024 * 1024;
const PACK_MAX_TOTAL = 120 * 1024 * 1024;
const packDir = () => path.join(app.getPath('userData'), 'character-pack');
const packAnimate = require('./pack-animate');

// Which files in a folder are pack pictures? { idle: 'C:\\...\\Idle.GIF', ... }
function scanPack(dir) {
  const found = {};
  for (const f of fs.readdirSync(dir)) {
    const m = /^(.+)\.([a-z0-9]+)$/i.exec(f);
    if (!m || !PACK_TYPES[m[2].toLowerCase()]) continue;
    const key = packAnimate.normalName(f); // "01_Idle.gif" -> idle, "scoot-left.png" -> walk-left
    if (PACK_NAMES.includes(key) && !found[key]) found[key] = path.join(dir, f);
  }
  return found;
}
function readPackInfo(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8')); } catch { return {}; }
}

// 🏠 The nook shows the same character as the chat windows, picked in the same order (buddy.js createBuddy):
//   your animated pack ─► your picture ─► your SVG design ─► the drawn cat or skunk
function nookCharacter() {
  const pack = fs.existsSync(packDir()) ? scanPack(packDir()) : {};
  if (pack.idle) {
    const info = readPackInfo(packDir());
    return { kind: 'pack', name: String(info.name || '').slice(0, 60), flip: info.flip !== false, files: pack };
  }
  const picture = avatarFile();
  if (picture) return { kind: 'picture', files: { idle: picture } };
  const s = settings.load();
  let design = null;
  try { design = fs.readFileSync(designFile(), 'utf8'); } catch { /* none: the built-in drawing */ }
  return { kind: 'drawn', drawn: s.character, theme: s.theme, design };
}

let packCache = null;
ipcMain.handle('pack:get', () => {
  if (packCache) return packCache;
  const dir = packDir();
  if (!fs.existsSync(dir)) return null;
  const files = {};
  for (const [key, file] of Object.entries(scanPack(dir))) {
    files[key] = `data:${PACK_TYPES[path.extname(file).slice(1).toLowerCase()]};base64,${fs.readFileSync(file).toString('base64')}`;
  }
  if (!files.idle) return null;
  const info = readPackInfo(dir);
  packCache = { name: String(info.name || 'My character').slice(0, 60), flip: info.flip !== false, files };
  return packCache;
});

ipcMain.handle('pack:choose', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose your character pack FOLDER (idle.gif, thinking.gif, …)',
    properties: ['openDirectory']
  });
  if (canceled || !filePaths[0]) return { ok: false };
  const found = scanPack(filePaths[0]);
  if (!found.idle) {
    return { ok: false, error: 'No "idle" picture in that folder. It needs at least idle.gif (or .webp / .png). File names must match the list, like thinking.gif or angry.webp.' };
  }
  let total = 0;
  for (const file of Object.values(found)) {
    const size = fs.statSync(file).size;
    if (size > PACK_MAX_FILE) return { ok: false, error: `${path.basename(file)} is over 15 MB. Make it smaller (fewer frames, or 256-512 px wide).` };
    total += size;
    if (total > PACK_MAX_TOTAL) return { ok: false, error: 'The pack is over 120 MB in total. Shrink the pictures (256-512 px wide is plenty).' };
  }
  // Fresh copy: clear the old pack, then copy only the files we know (plus pack.json).
  fs.rmSync(packDir(), { recursive: true, force: true });
  fs.mkdirSync(packDir(), { recursive: true });
  for (const file of Object.values(found)) fs.copyFileSync(file, path.join(packDir(), path.basename(file)));
  const info = path.join(filePaths[0], 'pack.json');
  if (fs.existsSync(info)) fs.copyFileSync(info, path.join(packDir(), 'pack.json'));
  packCache = null;
  avatarChanged();
  const missing = PACK_NAMES.filter((n) => !found[n]);
  return { ok: true, folder: filePaths[0], found: Object.keys(found), missing };
});

ipcMain.handle('pack:reset', () => {
  fs.rmSync(packDir(), { recursive: true, force: true });
  packCache = null;
  avatarChanged();
});

// 🪄 Still pictures ─► animated pack: pick a folder of PNGs (idle.png, angry.png…),
// we make "<folder> (animated)" next to it with looping .webp files, then load it.
ipcMain.handle('pack:animate', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose the folder with your STILL pictures (idle.png, angry.png, …)',
    properties: ['openDirectory']
  });
  if (canceled || !filePaths[0]) return { ok: false };
  const out = `${filePaths[0].replace(/[\\/]+$/, '')} (animated)`;
  try {
    const r = await packAnimate.animateFolder(filePaths[0], out, {
      name: path.basename(filePaths[0]).replace(/pack|pictures|images/ig, '').trim() || 'My character',
      onProgress: (i, n, key) => win?.webContents.send('pack:progress', `🪄 Animating ${key} (${i} of ${n})…`)
    });
    fs.rmSync(packDir(), { recursive: true, force: true });
    fs.mkdirSync(packDir(), { recursive: true });
    for (const f of fs.readdirSync(out)) fs.copyFileSync(path.join(out, f), path.join(packDir(), f));
    packCache = null;
    avatarChanged();
    return { ok: true, folder: out, made: r.made, skipped: r.skipped };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Copies the template pack (placeholder pictures + pack.json + READ ME) to a folder you pick.
ipcMain.handle('pack:saveTemplate', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Where should I put the template folder?',
    defaultPath: app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory']
  });
  if (canceled || !filePaths[0]) return { ok: false };
  const from = path.join(__dirname, '..', 'assets', 'templates', 'character-pack');
  let to = path.join(filePaths[0], 'My Character Pack');
  for (let n = 2; fs.existsSync(to); n++) to = path.join(filePaths[0], `My Character Pack ${n}`);
  fs.mkdirSync(to, { recursive: true });
  // read + write (not copy) so it also works from inside the packed app.asar
  for (const f of fs.readdirSync(from)) fs.writeFileSync(path.join(to, f), fs.readFileSync(path.join(from, f)));
  shell.openPath(to);
  return { ok: true, folder: to };
});

// ---------- IPC: Google connection (Settings panel) ----------
ipcMain.handle('google:status', () => google.status());

ipcMain.handle('google:importCredentials', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose the credentials JSON you downloaded from Google Cloud',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (canceled || !filePaths[0]) return { ...google.status(), canceled: true };
  try {
    google.importCredentials(filePaths[0]);
    return google.status();
  } catch (err) {
    return { ...google.status(), error: err.message };
  }
});

ipcMain.handle('google:connect', async () => {
  try {
    return await google.connect();
  } catch (err) {
    return { ...google.status(), error: err.message };
  }
});

ipcMain.handle('google:disconnect', () => google.disconnect());

ipcMain.handle('chat:stop', () => {
  if (currentChat) currentChat.abort();
});

// ---------- 🌐 Browser dashboard (src/dashboard.js) ----------
// What the status cards in the browser show.
async function dashboardStatus() {
  const s = settings.load();
  const enabled = enabledServices(s);
  let online = false;
  online = await localAi.online(s);
  let reminders = [];
  try {
    reminders = String(await desk.reminderList()).split('\n').filter((l) => l.startsWith('#'))
      .map((l) => { const [, when, ...text] = l.split(' · '); return { when, text: text.join(' · ') }; });
  } catch { /* none */ }
  const up = updater.status();
  const updateText = { none: 'up to date ✅', checking: 'checking…', downloading: `downloading ${up.version} (${up.percent ?? 0}%)`,
    ready: `${up.version} ready to install`, error: `check failed: ${up.message}`, dev: 'only in the installed app' }[up.state] || 'not checked yet';
  return {
    name: (PERSONAS[s.character] || PERSONAS.cat).name,
    character: s.character,
    version: app.getVersion(),
    model: s.model,
    localAi: { online, name: localAi.name(s) },
    device: { gpu: 'Graphics card (GPU)', ram: 'Memory (RAM)', auto: 'Graphics card (GPU)' }[s.speed.device] || s.speed.device,
    busy,
    services: Object.keys(SERVICE_LABELS).filter((k) => k in enabled).map((k) => ({ key: k, label: SERVICE_LABELS[k], on: !!enabled[k] })),
    connections: [
      { label: 'Google', value: google.status().connected ? 'signed in' : 'not signed in', ok: google.status().connected },
      { label: 'GitHub', value: github.hasToken() ? 'token saved' : 'not connected', ok: github.hasToken() },
      { label: 'Discord bot', value: discordBot.isOnline() ? 'online' : 'off', ok: discordBot.isOnline() }
    ],
    reminders,
    videos: video.status(),
    update: updateText
  };
}
ipcMain.handle('dashboard:info', () => dashboard.info());
ipcMain.handle('dashboard:open', () => { const l = dashboard.link(); if (l) shell.openExternal(l); return dashboard.info(); });
ipcMain.handle('dashboard:copyLink', () => { const l = dashboard.link(); if (l) clipboard.writeText(l); return !!l; });
ipcMain.handle('dashboard:newLink', () => { dashboard.newSecret(); return dashboard.info(); });

// ---------- 🔐 Lock what older versions left readable ----------
//   settings.json (Brave key) · google-credentials.json · dashboard-secret.txt · mcp.json · website sign-ins
// Each step stands alone: one that fails is tried again at the next start.
const SAVED_SECRETS = ['claude-key.bin', ...['openai', 'gemini', 'openrouter', 'mistral', 'deepseek', 'groq', 'xai'].map((id) => `cloud-${id}-key.bin`), 'openai-key.bin', 'meshy-key.bin', 'brave-key.bin', 'github-token.bin', 'discord-token.bin', 'google-token.bin', 'google-credentials.bin', 'dashboard-secret.bin'];
function lockOldSecrets() {
  const step = (name, fn) => { try { fn(); } catch (e) { console.error(`[secrets] ${name}:`, e.message); } }; // never the secret itself
  step('Brave key', () => settings.moveKeyOut((key) => {
    providers.saveKey('brave', key);
    if (!providers.hasKey('brave')) throw new Error('could not be read back');
  }));
  step('Google credentials', () => google.lockOldFile());
  if (secrets.strong()) for (const f of SAVED_SECRETS) secrets.read(f); // saved before there was a keyring? read() locks it
  // Only the installed app has the cookie lock switched on (package.json → electronFuses).
  if (app.isPackaged && !settings.load().cookiesLocked) {
    const { session } = require('electron');
    Promise.all([session.defaultSession, session.fromPartition('persist:ytmusic')].map(secrets.relockCookies))
      .then((done) => { if (done.every(Boolean)) settings.save({ cookiesLocked: true }); })
      .catch((e) => console.error('[secrets] cookies:', e.message));
  }
}
// 🐧 No keyring on this PC, but keys are saved: say so once. Settings keeps showing it.
function warnWeakKeys() {
  if (secrets.strong() || settings.load().weakKeysTold || !SAVED_SECRETS.some(secrets.has)) return;
  alerts.notify('🔓 Your saved keys aren\'t encrypted', 'This PC has no KWallet or GNOME Keyring running. Open Settings to see how to fix it.');
  settings.save({ weakKeysTold: true });
}

// ---------- Start-up and shut-down ----------
app.whenReady().then(() => {
  safely('secrets', lockOldSecrets); // first: everything below reads its keys from there
  // 🧠 Memory: where to keep files, then build the meaning-search index in the
  // background (20 s after start, then every 15 minutes, only changed notes).
  memory.configure({
    settings,
    userData: app.getPath('userData'),
    // 🖼️ Pictures kept in memory (memory_save_image / memory_show_image).
    getImage: (ref) => (ref === 'last' ? attachments.lastImage() : attachments.get(ref)),
    showPicture: (file, caption) => {
      const ext = path.extname(file).slice(1).toLowerCase();
      const mime = ext === 'jpg' ? 'jpeg' : ext;
      const dataUrl = `data:image/${mime};base64,${fs.readFileSync(file).toString('base64')}`;
      if (win && !win.isDestroyed()) win.webContents.send('chat:image', { prompt: caption, pics: [{ file, dataUrl }] });
      if (buddyWin && !buddyWin.isDestroyed()) buddyWin.webContents.send('mini:image', { pic: { file, dataUrl } });
      currentIo?.onImages?.([file]); // Discord sends it back
      // It becomes "the last picture", so "now make it pink" works next.
      try { return /\.(png|jpe?g)$/i.test(file) ? attachments.addExistingImage(file).id : ''; } catch { return ''; }
    }
  });
  memory.scheduleIndex(20000);
  setInterval(() => memory.scheduleIndex(0), 15 * 60 * 1000);
  startActionClock();

  // ⚡ Load the chat model now, so the first question doesn't wait for it.
  // (The warm-up happens in watchAi, as soon as llama.cpp answers.)
  // 🦙 llama.cpp: start llama-server first (if the app manages it), then keep watching.
  localAi.configure({ settings });
  llamaServer.configure({ userData: app.getPath('userData') });
  strata.configure({ userData: app.getPath('userData') });
  // (A second copy of the app closes again at once: it must not write in the log.)
  if (app.hasSingleInstanceLock?.() !== false) safely('model log', () => modelLog.start({ userData: app.getPath('userData'), version: app.getVersion(), url: () => providers.llamaUrl(settings.load()) }));
  watchAi();
  // 🔄 Is there a newer llama.cpp? (once a day at most; Settings → 🦙 Models can turn it off)
  setTimeout(dailyLlamaUpdateCheck, 2 * 60 * 1000);
  setInterval(dailyLlamaUpdateCheck, 6 * 60 * 60 * 1000);

  // Allow the microphone (for voice input) and nothing else.
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  // The music window tells both chat windows what's playing.
  music.configure({
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png'),
    send: (st) => {
      for (const w of [win, buddyWin]) if (w && !w.isDestroyed()) w.webContents.send('music:state', st);
      nowPlaying = st.playing && st.title ? `${st.title}${st.artist ? ` · ${st.artist}` : ''}` : '';
      presence.update({ state: 'idle', label: '', music: nowPlaying });
      nook.react({ music: !!st.playing });
    }
  });

  // 🏠 The nook. Its objects can only run what is listed here (the words are in src/nook.js).
  nook.configure({
    settings,
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png'),
    labels: SERVICE_LABELS,
    onChange: () => createTray.refresh?.(),
    character: nookCharacter,
    run: {
      chat: showWindow,
      settings: openSettingsTab,
      ask: (text) => { showWindow(); win.webContents.send('chat:prefill', text); },
      music: () => music.show(),
      rest: () => unloadNow()
    }
  });

  // 🧱 ☁️ Blender and Meshy save into one 3D folder; the 3D viewer may open files from it.
  const models3dFolder = () => settings.load().models3dFolder || path.join(app.getPath('documents'), 'Angry Blob Cat 3D');
  preview3d.configure({ icon: path.join(__dirname, '..', 'assets', 'icon-256.png'), extraFolders: () => [models3dFolder()] });
  // 🌐 live web pages, and 👀 looking at them with the model that can see
  pagepreview.configure({
    folder: () => path.join(models3dFolder(), 'Pages'),
    references: () => path.join(models3dFolder(), 'References'),
    image: (file) => nativeImage.createFromPath(file),
    see: ({ prompt, images: pictures }) => {
      const { vision } = settings.load();
      if (!vision.model) throw new Error('no vision model is set, so the page can\'t be looked at (Settings → 🦙 Models → 👀 Vision).');
      return localAi.describe({ model: vision.model, prompt, images: pictures, keepAlive: vision.keepAlive || '5m' });
    }
  });
  // A rendered picture or Meshy thumbnail shows in the chat like a drawn picture.
  const show3dPicture = (file, caption) => {
    const dataUrl = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
    if (win && !win.isDestroyed()) win.webContents.send('chat:image', { prompt: caption, pics: [{ file, dataUrl }] });
    if (buddyWin && !buddyWin.isDestroyed()) buddyWin.webContents.send('mini:image', { pic: { file, dataUrl } });
  };
  blender.configure({ settings, folder: models3dFolder, checkPath: pc.checkPath, show: preview3d.showFile, onPicture: show3dPicture });
  meshy.configure({ getKey: () => providers.readKey('meshy'), folder: models3dFolder, checkPath: pc.checkPath, show: preview3d.showFile,
    onPicture: show3dPicture, getSignal: () => currentChat?.signal });

  piper.configure(app.getPath('userData'));
  localmusic.configure({ userData: app.getPath('userData') });
  voicelines.configure(app.getPath('userData'));
  alerts.configure({
    settings,
    getWin: () => win,
    showWindow,
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png')
  });

  createWindow();
  createBuddyWindow();

  // 👀 Screen, clipboard, apps, media keys, ⏰ reminders (src/local/desk.js)
  desk.configure({
    settings,
    attachments,
    // Hide the cat's windows for a screenshot, then put back what was showing.
    hideWindows: async () => {
      const shown = [win, buddyWin, nook.window(), petcursor.window()].filter((w) => w && !w.isDestroyed() && w.isVisible());
      const focused = win && win.isFocused();
      // 🐧 Linux can't make a window see-through this way, so there we really hide them.
      if (linux.isLinux) {
        shown.forEach((w) => w.hide());
        return () => { shown.forEach((w) => w.showInactive()); if (focused) win.focus(); };
      }
      shown.forEach((w) => w.setOpacity(0));
      return () => { shown.forEach((w) => w.setOpacity(1)); if (focused) win.focus(); };
    },
    notify: (title, body) => alerts.notify(title, body),
    onReminder: () => { alerts.play('notify'); reactBuddy('startled'); }
  });
  safely('desk', () => desk.start());
  safely('weak keys', warnWeakKeys);

  // 🚦 Crosswalk was removed: delete its old saved key, if one is still on this PC.
  try { fs.unlinkSync(path.join(app.getPath('userData'), 'crosswalk-key.bin')); } catch { /* none saved */ }

  // 🧩 Outside tool servers (MCP), only if you turned them on in Settings → Services.
  mcp.configure({
    configDir: () => app.getPath('userData'),
    onChange: () => { tools.setExternal(mcp.toolEntries()); win?.webContents.send('mcp:status', mcp.status()); }
  });
  safely('mcp keys', () => mcp.lockKeys()); // also when the service is off
  if (settings.load().services.mcp) mcp.start().catch((e) => console.error('[mcp]', e));

  // 🖱️ Computer control (only if you turned it on in Settings → Services).
  control.configure({
    logFile: () => path.join(app.getPath('userData'), 'control-log.txt'),
    attachments,
    ownPids: () => app.getAppMetrics().map((m) => m.pid),
    onAction: (text) => showControlBanner(text),
    // A picture of one window (by its handle), even when other windows cover it.
    capture: async (handle, size) => {
      const { desktopCapturer } = require('electron');
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: size.width, height: size.height } });
      return sources.find((src) => src.id.startsWith(`window:${handle}:`))?.thumbnail || null;
    }
  });

  // 🌐 Browser dashboard (only if you turned it on in Settings → General).
  dashboard.configure({
    settings,
    userData: app.getPath('userData'),
    appRoot: path.join(__dirname, '..'),
    runChat: (history, io) => runChat(history, io),
    isBusy: () => busy,
    stopChat: () => currentChat?.abort(),
    getStatus: dashboardStatus,
    isOurPicture: (f) => images.isOurPicture(f),
    onState: (st) => win?.webContents.send('dashboard:state', { ...st, link: dashboard.link() })
  });
  safely('dashboard link', () => dashboard.lockOldFile());
  safely('dashboard', () => dashboard.start().then(() => createTray.refresh?.()).catch((e) => console.error('[dashboard]', e)));

  // 💬 Discord bot and 🎮 Rich Presence (only if you turned them on).
  setTimeout(() => {
    discordBot.start().catch(() => {});
    presence.restart().catch(() => {});
  }, 3000);
  createTray();
  if (settings.load().nook.open) safely('nook', () => nook.show()); // it was open last time
  const pet = settings.load().petCursor;
  if (pet.paw && !pet.on) safely('paw pointer', () => mousewatch.restoreArrow()); // in case the app was cut off last time
  if (pet.on) safely('cat cursor', () => petcursor.show());
  refreshUsage();
  if (settings.load().speed.warmUp && providers.isStrata(settings.load().model)) localAi.warmUp(settings.load().model);
  scheduleRoam();
  registerHotkey(settings.load().hotkey);
  applyStartWithWindows(settings.load().startWithWindows);

  // Tell the chat window whenever the update status changes.
  safely('updater', () => updater.init((status) => {
    if (win && !win.isDestroyed()) win.webContents.send('update:status', { ...status, appVersion: app.getVersion() });
  }));
});

app.on('before-quit', () => { quitting = true; music.setQuitting(); music.flushCookies(); safely('mcp keys', () => mcp.lockKeys()); });
app.on('will-quit', () => { modelLog.close(llamaServer.status().running); globalShortcut.unregisterAll(); petcursor.hide({ now: true, keep: true }); piper.stop(); wakeword.stop(); mcp.stop().catch(() => {}); llamaServer.stop().catch(() => {}); strata.stopOnQuit(settings.load()); });

// Keep running in the tray even when the window is hidden.
app.on('window-all-closed', () => {});
