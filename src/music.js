// music.js
// ------------------------------------------------------------
// YouTube Music inside Angry Blob Cat.
//
// How it works (the same idea as YouTube Music desktop apps):
//
//   ┌────────────── hidden "music window" ──────────────┐
//   │  the real music.youtube.com website               │
//   │  (you sign in once, it remembers you)             │
//   └─────────▲──────────────────────────┬──────────────┘
//             │ we press its buttons     │ every second we read
//             │ (play, pause, next...)   │ "what's playing?"
//   ┌─────────┴──────────┐     ┌─────────▼──────────────────┐
//   │ assistant tools    │     │ player bars in the chat     │
//   │ music_play "lofi"  │     │ and the mini chat           │
//   └────────────────────┘     └────────────────────────────┘
//
// Nothing is downloaded or ripped: it's the normal website playing,
// with your account and its normal ads (if you don't have Premium).
// ------------------------------------------------------------

const { BrowserWindow, shell, session } = require('electron');

const HOME = 'https://music.youtube.com/';
let musicWin = null;
let quitting = false;
let pollTimer = null;
let lastState = '';
let ctx = { send: () => {}, icon: undefined };

// main.js tells us how to send updates to the chat windows.
function configure(options) { ctx = { ...ctx, ...options }; }
function setQuitting() { quitting = true; }

// Allowed inside the music window. Anything else opens in your normal browser.
const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*(youtube\.com|google\.com|googleusercontent\.com|gstatic\.com|youtube-nocookie\.com|ytimg\.com|google\.[a-z.]+)\//i;

function ensureWindow() {
  if (musicWin && !musicWin.isDestroyed()) return musicWin;

  // Its own saved "browser profile", so your YouTube sign-in is remembered
  // and kept apart from the rest of the app.
  const ses = session.fromPartition('persist:ytmusic');
  // Google refuses sign-in from apps that say "Electron", so look like plain Chrome.
  ses.setUserAgent(ses.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ angry-blob-cat\/\S+/i, ''));

  musicWin = new BrowserWindow({
    width: 1100,
    height: 760,
    show: false,
    title: 'YouTube Music · Angry Blob Cat',
    icon: ctx.icon,
    autoHideMenuBar: true,
    webPreferences: {
      session: ses,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required', // so "play X" can start music by itself
      backgroundThrottling: false                 // keep playing smoothly while hidden
    }
  });

  // Closing the music window only hides it, so the music keeps going.
  musicWin.on('close', (e) => {
    if (!quitting) { e.preventDefault(); musicWin.hide(); }
  });
  musicWin.on('closed', () => { musicWin = null; stopPolling(); });

  // Links to other sites open in your real browser.
  musicWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  musicWin.webContents.on('will-navigate', (e, url) => {
    if (!ALLOWED.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });

  musicWin.loadURL(HOME);
  startPolling();
  return musicWin;
}

// Run a bit of JavaScript inside the YouTube Music page.
function inPage(code) {
  const w = ensureWindow();
  return w.webContents.executeJavaScript(`(() => { try { ${code} } catch (e) { return null; } })()`, true);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wait until `check` (page code returning true/value) gives something, or give up.
async function waitFor(code, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await inPage(code).catch(() => null);
    if (v) return v;
    await sleep(400);
  }
  return null;
}

function loadAndWait(url) {
  const w = ensureWindow();
  return new Promise((resolve) => {
    const done = () => { w.webContents.off('did-fail-load', done); resolve(); };
    w.webContents.once('did-finish-load', done);
    w.webContents.once('did-fail-load', done);
    w.loadURL(url);
  });
}

// ---------- Reading "what's playing?" ----------
//
// The page fills in navigator.mediaSession (the same info Windows shows
// in its volume pop-up), so we read that plus the <video> element.

const READ_STATE = `
  const v = document.querySelector('video');
  const m = navigator.mediaSession && navigator.mediaSession.metadata;
  if (!m || !m.title) return { playing: false, title: '' };
  const art = (m.artwork || []).slice(-1)[0];
  return {
    title: m.title, artist: m.artist || '', album: m.album || '',
    art: art ? art.src : '',
    playing: !!(v && !v.paused && !v.ended),
    position: v ? Math.round(v.currentTime) : 0,
    duration: v && isFinite(v.duration) ? Math.round(v.duration) : 0,
    volume: v ? Math.round(v.volume * 100) : 0
  };`;

async function nowPlaying() {
  if (!musicWin || musicWin.isDestroyed()) return { title: '', playing: false, open: false };
  const st = (await inPage(READ_STATE).catch(() => null)) || { title: '', playing: false };
  return { ...st, open: true };
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    const st = await nowPlaying();
    // Only tell the chat windows when the song or play/pause changed (not every second's position).
    const key = JSON.stringify([st.title, st.artist, st.playing, st.art]);
    if (key !== lastState) { lastState = key; ctx.send(st); }
  }, 1000);
}
function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
  lastState = '';
  ctx.send({ title: '', playing: false, open: false });
}

// ---------- Buttons ----------

// Click a button in the player bar at the bottom of YouTube Music.
// (These names come from the page itself; if YouTube changes them, update them here.)
const clickPlayerButton = (cls) => inPage(`
  const b = document.querySelector('ytmusic-player-bar .${cls}');
  if (!b) return false;
  b.click();
  return true;`);

async function pause() {
  await inPage(`const v = document.querySelector('video'); if (v) v.pause(); return true;`);
  return 'Paused.';
}

async function resume() {
  const ok = await inPage(`const v = document.querySelector('video'); if (!v || !v.src) return false; v.play(); return true;`);
  return ok ? 'Playing.' : 'Nothing is loaded yet. Ask me to play something first.';
}

async function toggle() {
  const st = await nowPlaying();
  return st.playing ? pause() : resume();
}

async function next() {
  if (!(await clickPlayerButton('next-button'))) return 'Nothing is playing.';
  await sleep(1500);
  const st = await nowPlaying();
  return st.title ? `Skipped. Now playing "${st.title}" by ${st.artist}.` : 'Skipped.';
}

async function previous() {
  if (!(await clickPlayerButton('previous-button'))) return 'Nothing is playing.';
  await sleep(1500);
  const st = await nowPlaying();
  return st.title ? `Now playing "${st.title}" by ${st.artist}.` : 'Went back.';
}

async function setVolume(percent) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  await inPage(`const v = document.querySelector('video'); if (v) v.volume = ${p / 100}; return true;`);
  return `Volume set to ${p}%.`;
}

// ---------- Play something by name ----------
//
//   "play lofi beats"
//     1. open music.youtube.com/search?q=lofi beats
//     2. take the first song/video link on the results page
//     3. open it, and it starts playing
//
// kind: 'song' (default) | 'playlist' | 'album' | 'artist' | 'likes'
async function play({ query = '', kind = 'song' } = {}) {
  if (kind === 'likes' || /^(my )?(liked|likes) (songs|music)$/i.test(query.trim())) {
    await loadAndWait(`${HOME}playlist?list=LM`);
    const ok = await waitFor(`
      const b = document.querySelector('ytmusic-play-button-renderer, #play-button, ytmusic-responsive-header-renderer #play-button');
      if (!b) return false; b.click(); return true;`);
    if (!ok) return 'Couldn\'t open your liked songs. Are you signed in? Open the music window (🎵) and sign in.';
    return reportStarted('your liked songs');
  }

  if (!query.trim()) return resume();

  await loadAndWait(`${HOME}search?q=${encodeURIComponent(query)}`);

  // The first link that plays something. Playlists/albums use "browse" or "playlist?list=".
  const want = kind === 'song' ? 'a[href*="watch?v="]'
    : kind === 'artist' ? 'a[href*="channel/"]'
      : 'a[href*="playlist?list="], a[href*="browse/MPRE"], a[href*="browse/VL"]';
  const href = await waitFor(`
    const a = document.querySelector('ytmusic-search-page ${want}, #contents ${want}');
    return a ? a.href : null;`);
  if (!href) return `I couldn't find "${query}" on YouTube Music.`;

  await loadAndWait(href);
  if (kind !== 'song') {
    // Album, playlist or artist page: press its big Play / Shuffle button.
    await waitFor(`
      const b = document.querySelector('ytmusic-responsive-header-renderer #play-button, ytmusic-play-button-renderer, #play-button, ytmusic-immersive-header-renderer #play-button');
      if (!b) return false; b.click(); return true;`);
  }
  return reportStarted(query);
}

// Wait for the song to really start, then say what it is.
async function reportStarted(what) {
  const st = await waitFor(`
    const v = document.querySelector('video');
    const m = navigator.mediaSession && navigator.mediaSession.metadata;
    if (v && v.paused && v.src) v.play();
    return (v && !v.paused && m && m.title) ? { title: m.title, artist: m.artist } : null;`, 15000);
  if (!st) return `I opened "${what}", but it hasn't started yet. It may be showing an ad or need you to sign in (open the 🎵 music window).`;
  return `Now playing "${st.title}" by ${st.artist}.`;
}

// Show the music window (to sign in, browse, or see the video).
function show() {
  const w = ensureWindow();
  w.show();
  w.focus();
}

function isOpen() { return !!musicWin && !musicWin.isDestroyed(); }

module.exports = { configure, setQuitting, show, isOpen, play, pause, resume, toggle, next, previous, setVolume, nowPlaying };
