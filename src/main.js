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
// ------------------------------------------------------------

const path = require('path');
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage } = require('electron');
const settings = require('./settings');
const ollama = require('./ollama');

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

// The window sends the conversation; we stream the reply back piece by piece.
ipcMain.handle('chat:send', async (event, messages) => {
  const s = settings.load();
  currentChat = new AbortController();
  const sender = event.sender;
  try {
    const full = await ollama.chat({
      baseUrl: s.ollamaUrl,
      model: s.model,
      messages: [{ role: 'system', content: s.systemPrompt }, ...messages],
      signal: currentChat.signal,
      onToken: (piece) => sender.send('chat:token', piece)
    });
    return { ok: true, text: full };
  } catch (err) {
    if (err.name === 'AbortError') return { ok: true, stopped: true };
    return { ok: false, error: err.message };
  } finally {
    currentChat = null;
  }
});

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
