// main.js
// ------------------------------------------------------------
// The "main process": the boss of the app. It runs in Node.js and
// can do things a web page can't, such as:
//   - open windows
//   - put an icon in the system tray
//   - listen for a keyboard shortcut anywhere in Windows
//   - talk to Ollama
//
// The chat window itself is a web page (the "renderer").
// The two sides talk through "IPC" messages:
//
//   [ Chat window (renderer) ]  <--IPC-->  [ main.js ]  <--HTTP-->  [ Ollama ]
//                                              |
//                                              +--> tools.js --> Gmail / Calendar / Drive
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, dialog, screen, clipboard, shell } = require('electron');
// Keep settings in %APPDATA%\\desktop-assistant, even in the installed version
// (otherwise Windows would use a new folder named after "Desktop Assistant"
// and you'd lose your settings and Google sign-in).
app.setPath('userData', path.join(app.getPath('appData'), 'desktop-assistant'));
app.setAppUserModelId('com.jes7pwn.desktopassistant'); // groups the taskbar icon correctly

const settings = require('./settings');
const ollama = require('./ollama');
const tools = require('./tools');
const google = require('./google/auth');
const updater = require('./updater');
const obsidian = require('./local/obsidian');
const pc = require('./local/pc');
const code = require('./local/code');
const alerts = require('./alerts');
const music = require('./music');
const dictation = require('./dictation');
const signal = require('./signal');

// The local tools read their folders from settings each time they run.
obsidian.configure(() => settings.load().obsidian);
pc.configure(() => settings.load().pcFolders);
code.configure(() => settings.load().codeEditor);

const MAX_TOOL_ROUNDS = 6; // stop the model from looping forever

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
  app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
}

// Only allow one copy of the app. Opening it again just shows the window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
}

// ---------- Window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 480,
    height: 680,
    minWidth: 360,
    minHeight: 420,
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
  openLinksOutside(win);
  win.once('ready-to-show', () => {
    if (startHidden) buddyWin.showInactive(); // started with Windows: just the buddy
    else win.show();
  });

  // The minimize button turns the window into the floating buddy.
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
const BUDDY_SIZE = { width: 140, height: 150 };

function createBuddyWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const saved = settings.load().buddyPosition;
  buddyWin = new BrowserWindow({
    ...BUDDY_SIZE,
    // Start where you last left it, or bottom-right of the screen.
    x: saved?.x ?? workArea.x + workArea.width - BUDDY_SIZE.width - 20,
    y: saved?.y ?? workArea.y + workArea.height - BUDDY_SIZE.height - 20,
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
  buddyWin.on('close', (event) => {
    if (!quitting) { event.preventDefault(); buddyWin.hide(); }
  });
}

// ---------- Mini chat box on the floating cat ----------
// Opening it makes the window taller. We keep the cat's bottom-center in
// the same spot, so the box grows up and out from the cat.
const CHAT_SIZE = { width: 300, height: 400 };
let miniChatOpen = false;

function resizeBuddy(size) {
  const b = buddyWin.getBounds();
  const centerX = b.x + b.width / 2;
  const bottom = b.y + b.height;
  const { workArea } = screen.getDisplayMatching(b);
  const x = Math.min(Math.max(Math.round(centerX - size.width / 2), workArea.x), workArea.x + workArea.width - size.width);
  const y = Math.min(Math.max(bottom - size.height, workArea.y), workArea.y + workArea.height - size.height);
  buddyWin.setBounds({ x, y, ...size });
}

ipcMain.handle('mini:setChat', (_event, open) => {
  miniChatOpen = !!open;
  stopRoaming();
  resizeBuddy(open ? CHAT_SIZE : BUDDY_SIZE);
  if (open) buddyWin.focus(); // so you can type right away
});

// The mini box hands its question to the big chat window, so both share one conversation.
ipcMain.handle('mini:send', (_event, text) => {
  if (busy) return { ok: false, error: 'Hold on, I\'m still answering something else.' };
  win.webContents.send('mini:ask', text);
  return { ok: true };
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
  if (!s.roam || !buddyWin.isVisible() || miniChatOpen || busy || !bored || roamAnim) return;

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
      buddyWin.setPosition(Math.round(x), b.y);
    }
    if ((dir === 'left' && x <= targetX) || (dir === 'right' && x >= targetX)) {
      stopRoaming();
      settings.save({ buddyPosition: { x: Math.round(x), y: b.y } });
    }
  }, 16);
}

// While the voice is reading an answer aloud, both cats move their mouths.
ipcMain.handle('buddy:talking', (_e, on) => setBuddyState(on ? 'talking' : 'idle'));

ipcMain.handle('buddy:touched', () => {
  lastTouched = Date.now();
  stopRoaming();
});

function minimizeToBuddy() {
  win.hide();
  buddyWin.showInactive(); // show without stealing focus from what you're doing
}

// Tell both windows what the buddy should look like right now.
function setBuddyState(state, label = '') {
  for (const w of [win, buddyWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('buddy:state', { state, label });
  }
}

function showWindow() {
  if (!win) return;
  if (buddyWin && buddyWin.isVisible()) buddyWin.hide();
  if (miniChatOpen) {
    miniChatOpen = false;
    resizeBuddy(BUDDY_SIZE);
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
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Angry Blob Cat', click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } }
    ])
  );
  tray.on('click', toggleWindow); // left-click the icon to show/hide
}

// ---------- Global hotkey ----------
function registerHotkey(hotkey) {
  globalShortcut.unregisterAll();
  try {
    return globalShortcut.register(hotkey, toggleWindow);
  } catch {
    return false; // the hotkey text was not valid
  }
}

// ---------- IPC: requests coming from the chat window ----------
ipcMain.handle('settings:get', () => settings.load());

ipcMain.handle('settings:save', (_event, changes) => {
  const signalBefore = JSON.stringify(settings.load().signal);
  const next = settings.save(changes);
  if ('startWithWindows' in changes) applyStartWithWindows(next.startWithWindows);
  if ('character' in changes) {
    for (const w of [win, buddyWin]) w?.webContents.send('character:changed');
  }
  if ('signal' in changes && JSON.stringify(next.signal) !== signalBefore) startSignal(); // only restart if it changed
  if ('theme' in changes) {
    for (const w of [win, buddyWin]) w?.webContents.send('theme:changed', next.theme);
  }
  const ok = registerHotkey(next.hotkey);
  return { settings: next, hotkeyOk: ok };
});

ipcMain.handle('models:list', async () => {
  const { ollamaUrl } = settings.load();
  return ollama.listModels(ollamaUrl);
});

// Ask you yes/no in a pop-up before the assistant changes anything.
async function askUser(text) {
  // Attach the pop-up to whichever window you can see (the big chat or the floating cat).
  const parent = win.isVisible() ? win : buddyWin;
  const { response } = await dialog.showMessageBox(parent, {
    type: 'question',
    buttons: ['Yes, do it', 'No'],
    defaultId: 0,
    cancelId: 1,
    title: 'Angry Blob Cat wants to do something',
    message: text
  });
  return response === 0;
}

// Each character's name and personality, added to the system prompt.
// (The drawings live in src/renderer/buddy.js.)
const PERSONAS = {
  cat: { name: 'Angry Blob Cat', persona: 'a grumpy-but-lovable chibi cat blob. Add a little cat attitude ("hmph", "mrrp") now and then.' },
  skunk: { name: 'Stinky Blob Skunk', persona: 'a smug, laid-back chibi skunk blob who jokes about being "a little stinky" and fluffs its tail when proud. Keep the jokes light.' }
};

// The system prompt: the model's standing instructions, plus today's date
// (models don't know the date unless we tell them).
function buildSystemPrompt(s, enabled) {
  const now = new Date();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const who = PERSONAS[s.character] || PERSONAS.cat;
  let text = `${s.systemPrompt}\n\nRight now you appear as ${who.name}, ${who.persona}`;
  text += `\n\nRight now it is ${now.toLocaleString()} (${zone}). ` +
    `Today's date is ${now.toLocaleDateString('en-CA')}.`;
  if (enabled.google) {
    text += '\n\nYou can use tools to reach the user\'s Gmail, Google Calendar, Google Tasks and Google Drive. ' +
      'Use them whenever the question is about their email, schedule, to-dos or files. ' +
      'Tasks and calendar events are different: check both when asked what is coming up. ' +
      'Never claim you did something unless a tool result says it worked.';
  }
  if (enabled.obsidian) {
    text += '\n\nThe user keeps notes and to-dos in Obsidian. Use the obsidian_ tools for their notes, ' +
      'ideas and checkbox to-dos. When asked about to-dos, check Obsidian and Google Tasks if both are available.';
  }
  if (enabled.pc) {
    text += '\n\nYou can look at files on the user\'s PC with the pc_ tools, only inside folders they allowed. ' +
      'Call pc_allowed_folders first to learn the full paths. You cannot delete files or run programs.';
  }
  if (enabled.code) {
    text += '\n\nYou CAN create and edit files in the allowed folders with code_write_file and code_edit_file. ' +
      'When the user asks you to make or save a file (a web page, script, note...), actually call code_write_file with the ' +
      'full file content instead of only showing it in a code block. Then offer to open it with code_open_in_editor ' +
      '(or pc_open for an .html file in the browser). The user is asked to approve each write.';
  }
  if (enabled.music) {
    text += '\n\nYou can play music on YouTube Music with music_play, and pause, skip or change the volume with music_control. ' +
      'When the user asks for music, just play it (no need to ask first). After playing, say the song name in one short line.';
  }
  if (enabled.web) {
    text += '\n\nYou can open and read web pages with the web_fetch tool. Use it when the user shares a link ' +
      'or asks about a specific website. Mention which page your answer came from.';
  }
  return text;
}

// The window sends the conversation; we stream the reply back piece by piece.
//
// The "tool loop":
//   ask model -> did it call tools? -- no --> done, show the answer
//                       | yes
//                       v
//            run each tool, add results to the conversation, ask model again
// The service linker: a service's tools are offered only if it's switched on (and Google is connected).
function enabledServices(s) {
  const enabled = {
    google: s.services.google && google.status().connected,
    web: s.services.web,
    obsidian: s.services.obsidian && !!s.obsidian.vault,
    pc: s.services.pc && s.pcFolders.length > 0,
    code: s.services.code && s.pcFolders.length > 0,
    music: s.services.music
  };
  // The code tools use pc_allowed_folders / pc_read_file too, so turn PC on with them.
  if (enabled.code) enabled.pc = true;
  return enabled;
}

ipcMain.handle('chat:send', async (event, history) => {
  const s = settings.load();
  const enabled = enabledServices(s);
  const anyTools = Object.values(enabled).some(Boolean);
  currentChat = new AbortController();
  const sender = event.sender;
  const messages = [{ role: 'system', content: buildSystemPrompt(s, enabled) }, ...history];
  setBuddyState('thinking', 'Thinking…');
  busy = true;
  stopRoaming();
  buddyWin?.webContents.send('mini:start');
  let talking = false;

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const reply = await ollama.chat({
        baseUrl: s.ollamaUrl,
        model: s.model,
        messages,
        tools: anyTools && round < MAX_TOOL_ROUNDS ? tools.definitions(enabled) : undefined,
        signal: currentChat.signal,
        onToken: (piece) => {
          if (!talking) { talking = true; setBuddyState('talking', 'Answering…'); }
          sender.send('chat:token', piece);
          buddyWin?.webContents.send('mini:token', piece); // the mini chat box shows it too
        }
      });

      if (reply.toolCalls.length === 0) {
        buddyWin?.webContents.send('mini:done', { text: reply.content });
        alerts.replyFinished((PERSONAS[s.character] || PERSONAS.cat).name, reply.content);
        return { ok: true, text: reply.content };
      }

      // Remember what the model asked for, then run each tool.
      messages.push({ role: 'assistant', content: reply.content, thinking: reply.thinking, tool_calls: reply.toolCalls });
      for (const call of reply.toolCalls) {
        const { name, arguments: args } = call.function;
        const label = tools.LABELS[name] || name;
        sender.send('chat:tool', label);
        talking = false;
        setBuddyState('thinking', `${label}…`);
        const result = await tools.runTool(name, args, askUser, enabled);
        if (tools.isAction(name) && !/^Error:|^The user said no/.test(result)) alerts.actionFinished(label, result);
        messages.push({ role: 'tool', tool_name: name, content: result });
      }
    }
    buddyWin?.webContents.send('mini:done', { text: '' });
    return { ok: true, text: '' };
  } catch (err) {
    if (err.name === 'AbortError') {
      buddyWin?.webContents.send('mini:done', { text: '(stopped)' });
      return { ok: true, stopped: true };
    }
    buddyWin?.webContents.send('mini:done', { error: err.message });
    alerts.failed();
    return { ok: false, error: err.message };
  } finally {
    busy = false;
    currentChat = null;
    setBuddyState('idle');
  }
});

// ---------- Signal: chat from your phone ----------
//
//   your message ─► only from numbers you allowed? ─► no: ignore
//                                                  └► yes: ask the AI (same tools)
//                                                        └► reply on Signal
//
// Each phone number gets its own conversation (kept in memory, last 40 messages).
// Actions that normally show a Yes/No pop-up ask on Signal instead: reply YES or NO.
const signalChats = new Map();     // number -> history
const signalWaiting = new Map();   // number -> resolve(true/false) for a pending YES/NO
let signalQueue = Promise.resolve(); // answer one message at a time

const normalizeNumber = (n) => String(n || '').replace(/[^\d+]/g, '');

function signalAllowed(from) {
  const allowed = String(settings.load().signal.allowed || '').split(/[,;\n]+/).map(normalizeNumber).filter(Boolean);
  return allowed.includes(normalizeNumber(from));
}

function onSignalMessage(m) {
  if (!signalAllowed(m.from)) return; // strangers get no answer at all
  signal.markRead(m.from, m.timestamp);

  // Is the cat waiting for a YES/NO from this person?
  const waiting = signalWaiting.get(m.from);
  if (waiting) {
    signalWaiting.delete(m.from);
    waiting(/^(y|yes|yeah|yep|ok|okay|sure|do it)\b/i.test(m.text));
    return;
  }
  signalQueue = signalQueue.then(() => answerOnSignal(m)).catch((err) => console.error('signal:', err));
}

async function answerOnSignal({ from, text, hasAttachments }) {
  if (!text) {
    if (hasAttachments) await signal.send(from, 'Hmph. I can only read text messages for now.');
    return;
  }
  if (/^\/?(new|reset)$/i.test(text)) {
    signalChats.delete(from);
    await signal.send(from, 'Fresh start. What do you need?');
    return;
  }

  const s = settings.load();
  const enabled = enabledServices(s);
  const history = signalChats.get(from) || [];
  history.push({ role: 'user', content: text });

  // Yes/No questions go to your phone instead of a pop-up on the PC.
  const askOnSignal = async (question) => {
    await signal.send(from, `${question}\n\nReply YES to allow or NO to cancel.`);
    return new Promise((resolve) => {
      signalWaiting.set(from, resolve);
      // No answer in 10 minutes counts as "no".
      setTimeout(() => { if (signalWaiting.get(from) === resolve) { signalWaiting.delete(from); resolve(false); } }, 600000);
    });
  };

  const system = buildSystemPrompt(s, enabled) +
    '\n\nThis conversation is happening over Signal on the user\'s phone. Keep answers short and in plain text ' +
    '(no tables or headings). The user is away from the PC, so they can\'t see the chat window.';
  const messages = [{ role: 'system', content: system }, ...history.slice(-40)];
  const anyTools = Object.values(enabled).some(Boolean);
  signal.typing(from, true);

  let answer = '';
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const reply = await ollama.chat({
        baseUrl: s.ollamaUrl,
        model: s.model,
        messages,
        tools: anyTools && round < MAX_TOOL_ROUNDS ? tools.definitions(enabled) : undefined,
        onToken: () => {}
      });
      if (reply.toolCalls.length === 0) { answer = reply.content; break; }
      messages.push({ role: 'assistant', content: reply.content, thinking: reply.thinking, tool_calls: reply.toolCalls });
      for (const call of reply.toolCalls) {
        const result = await tools.runTool(call.function.name, call.function.arguments, askOnSignal, enabled);
        messages.push({ role: 'tool', tool_name: call.function.name, content: result });
      }
    }
  } catch (err) {
    answer = `😾 Something went wrong on my end: ${err.message}`;
  }
  signal.typing(from, false);
  answer = answer || 'Hmph. I got lost there. Try asking again?';
  history.push({ role: 'assistant', content: answer });
  signalChats.set(from, history.slice(-40));
  await signal.send(from, answer);
}

function startSignal() {
  const sig = settings.load().signal;
  if (sig.enabled) signal.start({ cliPath: sig.cliPath, account: normalizeNumber(sig.account) });
  else signal.stop();
}

ipcMain.handle('signal:status', () => signal.getStatus());
ipcMain.handle('signal:restart', () => { startSignal(); return signal.getStatus(); });
ipcMain.handle('signal:choosePath', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose signal-cli (in its "bin" folder: signal-cli.bat)',
    filters: process.platform === 'win32' ? [{ name: 'signal-cli', extensions: ['bat', 'cmd', 'exe'] }] : [],
    properties: ['openFile']
  });
  return canceled ? null : filePaths[0];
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

// ---------- YouTube Music ----------
// 🎤 with "Windows dictation": focus the window that asked, then press Win+H.
ipcMain.handle('dictation:start', async (event) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  w?.focus();
  try { await dictation.pressWinH(); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('music:show', () => music.show());
ipcMain.handle('music:state', () => music.nowPlaying());
ipcMain.handle('music:control', (_e, action) => {
  const fn = { toggle: music.toggle, next: music.next, previous: music.previous, pause: music.pause, resume: music.resume }[action];
  return fn ? fn() : null;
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

// Move the floating buddy by (dx, dy) pixels while you drag it.
ipcMain.handle('buddy:move', (_event, dx, dy) => {
  const [x, y] = buddyWin.getPosition();
  buddyWin.setPosition(Math.round(x + dx), Math.round(y + dy));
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

// ---------- Start-up and shut-down ----------
app.whenReady().then(() => {
  // Allow the microphone (for voice input) and nothing else.
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  // Signal: messages from your phone, and status for Settings.
  signal.configure({
    onMessage: onSignalMessage,
    onStatus: (st) => win?.webContents.send('signal:status', st)
  });
  startSignal();

  // The music window tells both chat windows what's playing.
  music.configure({
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png'),
    send: (st) => { for (const w of [win, buddyWin]) if (w && !w.isDestroyed()) w.webContents.send('music:state', st); }
  });

  alerts.configure({
    settings,
    getWin: () => win,
    showWindow,
    icon: path.join(__dirname, '..', 'assets', 'icon-256.png')
  });

  createWindow();
  createBuddyWindow();
  createTray();
  scheduleRoam();
  registerHotkey(settings.load().hotkey);
  applyStartWithWindows(settings.load().startWithWindows);

  // Tell the chat window whenever the update status changes.
  updater.init((status) => {
    if (win && !win.isDestroyed()) win.webContents.send('update:status', { ...status, appVersion: app.getVersion() });
  });
});

app.on('before-quit', () => { quitting = true; music.setQuitting(); signal.stop(); });
app.on('will-quit', () => globalShortcut.unregisterAll());

// Keep running in the tray even when the window is hidden.
app.on('window-all-closed', () => {});
