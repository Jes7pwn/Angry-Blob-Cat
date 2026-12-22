// alerts.js
// ------------------------------------------------------------
// Windows notifications and sound effects.
//
//   something happens            what you get
//   ---------------------------  -------------------------------------------
//   answer done, you're watching -> "reply" sound
//   answer done, you're away     -> Windows notification + "notify" sound
//   an action finished (draft,   -> Windows notification + "action" sound
//     file saved, task added...)
//   something went wrong         -> "error" sound
//   it heard "Hey cat"           -> "wake" sound (played by the chat window)
//
// Sounds: the app ships 5 small sounds in assets/sounds. You can swap any
// of them for your own .mp3 or .wav in Settings -> Sounds & Voice. Your
// file is copied to %APPDATA%\desktop-assistant\sounds\<event>.<ext>.
// The chat window (renderer) actually plays them; this file tells it when.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { app, Notification } = require('electron');

const EVENTS = ['reply', 'notify', 'action', 'error', 'wake'];
const TYPES = { mp3: 'audio/mpeg', wav: 'audio/wav' };

let ctx = { settings: null, getWin: () => null, showWindow: () => {}, icon: '' };
function configure(c) { ctx = { ...ctx, ...c }; }

const customDir = () => path.join(app.getPath('userData'), 'sounds');

function customFile(event) {
  const dir = customDir();
  if (!fs.existsSync(dir)) return null;
  const name = fs.readdirSync(dir).find((f) => f.startsWith(`${event}.`));
  return name ? path.join(dir, name) : null;
}

// The sound for an event, as a "data URL" the page can play directly.
function soundDataUrl(event) {
  if (!EVENTS.includes(event)) return null;
  const file = customFile(event) || path.join(__dirname, '..', 'assets', 'sounds', `${event}.wav`);
  const ext = path.extname(file).slice(1).toLowerCase();
  return `data:${TYPES[ext] || 'audio/wav'};base64,${fs.readFileSync(file).toString('base64')}`;
}

function setCustomSound(event, filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  if (!EVENTS.includes(event) || !TYPES[ext]) throw new Error('Pick an .mp3 or .wav file.');
  if (fs.statSync(filePath).size > 5 * 1024 * 1024) throw new Error('Keep sound files under 5 MB.');
  resetSound(event);
  fs.mkdirSync(customDir(), { recursive: true });
  fs.copyFileSync(filePath, path.join(customDir(), `${event}.${ext}`));
}

function resetSound(event) {
  const old = customFile(event);
  if (old) fs.unlinkSync(old);
}

function soundInfo() {
  return Object.fromEntries(EVENTS.map((e) => [e, customFile(e) ? path.basename(customFile(e)) : null]));
}

// Ask the chat window to play a sound (if sounds and that event are on).
function play(event) {
  const a = ctx.settings.load().alerts;
  if (!a.sound || !a.events[event]) return;
  const win = ctx.getWin();
  if (win && !win.isDestroyed()) win.webContents.send('sound:play', event);
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body: String(body || '').slice(0, 200), icon: ctx.icon, silent: true });
  n.on('click', () => ctx.showWindow());
  n.show();
}

// Is the user looking at the assistant right now?
function userIsWatching() {
  const win = ctx.getWin();
  return !!(win && win.isVisible() && win.isFocused());
}

// Strip Markdown so notifications show plain text.
const plain = (md) => String(md || '').replace(/```[\s\S]*?```/g, '[code]').replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim();

function replyFinished(name, text) {
  const a = ctx.settings.load().alerts;
  if (userIsWatching()) {
    play('reply');
  } else {
    if (a.notifyReplies) notify(`${name} answered`, plain(text));
    play('notify');
  }
}

function actionFinished(label, result) {
  const a = ctx.settings.load().alerts;
  if (a.notifyActions) notify(`✓ ${label}`, plain(result));
  play('action');
}

function failed() {
  play('error');
}

module.exports = {
  EVENTS, configure, notify, soundDataUrl, setCustomSound, resetSound, soundInfo, play, replyFinished, actionFinished, failed
};
