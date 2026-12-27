// model-log.js
// ------------------------------------------------------------
// 📒 A dated log of every model load and unload: model-loads.log
//
// Why: when the graphics card or the whole PC stops, you can put this file next to
// Windows' Event Viewer and see what was loading or unloading at that moment.
// (llama-server.log can't do that: it starts empty each time the app opens.)
//
//   llama-server ──/models/sse──► "tiny-A is loading / loaded / sleeping / unloaded"
//        │  it tells us at once, also when it loads or unloads by ITSELF
//        ▼
//   this file ──► one line ──► written AND flushed to the disk before we go on
//        ▲                     (so the line is still there after a sudden restart)
//        │
//   the app: "unload asked", server started/stopped, memory-search model,
//            NVIDIA driver reset, ComfyUI jobs, app opened/closed
//
// A line:  2026-12-27 08:05:12.123 -06:00  UNLOADED         Qwen3-8B  (not used for a while…)
//          your PC's own time, like Event Viewer shows
//
// Never in here: chat text, llama-server's flags (they can hold a key), or its error text.
// ------------------------------------------------------------

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const llamacpp = require('../llamacpp');

const NAME = 'model-loads.log';
const MAX_BYTES = 2 * 1024 * 1024; // then it becomes model-loads.old.log and a new one starts
const HEADER = [
  '# Angry Blob Cat: every model load and unload, newest at the bottom.',
  '# Times are this PC\'s own time, like Windows Event Viewer. The last part (-06:00) is the time zone.',
  '# No chat text and no keys are written here.', ''
].join('\n');
const CLOSED = 'NEKO CLOSED';
const SHUTDOWN = 'PC SHUTTING DOWN';

let file = '';            // '' = not started: nothing is written
let closed = false;       // the app is quitting: no more lines
let getUrl = () => '';
const address = () => { try { return String(getUrl() || '').replace(/\/+$/, ''); } catch { return ''; } };
const held = new Map();   // model ─► { status: loading | loaded | sleeping, since, own }
let asked = null;         // { why, at, names }: the app just asked to unload these models

const two = (n, w = 2) => String(n).padStart(w, '0');
function stamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const zone = `${off < 0 ? '-' : '+'}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)} ${zone}`;
}

// ---------- ✍️ One line, safely on the disk ----------
function write(event, model = '', detail = '') {
  if (!file || closed) return;
  const clean = (t) => String(t).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 300);
  const line = [stamp(), event.padEnd(20), clean(model), detail && `(${clean(detail)})`].filter(Boolean).join('  ').trimEnd() + '\n';
  try {
    let size = 0;
    try { size = fs.statSync(file).size; } catch { /* first line ever */ }
    if (size > MAX_BYTES) { fs.renameSync(file, oldFile()); size = 0; }
    const fd = fs.openSync(file, 'a');
    try {
      fs.writeSync(fd, (size ? '' : HEADER) + line);
      fs.fsyncSync(fd); // Windows may keep new text in memory for a while. This puts it on the disk now.
    } finally { fs.closeSync(fd); }
  } catch (err) { console.error('[model-log]', err.message); } // a full disk must never stop the app
}
const oldFile = () => file.replace(/\.log$/, '.old.log');

// The last line of the file. A sudden power loss can leave zero bytes behind: skip those.
function lastLine() {
  try {
    const size = fs.statSync(file).size;
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(size, 4096));
      fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      if (size && buf[buf.length - 1] !== 10) fs.appendFileSync(file, '\n'); // half a line: start on a new one
      return buf.toString('utf8').split('\n').map((l) => l.replace(/\0/g, '').trim()).filter((l) => l && !l.startsWith('#')).pop() || '';
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

// ---------- 👀 What a model is doing now ----------
// status: loading | loaded | sleeping | unloaded (llama-server's own words)
// own = true: it runs in a server the app started, so closing the app unloads it.
function seen(model, status, { exitCode = 0, late = false, own = false, why = '' } = {}) {
  const was = held.get(model);
  const now = Date.now();
  if (status === 'loading') {
    if (was?.status === 'loading') return; // progress news
    held.set(model, { status, since: now, own });
    write('LOADING', model, was?.status === 'sleeping' ? 'needed again after it was freed' : '');
  } else if (status === 'loaded') {
    if (was?.status === 'loaded') return;
    held.set(model, { status, since: now, own });
    write('LOADED', model, was?.status === 'loading' ? `took ${((now - was.since) / 1000).toFixed(1)} s` : 'it was already loaded when this log connected');
  } else if (status === 'sleeping') {
    held.set(model, { status, since: now, own });
    if (was && was.status !== 'sleeping') write('UNLOADED', model, 'llama-server did it by itself: the model was not used for a while');
  } else if (status === 'unloaded') {
    if (!was) return;
    held.delete(model);
    const code = exitCode ? `its program ended with code ${exitCode}` : '';
    if (was.status === 'loading' && exitCode) write('LOAD FAILED', model, code);
    else if (was.status === 'sleeping') write('MODEL CLOSED', model, 'its memory was already freed earlier');
    else write('UNLOADED', model, [why || reason(model), code, late && 'noticed late'].filter(Boolean).join('; '));
  }
}
const reason = (model) => (asked?.names.delete(model) && Date.now() - asked.at < 30000 ? `Neko asked: ${asked.why}`
  : 'not asked by Neko: usually llama-server making room for another model');

// The app is about to ask for an unload. Written BEFORE it happens, in case the PC stops during it.
function unloadAsked(why) {
  const names = [...held].filter(([, m]) => !m.own && m.status !== 'sleeping').map(([n]) => n);
  asked = { why, at: Date.now(), names: new Set(names) };
  if (names.length) write('UNLOAD ASKED', names.join(', '), why);
}

// llama-server is gone, and every model in it too.
function serverGone(why) {
  for (const [model, m] of [...held]) {
    if (m.own) continue;
    held.delete(model);
    if (m.status !== 'sleeping') write('UNLOADED', model, why);
  }
}

// ---------- 📡 Listen to llama-server ----------
// One open connection. llama-server pushes a message the moment something changes, so there
// is no asking again and again. An old llama-server without /models/sse: ask every 3 seconds.
let timer = null;
let req = null;
let connectedTo = '';
let fails = 0;

function again(ms) {
  clearTimeout(timer);
  if (closed) return;
  timer = setTimeout(connect, ms);
  timer.unref?.();
}

function connect() {
  const base = address();
  let done = false;
  const next = (ms) => { if (!done) { done = true; req = null; connectedTo = ''; again(ms); } };
  let r;
  try { r = (base.startsWith('https:') ? https : http).get(`${base}/models/sse`, { headers: { Accept: 'text/event-stream' } }); } catch { return next(10000); }
  req = r;
  r.on('error', () => {
    if (done || req !== r) return;
    serverGone('llama-server is not running anymore');
    fails++;
    next(Math.min(10000, 1000 * fails));
  });
  r.on('response', (res) => {
    fails = 0;
    if (res.statusCode !== 200 || !/event-stream/i.test(res.headers['content-type'] || '')) {
      res.resume();
      ask(base).finally(() => next(3000));
      return;
    }
    connectedTo = base;
    const told = new Set(); // models it told us about since we connected: newer than the list below
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      const parts = buf.split(/\r?\n\r?\n/);
      buf = parts.pop().slice(-1e6);
      for (const p of parts) {
        const e = parseEvent(p);
        if (e) { told.add(e.model); seen(e.model, e.status, { exitCode: e.exitCode }); }
      }
    });
    res.on('error', () => {});
    res.on('close', () => next(300)); // server stopped? The next try finds out.
    ask(base, told);
  });
}

// "data: {"model":"A","data":{"status":"loaded"}}" ─► { model, status, exitCode }
function parseEvent(text) {
  const data = text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n');
  try {
    const e = JSON.parse(data);
    const status = e.data?.status;
    return e.model && typeof status === 'string' ? { model: String(e.model), status, exitCode: Number(e.data.exit_code) || 0 } : null;
  } catch { return null; }
}

// The whole list once: what was loaded before we listened, or changed while we didn't.
async function ask(base, told = new Set()) {
  try {
    for (const m of await llamacpp.listModelInfo(base)) if (!told.has(m.name)) seen(m.name, m.status, { late: true });
  } catch { /* not a model list, or gone: the next try finds out */ }
}

// A server just started, or its address changed: don't wait for the next try.
function kick() {
  if (!file || closed) return;
  fails = 0;
  if (connectedTo && connectedTo !== address()) { req?.destroy(); return; }
  if (!req) again(200);
}

// ---------- Open and close ----------
function start({ userData, version = '', url }) {
  file = path.join(userData, NAME);
  closed = false;
  getUrl = url;
  const last = lastLine();
  const crashed = last && !last.includes(`  ${CLOSED}`) && !last.includes(`  ${SHUTDOWN}`);
  write('NEKO STARTED', version && `v${version}`, crashed ? 'the last time did not end normally: a crash, a forced restart, or the app was ended' : '');
  again(0);
}

// serverOurs: closing the app also stops the chat server, so its models go too.
function end(event, serverOurs) {
  if (!file || closed) return;
  const awake = [...held].filter(([, m]) => m.status !== 'sleeping');
  const goes = awake.filter(([, m]) => m.own || serverOurs).map(([n]) => n);
  const stays = awake.map(([n]) => n).filter((n) => !goes.includes(n));
  write(event, '', [goes.length && `this unloads: ${goes.join(', ')}`,
    stays.length && `still loaded, in a llama-server this app didn't start: ${stays.join(', ')}`].filter(Boolean).join('; ') || 'no model was loaded');
  closed = true;
  clearTimeout(timer);
  req?.destroy();
  req = null;
  held.clear();
}
const close = (serverOurs) => end(CLOSED, serverOurs);
const shutdown = (serverOurs) => end(SHUTDOWN, serverOurs);

module.exports = { start, close, shutdown, write, seen, unloadAsked, serverGone, kick, parseEvent, stamp, path: () => file, NAME, MAX_BYTES };
