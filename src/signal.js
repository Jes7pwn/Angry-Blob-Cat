// signal.js
// ------------------------------------------------------------
// Chat with Angry Blob Cat from your phone, over Signal.
//
// Signal has no official "bot" service, so we use signal-cli, a free
// open-source program that acts like a Signal app without a screen.
// The cat has its OWN Signal number; you message it like a contact.
//
//   📱 you ──► Signal ──► signal-cli (runs hidden on this PC)
//                              │  one line of JSON per message
//                              ▼
//                         signal.js  ──► onMessage(from, text) ──► main.js asks the AI
//                              ▲
//   📱 reply ◄── Signal ◄──────┘  send(to, answer)
//
// We talk to signal-cli in "jsonRpc" mode: we write requests on its
// input, and it writes answers and new messages on its output, one
// JSON object per line.
// ------------------------------------------------------------

const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const fs = require('fs');

let proc = null;
let wanted = false;          // should it be running?
let cfg = null;              // { cliPath, account }
let nextId = 1;
const pending = new Map();   // request id -> { resolve, reject }
let status = { state: 'off', detail: '' };
let restartTimer = null;
let restartDelay = 5000;
let handlers = { onMessage: () => {}, onStatus: () => {} };

const PHONE = /^\+[1-9]\d{6,14}$/; // international format, like +15551234567

function setStatus(state, detail = '') {
  status = { state, detail };
  handlers.onStatus(status);
}

function configure(h) { handlers = { ...handlers, ...h }; }
function getStatus() { return status; }

// Check the settings before starting. Returns an error message, or ''.
function problem(c) {
  if (!c.cliPath) return 'Choose the signal-cli program (the "signal-cli.bat" file in its "bin" folder).';
  if (!fs.existsSync(c.cliPath)) return `Can't find ${c.cliPath}`;
  if (!PHONE.test(c.account || '')) return 'Type the cat\'s Signal number with + and country code, like +15551234567.';
  return '';
}

function start(c) {
  stop();
  cfg = c;
  wanted = true;
  const why = problem(c);
  if (why) { setStatus('error', why); return; }

  setStatus('starting', 'Starting signal-cli…');
  // On Windows signal-cli is a .bat file, which needs the command shell to run.
  // The path is quoted and the number was checked above, so nothing odd can sneak in.
  const isBat = /\.(bat|cmd)$/i.test(c.cliPath);
  const cmd = isBat ? `"${c.cliPath}"` : c.cliPath;
  proc = spawn(cmd, ['-a', c.account, 'jsonRpc'], {
    shell: isBat,
    windowsHide: true,
    cwd: path.dirname(c.cliPath)
  });

  const errLines = [];
  readline.createInterface({ input: proc.stderr }).on('line', (line) => {
    errLines.push(line);
    if (errLines.length > 20) errLines.shift();
    // Common first-time problems, in plain words.
    if (/java.*not (found|recognized)|JAVA_HOME|UnsupportedClassVersion/i.test(line)) {
      setStatus('error', 'Java is missing or too old. Install Java 25 (Temurin) and restart.');
    } else if (/not registered|User .* is not registered/i.test(line)) {
      setStatus('error', 'This number isn\'t registered with signal-cli yet. Follow the setup steps.');
    }
  });

  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (status.state === 'starting') { setStatus('running', `Listening as ${c.account}`); restartDelay = 5000; }

    // An answer to one of our requests
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'signal-cli error'));
      else p.resolve(msg.result);
      return;
    }
    // A new incoming message
    if (msg.method === 'receive') handleEnvelope(msg.params?.envelope);
  });

  // signal-cli prints nothing until something happens, so after a few
  // seconds of running without errors we call it "running".
  setTimeout(() => { if (proc && status.state === 'starting') setStatus('running', `Listening as ${c.account}`); }, 6000);

  proc.on('error', (err) => setStatus('error', `Couldn't start signal-cli: ${err.message}`));
  proc.on('exit', (code) => {
    proc = null;
    for (const p of pending.values()) p.reject(new Error('signal-cli stopped'));
    pending.clear();
    if (!wanted) { setStatus('off'); return; }
    if (status.state !== 'error') setStatus('error', `signal-cli stopped (code ${code}). ${errLines.slice(-2).join(' ')}`.trim());
    // Try again later, waiting longer each time (5 s, 10 s, 20 s... up to 5 min).
    restartTimer = setTimeout(() => start(cfg), restartDelay);
    restartDelay = Math.min(restartDelay * 2, 300000);
  });
}

function stop() {
  wanted = false;
  clearTimeout(restartTimer);
  if (proc) {
    try { proc.stdin.end(); proc.kill(); } catch { /* already gone */ }
    proc = null;
  }
  setStatus('off');
}

// Send one JSON-RPC request and wait for its answer.
function request(method, params) {
  return new Promise((resolve, reject) => {
    if (!proc) return reject(new Error('Signal is not running.'));
    const id = String(nextId++);
    pending.set(id, { resolve, reject });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('signal-cli took too long to answer.')); }
    }, 60000);
  });
}

// A new message arrived. We only care about plain text sent to the cat.
function handleEnvelope(env) {
  if (!env) return;
  const from = env.sourceNumber || env.source;
  const data = env.dataMessage;
  if (!from || !data) return; // receipts, typing dots, etc.
  if (data.groupInfo || data.groupV2) return; // ignore group chats
  handlers.onMessage({
    from,
    name: env.sourceName || '',
    text: (data.message || '').trim(),
    hasAttachments: Array.isArray(data.attachments) && data.attachments.length > 0,
    timestamp: env.timestamp || data.timestamp
  });
}

// ---------- Things main.js can do ----------

// Signal shows text as-is, so tidy up Markdown a little.
function plain(text) {
  return String(text || '')
    .replace(/```[a-z]*\n?/gi, '')        // code fences
    .replace(/^#{1,6}\s*/gm, '')          // headings
    .replace(/\*\*(.+?)\*\*/g, '$1')      // bold
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)') // links: text (address)
    .trim();
}

const send = (to, text) => request('send', { recipient: [to], message: plain(text) || '…' });

// "typing…" dots on your phone. Not important, so errors are ignored.
const typing = (to, on) => request('sendTyping', { recipient: [to], stop: !on }).catch(() => {});

// Blue "read" ticks. Also optional.
const markRead = (to, timestamp) =>
  request('sendReceipt', { recipient: [to], targetTimestamp: [timestamp], type: 'read' }).catch(() => {});

module.exports = { configure, start, stop, getStatus, send, typing, markRead, PHONE };
