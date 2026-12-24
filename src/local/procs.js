// procs.js
// ------------------------------------------------------------
// 🦙 Starts and stops the llama-servers (chat :9931, memory search :9932).
//
// Two ways, same result for llama-server.js:
//
//   Electron app ──► Node's child_process.spawn   stop: taskkill /T /F
//   Tauri preview ─► Rust (src-tauri/src/procs.rs)  stop: end its Windows job
//                    └─ each server sits in a "job" that Windows closes when the
//                       app ends in ANY way (even a crash), so no server is left
//                       behind holding your graphics card's memory.
//
// Both give back a small "child" object: { pid, exitCode, on('exit'), on('error') }.
// ------------------------------------------------------------

const fs = require('fs');
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');

const isWin = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The Tauri preview plugs Rust in here (src/host/electron-shim.js). null = Electron.
let host = null;
const byId = new Map(); // Rust's id → our child object
function useHost(h) { host = h; }
const viaRust = () => !!host;

// Rust says a server ended (or never started).
function onExit({ id, code }) {
  const c = byId.get(id);
  if (!c) return;
  byId.delete(id);
  c.exitCode = code ?? 1;
  c.emit('exit', code ?? null);
}

// Start `exe args` with its printing going to `logFile` (made fresh). Returns a child object.
// `env` = only the extra settings (both ways add them to the app's own).
function startServer(exe, args, { cwd, env = {}, logFile }) {
  if (!host) {
    const log = fs.openSync(logFile, 'w');
    try {
      return spawn(exe, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', log, log], windowsHide: true });
    } finally { fs.closeSync(log); }
  }
  const c = new EventEmitter();
  c.pid = null;
  c.exitCode = null;
  c._id = null;
  c.kill = () => { stopServer(c); return true; };
  host.call('proc.spawn', { exe, args, cwd, env, log: logFile }).then(
    ({ id, pid }) => {
      c._id = id;
      c.pid = pid;
      byId.set(id, c);
      if (c._stopAsked) host.call('proc.kill', { id }).catch(() => {});
    },
    (err) => { c.exitCode = -1; c.emit('error', err); c.emit('exit', -1); }
  );
  return c;
}

// Stop a server and every process it started. Waits (up to 5 s) until it's gone.
async function stopServer(c) {
  if (!c || c.exitCode !== null || c.signalCode) return;
  if (c instanceof EventEmitter && c._id !== undefined && host) {
    if (c._id === null) c._stopAsked = true; // still starting: stop as soon as Rust answers
    else await host.call('proc.kill', { id: c._id }).catch(() => {});
  } else if (isWin) {
    await new Promise((r) => execFile('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }, () => r()));
  } else c.kill();
  for (let i = 0; i < 20 && c.exitCode === null && !c.signalCode; i++) await sleep(250);
  // 🐧 Asked nicely (SIGTERM) and still there after 5 s: end it, so it doesn't keep the VRAM.
  if (!isWin && !host && c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
}

module.exports = { useHost, viaRust, onExit, startServer, stopServer };
