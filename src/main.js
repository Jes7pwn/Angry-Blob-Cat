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

const path = require('path');
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, dialog } = require('electron');
const settings = require('./settings');
const ollama = require('./ollama');
const tools = require('./tools');
const google = require('./google/auth');

const MAX_TOOL_ROUNDS = 6; // stop the model from looping forever

let win = null;          // the chat window
let tray = null;         // the tray icon
let quitting = false;    // true when the user really wants to quit
let currentChat = null;  // lets the Stop button cancel a reply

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
    title: 'Assistant',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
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

  // Clicking X hides the window to the tray instead of quitting.
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleWindow() {
  if (win && win.isVisible() && win.isFocused()) win.hide();
  else showWindow();
}

// ---------- Tray icon ----------
function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'));
  tray = new Tray(icon);
  tray.setToolTip('Assistant');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show assistant', click: showWindow },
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
  const next = settings.save(changes);
  const ok = registerHotkey(next.hotkey);
  return { settings: next, hotkeyOk: ok };
});

ipcMain.handle('models:list', async () => {
  const { ollamaUrl } = settings.load();
  return ollama.listModels(ollamaUrl);
});

// Ask you yes/no in a pop-up before the assistant changes anything.
async function askUser(text) {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Yes, do it', 'No'],
    defaultId: 0,
    cancelId: 1,
    title: 'Assistant wants to do something',
    message: text
  });
  return response === 0;
}

// The system prompt: the model's standing instructions, plus today's date
// (models don't know the date unless we tell them).
function buildSystemPrompt(s, googleOn) {
  const now = new Date();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let text = `${s.systemPrompt}\n\nRight now it is ${now.toLocaleString()} (${zone}). ` +
    `Today's date is ${now.toLocaleDateString('en-CA')}.`;
  if (googleOn) {
    text += '\n\nYou can use tools to reach the user\'s Gmail, Google Calendar, Google Tasks and Google Drive. ' +
      'Use them whenever the question is about their email, schedule, to-dos or files. ' +
      'Tasks and calendar events are different: check both when asked what is coming up. ' +
      'Never claim you did something unless a tool result says it worked.';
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
ipcMain.handle('chat:send', async (event, history) => {
  const s = settings.load();
  const googleOn = google.status().connected;
  currentChat = new AbortController();
  const sender = event.sender;
  const messages = [{ role: 'system', content: buildSystemPrompt(s, googleOn) }, ...history];

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const reply = await ollama.chat({
        baseUrl: s.ollamaUrl,
        model: s.model,
        messages,
        tools: googleOn && round < MAX_TOOL_ROUNDS ? tools.definitions() : undefined,
        signal: currentChat.signal,
        onToken: (piece) => sender.send('chat:token', piece)
      });

      if (reply.toolCalls.length === 0) return { ok: true, text: reply.content };

      // Remember what the model asked for, then run each tool.
      messages.push({ role: 'assistant', content: reply.content, thinking: reply.thinking, tool_calls: reply.toolCalls });
      for (const call of reply.toolCalls) {
        const { name, arguments: args } = call.function;
        sender.send('chat:tool', tools.LABELS[name] || name);
        const result = await tools.runTool(name, args, askUser);
        messages.push({ role: 'tool', tool_name: name, content: result });
      }
    }
    return { ok: true, text: '' };
  } catch (err) {
    if (err.name === 'AbortError') return { ok: true, stopped: true };
    return { ok: false, error: err.message };
  } finally {
    currentChat = null;
  }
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
  createWindow();
  createTray();
  registerHotkey(settings.load().hotkey);
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());

// Keep running in the tray even when the window is hidden.
app.on('window-all-closed', () => {});
