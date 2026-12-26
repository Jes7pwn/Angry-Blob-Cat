// dashboard.js
// ------------------------------------------------------------
// 🌐 Browser dashboard: open the cat in Chrome / Edge / Firefox.
//
//   🖥️ Angry Blob Cat (this app)
//      └─ tiny web server on http://127.0.0.1:4815   (only THIS PC can reach it)
//            │
//            ▼
//   🌐 your browser tab:  chat (streams live) · Yes/No approvals · status cards
//
// How a browser gets in (the "secret link"):
//   1. The app makes a random secret once and saves it in userData/dashboard-secret.bin (encrypted).
//   2. "Open in browser" opens  http://127.0.0.1:4815/?key=<secret>
//   3. The server checks the secret, gives the browser a cookie, and
//      redirects to the plain address (so the secret leaves the address bar).
//   4. Every /api call must carry that cookie. No cookie → 401.
//
// Safety checks on every request:
//   - Listens on 127.0.0.1 only, unless you turn on "other devices on my Wi-Fi".
//   - Host header check: stops "DNS rebinding" (a web page pretending to be localhost).
//   - POST requests must come from the dashboard's own page (Origin check), so
//     another website open in your browser can't send chats in your name.
//   - Yes/No approvals work exactly like the app: nothing risky runs without a Yes.
//
// Talking to the browser:
//   GET  /api/events   Server-Sent Events: one long response the server keeps
//                      writing to ("token", "tool", "ask", "done", "status"…)
//   POST /api/chat     {text}        start an answer
//   POST /api/answer   {id, yes}     answer a Yes/No question
//   POST /api/stop                   stop the current answer
//   POST /api/new                    start a new conversation
//   GET  /api/history                this tab's conversation so far
//   GET  /api/status                 the status cards
//   GET  /api/picture?file=…         a picture the cat drew (only from its own folder)
// ------------------------------------------------------------

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const secrets = require('./secrets');

let ctx = {
  settings: null,     // settings module (load/save)
  userData: '',       // folder for the secret file
  appRoot: '',        // folder with src/ and node_modules/
  runChat: null,      // (history, io) => Promise<{ok, text, error, stopped}>
  isBusy: () => false,
  stopChat: () => {},
  getStatus: async () => ({}),
  isOurPicture: () => false,
  onState: () => {}   // tells Settings whether the server is running
};
function configure(c) { ctx = { ...ctx, ...c }; }

// ---------- 🔑 The secret ----------
const secretFile = () => path.join(ctx.userData, 'dashboard-secret.bin');
let current = '';
function secret() {
  if (current) return current;
  current = secrets.read(secretFile());
  if (current.length < 32) current = makeSecret();
  return current;
}
function makeSecret() {
  const s = crypto.randomBytes(24).toString('hex');
  try { secrets.save(secretFile(), s); } catch (e) { console.warn('dashboard link not saved:', e.message); } // works until the app closes
  return s;
}
// "Make a new link": old links and logged-in tabs stop working.
function newSecret() { current = makeSecret(); return current; }
// Before v0.74 it was a readable .txt file. Lock it (your links keep working), then delete that file.
function lockOldFile() {
  const old = path.join(ctx.userData, 'dashboard-secret.txt');
  if (!fs.existsSync(old)) return;
  const s = fs.readFileSync(old, 'utf8').trim();
  if (s.length >= 32) secrets.moveIn(old, secretFile(), s); else secrets.remove(old);
  current = '';
}
// Compare without leaking how many characters matched (timing-safe).
function same(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------- 📁 The files the page needs (and ONLY these) ----------
const FILES = {
  '/': ['src/dashboard/index.html', 'text/html'],
  '/dashboard.js': ['src/dashboard/dashboard.js', 'text/javascript'],
  '/dashboard.css': ['src/dashboard/dashboard.css', 'text/css'],
  '/lib/marked.js': ['node_modules/marked/lib/marked.umd.js', 'text/javascript'],
  '/lib/purify.js': ['node_modules/dompurify/dist/purify.min.js', 'text/javascript'],
  '/lib/highlight.js': ['node_modules/@highlightjs/cdn-assets/highlight.min.js', 'text/javascript'],
  '/lib/markdown.js': ['src/renderer/markdown.js', 'text/javascript'],
  '/lib/markdown.css': ['src/renderer/markdown.css', 'text/css'],
  '/lib/buddy.js': ['src/renderer/buddy.js', 'text/javascript'],
  '/lib/buddy.css': ['src/renderer/buddy.css', 'text/css'],
  '/icon.png': ['assets/icon.png', 'image/png']
};

// Same strict rules as the app window: only our own scripts may run.
const CSP = "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// ---------- 💬 The dashboard's conversation ----------
// The browser has its own conversation (like Discord does), kept while the app runs.
let history = [];
const MAX_TURNS = 40;
const clients = new Set();   // open /api/events streams
const questions = new Map(); // id → {text, answer(yes/no)} for Yes/No cards
let busyHere = false;

// Send one event to every open dashboard tab.
function broadcast(type, data) {
  const line = `event: ${type}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
  for (const res of clients) res.write(line);
}

// Ask "Yes or No?" in the browser. No tab open, or no answer in 5 minutes → No.
function askInBrowser(text) {
  if (!clients.size) return Promise.resolve(false);
  const id = crypto.randomBytes(6).toString('hex');
  broadcast('ask', { id, text });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { questions.delete(id); broadcast('asked', { id, yes: false, timeout: true }); resolve(false); }, 5 * 60 * 1000);
    questions.set(id, { text, answer: (yes) => { clearTimeout(timer); questions.delete(id); broadcast('asked', { id, yes }); resolve(yes); } });
  });
}

async function chat(text) {
  history.push({ role: 'user', content: text });
  while (history.length > MAX_TURNS) history.shift();
  busyHere = true;
  broadcast('user', { text });
  const pictures = [];
  try {
    const result = await ctx.runChat([...history], {
      from: 'browser',
      askUser: askInBrowser,
      onToken: (piece) => broadcast('token', { piece }),
      onTool: (label) => broadcast('tool', { label }),
      onImages: (files) => pictures.push(...files),
      extraSystem: 'The user is chatting with you from the browser dashboard on their own PC. It shows Markdown.'
    });
    if (result.ok && result.text) history.push({ role: 'assistant', content: result.text });
    broadcast('done', {
      ok: result.ok, text: result.text || '', error: result.error || '', stopped: !!result.stopped,
      pictures: pictures.filter((f) => ctx.isOurPicture(f)).map((f) => `/api/picture?file=${encodeURIComponent(f)}`)
    });
  } catch (e) {
    broadcast('done', { ok: false, error: e.message });
  } finally {
    busyHere = false;
  }
}

// ---------- 🛡️ Request checks ----------
function allowedHost(req, port) {
  const host = String(req.headers.host || '').toLowerCase();
  const ok = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (cfg().lan) for (const ip of lanAddresses()) ok.push(`${ip}:${port}`);
  return ok.includes(host);
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  // Browsers always send Origin on fetch POSTs; it must be this server.
  return !!origin && origin === `http://${req.headers.host}`;
}
function cookie(req, name) {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address);
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, {
    'Content-Type': `${type}; charset=utf-8`,
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store'
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => { size += c.length; if (size > 200000) { reject(new Error('Too big')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch { reject(new Error('Bad JSON')); } });
    req.on('error', reject);
  });
}

// ---------- 🚦 The router ----------
async function handle(req, res, port) {
  if (!allowedHost(req, port)) return send(res, 421, { error: 'Wrong address.' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const loggedIn = same(cookie(req, 'cat_session'), secret());

  // The secret link: swap ?key= for a cookie, then go to the clean address.
  if (url.pathname === '/' && url.searchParams.has('key')) {
    if (!same(url.searchParams.get('key'), secret())) return send(res, 403, PAGE_LOCKED, 'text/html');
    res.writeHead(303, {
      'Set-Cookie': `cat_session=${encodeURIComponent(secret())}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`,
      Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'
    });
    return res.end();
  }

  // Static files (the page itself shows a "locked" note until you use the link).
  if (req.method === 'GET' && FILES[url.pathname]) {
    if (url.pathname === '/' && !loggedIn) return send(res, 401, PAGE_LOCKED, 'text/html');
    const [file, type] = FILES[url.pathname];
    try { return send(res, 200, fs.readFileSync(path.join(ctx.appRoot, file)), type); } catch { return send(res, 404, 'Not found', 'text/plain'); }
  }

  if (!url.pathname.startsWith('/api/')) return send(res, 404, 'Not found', 'text/plain');
  if (!loggedIn) return send(res, 401, { error: 'Open the dashboard with the link from the app (Settings → General → Browser dashboard).' });
  if (req.method === 'POST' && !sameOrigin(req)) return send(res, 403, { error: 'Blocked: that request didn\'t come from the dashboard page.' });

  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/events': {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': hi\n\n');
      clients.add(res);
      // Reloaded the tab? Show Yes/No questions that are still waiting.
      for (const [id, q] of questions) res.write(`event: ask\ndata: ${JSON.stringify({ id, text: q.text })}\n\n`);
      // A comment line every 25 s keeps the connection from timing out.
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return undefined;
    }
    case 'GET /api/history':
      return send(res, 200, { history: history.map((m) => ({ role: m.role, content: m.content })), busy: busyHere });
    case 'GET /api/status':
      return send(res, 200, await ctx.getStatus());
    case 'GET /api/picture': {
      const file = url.searchParams.get('file') || '';
      if (!ctx.isOurPicture(file) || !fs.existsSync(file)) return send(res, 404, 'Not found', 'text/plain');
      const ext = path.extname(file).slice(1).toLowerCase();
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm' }[ext] || 'application/octet-stream';
      return send(res, 200, fs.readFileSync(file), type);
    }
    case 'POST /api/chat': {
      const { text } = await readJson(req).catch(() => ({}));
      const msg = String(text || '').trim().slice(0, 20000);
      if (!msg) return send(res, 400, { error: 'Type something first.' });
      if (busyHere || ctx.isBusy()) return send(res, 409, { error: 'Hold on, I\'m still answering something. Try again in a moment.' });
      chat(msg); // runs on; the answer streams through /api/events
      return send(res, 202, { ok: true });
    }
    case 'POST /api/answer': {
      const { id, yes } = await readJson(req).catch(() => ({}));
      const q = questions.get(String(id));
      if (!q) return send(res, 404, { error: 'That question was already answered.' });
      q.answer(yes === true);
      return send(res, 200, { ok: true });
    }
    case 'POST /api/stop':
      ctx.stopChat();
      return send(res, 200, { ok: true });
    case 'POST /api/new':
      if (busyHere) return send(res, 409, { error: 'Wait for this answer to finish (or press Stop).' });
      history = [];
      broadcast('cleared', {});
      return send(res, 200, { ok: true });
    default:
      return send(res, 404, { error: 'Unknown API.' });
  }
}

const PAGE_LOCKED = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Angry Blob Cat</title></head>
<body><h1>😾 Locked.</h1><p>Open the dashboard from the app: <b>Settings → General → 🌐 Browser dashboard → Open in browser</b>
(or right-click the tray icon → <b>Open in browser</b>).</p></body></html>`;

// ---------- ▶️ Start / stop ----------
let server = null;
let state = { running: false, url: '', error: '' };
const cfg = () => ctx.settings.load().dashboard || {};

function stop() {
  return new Promise((resolve) => {
    for (const res of clients) res.end();
    clients.clear();
    for (const q of [...questions.values()]) q.answer(false);
    if (!server) { state = { running: false, url: '', error: '' }; ctx.onState(state); return resolve(); }
    const s = server;
    server = null;
    s.close(() => resolve());
    s.closeAllConnections?.();
    state = { running: false, url: '', error: '' };
    ctx.onState(state);
  });
}

async function start() {
  await stop();
  const c = cfg();
  if (!c.enabled) return state;
  const port = Math.min(65535, Math.max(1024, Number(c.port) || 4815));
  const hostIp = c.lan ? '0.0.0.0' : '127.0.0.1';
  const srv = http.createServer((req, res) => handle(req, res, port).catch((e) => { try { send(res, 500, { error: e.message }); } catch { /* closed */ } }));
  await new Promise((resolve) => {
    srv.once('error', (e) => {
      state = { running: false, url: '', error: e.code === 'EADDRINUSE' ? `Port ${port} is already used by another program. Pick another port.` : e.message };
      resolve();
    });
    srv.listen(port, hostIp, () => {
      server = srv;
      state = { running: true, url: `http://127.0.0.1:${port}/`, port, lan: c.lan ? lanAddresses().map((ip) => `http://${ip}:${port}/`) : [], error: '' };
      resolve();
    });
  });
  ctx.onState(state);
  return state;
}

// The link that logs a browser in.
const link = () => (state.running ? `${state.url}?key=${secret()}` : '');
const info = () => ({ ...state, link: link() });

module.exports = { configure, lockOldFile, start, stop, info, link, newSecret, broadcast };
