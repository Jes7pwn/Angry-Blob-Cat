// 🦙 src/local/procs.js: start/stop the llama-servers, with Node (Electron) or Rust (Tauri preview).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fresh = () => { delete require.cache[require.resolve('../src/local/procs')]; return require('../src/local/procs'); };

test('Electron way: Node starts the program, its output goes to the log, stop ends it', { skip: process.platform === 'win32' }, async () => {
  const procs = fresh();
  const log = path.join(os.tmpdir(), `procs-test-${process.pid}.log`);
  const c = procs.startServer(process.execPath, ['-e', 'console.log("hi " + process.env.LLAMA_CACHE); setInterval(() => {}, 1000)'], { cwd: os.tmpdir(), env: { LLAMA_CACHE: 'X' }, logFile: log });
  assert.ok(c.pid);
  await new Promise((r) => setTimeout(r, 400));
  assert.match(fs.readFileSync(log, 'utf8'), /hi X/);
  await procs.stopServer(c);
  assert.ok(c.exitCode !== null || c.signalCode !== null);
  fs.rmSync(log, { force: true });
});

test('Tauri way: asks Rust, gets the pid, exit event ends it', async () => {
  const procs = fresh();
  const calls = [];
  procs.useHost({ call: async (op, args) => { calls.push([op, args]); if (op === 'proc.spawn') return { id: 7, pid: 4242 }; if (op === 'proc.kill') setTimeout(() => procs.onExit({ id: args.id, code: 1 }), 10); return true; } });
  assert.ok(procs.viaRust());
  const c = procs.startServer('llama-server', ['--port', '9931'], { cwd: '/x', env: { LLAMA_CACHE: 'D:\\hf' }, logFile: '/x/llama-server.log' });
  assert.strictEqual(c.exitCode, null);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(c.pid, 4242);
  assert.deepStrictEqual(calls[0], ['proc.spawn', { exe: 'llama-server', args: ['--port', '9931'], cwd: '/x', env: { LLAMA_CACHE: 'D:\\hf' }, log: '/x/llama-server.log' }]);
  let exited = null;
  c.on('exit', (code) => { exited = code; });
  await procs.stopServer(c);
  assert.deepStrictEqual(calls[1], ['proc.kill', { id: 7 }]);
  assert.strictEqual(exited, 1);
  assert.strictEqual(c.exitCode, 1);
});

test('Tauri way: a stop before Rust answered still stops it', async () => {
  const procs = fresh();
  const calls = [];
  let answer;
  procs.useHost({ call: (op, args) => { calls.push(op); if (op === 'proc.spawn') return new Promise((r) => { answer = r; }); setTimeout(() => procs.onExit({ id: args.id, code: null }), 5); return Promise.resolve(true); } });
  const c = procs.startServer('llama-server', [], { logFile: 'l' });
  const stopping = procs.stopServer(c);
  answer({ id: 3, pid: 9 });
  await stopping;
  assert.deepStrictEqual(calls, ['proc.spawn', 'proc.kill']);
  assert.notStrictEqual(c.exitCode, null);
});

test('Tauri way: a program that cannot start reports error + exit', async () => {
  const procs = fresh();
  procs.useHost({ call: async () => { throw new Error('program not found'); } });
  const c = procs.startServer('nope', [], { logFile: 'l' });
  const seen = [];
  c.on('error', (e) => seen.push(e.message));
  c.on('exit', (code) => seen.push(code));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(seen, ['program not found', -1]);
});
