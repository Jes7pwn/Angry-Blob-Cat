// test/ipc-contract.test.js
// The IPC contract (docs/IPC-CONTRACT.md) is the list of every message between
// the screens and the engine. Stage 1 of the Rust plan rebuilds the engine side
// in Tauri, so this list must stay complete and true.
//
//   screens ──invoke/send──► engine        every ask has an answer
//   screens ◄────push─────── engine        every listener has a sender
//   docs/IPC-CONTRACT.md == what the code says
//
// Changed a channel? Run:  node scripts/ipc-contract.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const contract = require('../scripts/ipc-contract');

const c = contract.scan();

test('the bridge has channels to check', () => {
  assert.ok(c.preload.length > 100, `only ${c.preload.length} bridge functions found: did the preload.js layout change?`);
});

test('every screen ask has an answer in the engine', () => {
  assert.deepStrictEqual(contract.problems(c), []);
});

test('every window.assistant.* a screen calls exists in preload.js', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  const exposed = new Set([...preload.matchAll(/^ {2}([A-Za-z0-9_]+)\s*:/gm)].map((m) => m[1]));
  const used = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|html)$/.test(e.name)) {
        for (const m of fs.readFileSync(p, 'utf8').matchAll(/\bassistant\.([A-Za-z0-9_]+)/g)) used.add(m[1]);
      }
    }
  };
  walk(path.join(__dirname, '..', 'src', 'renderer'));
  const missing = [...used].filter((fn) => !exposed.has(fn));
  assert.deepStrictEqual(missing, [], `screens call functions preload.js doesn't have: ${missing.join(', ')}`);
});

test('docs/IPC-CONTRACT.md is up to date (run: node scripts/ipc-contract.js)', () => {
  // Windows checks text files out with CRLF line endings; compare the words, not the line ends.
  const onDisk = fs.readFileSync(contract.DOC, 'utf8').replace(/\r\n/g, '\n');
  assert.strictEqual(onDisk, contract.markdown(c));
});
