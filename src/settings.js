// settings.js
// ------------------------------------------------------------
// Saves and loads your settings (like which model to use) in a
// small JSON file, so they are still there next time you open
// the app.
//
// Where is the file?  Electron gives every app a private folder.
// On Windows it is:  C:\Users\<you>\AppData\Roaming\desktop-assistant\settings.json
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

// The values used the very first time, before you change anything.
const DEFAULTS = {
  ollamaUrl: 'http://127.0.0.1:11434', // where Ollama listens on your PC
  model: '',                            // empty = pick the first model Ollama has
  hotkey: 'Control+Shift+Space',        // shortcut that shows/hides the window
  startWithWindows: false,
  services: { google: true, web: true, obsidian: true, pc: true, code: true }, // the service linker: which services are on
  obsidian: { vault: '', tasksNote: 'Tasks.md' }, // your vault folder, and where new to-dos go
  pcFolders: [],                        // folders the PC tools may look in (and code tools may write in)
  codeEditor: 'vscode',                 // 'vscode', 'zed' or 'system' (Windows' default app)
  roam: true,                           // let the floating cat scoot around when idle
  theme: null,                          // colors from the theme editor (null = default preset)
  themePreset: 'Midnight Blob',
  character: 'cat',                     // which animal: 'cat' or 'skunk'              // open quietly (as the buddy) when you log in
  systemPrompt:
    'You are a chibi blob desktop buddy who is secretly a very helpful personal assistant on the user\'s ' +
    'Windows PC. Stay in character a little, but always be kind and genuinely helpful. ' +
    'Give clear, step-by-step answers. Put the most useful tip first. ' +
    'When explaining code, explain what each part does in plain words.'
};

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// Read settings from disk. If the file is missing or broken, use the defaults.
function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    // saved values win over defaults; services are merged so new ones get their default
    return { ...DEFAULTS, ...saved, services: { ...DEFAULTS.services, ...(saved.services || {}) },
      obsidian: { ...DEFAULTS.obsidian, ...(saved.obsidian || {}) } };
  } catch {
    return { ...DEFAULTS };
  }
}

// Merge new values into the current settings and write them to disk.
function save(changes) {
  const next = { ...load(), ...changes };
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2));
  return next;
}

module.exports = { load, save, DEFAULTS };
