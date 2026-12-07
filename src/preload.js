// preload.js
// ------------------------------------------------------------
// A small, safe bridge. The chat page can't touch Node.js directly
// (that would be a security risk). Instead, this file hands the page
// a short list of functions under `window.assistant`, and each one
// just passes a message to main.js.
// ------------------------------------------------------------

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('assistant', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (changes) => ipcRenderer.invoke('settings:save', changes),
  listModels: () => ipcRenderer.invoke('models:list'),
  send: (messages) => ipcRenderer.invoke('chat:send', messages),
  stop: () => ipcRenderer.invoke('chat:stop'),

  // Called for every new piece of the reply. Returns a function that
  // stops listening, so we don't stack up old listeners.
  onToken: (callback) => {
    const listener = (_event, piece) => callback(piece);
    ipcRenderer.on('chat:token', listener);
    return () => ipcRenderer.removeListener('chat:token', listener);
  }
});
