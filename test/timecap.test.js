// test/timecap.test.js
// ⏱️ The answer time limit: fires on time, pauses during Yes/No, and unsticks a hung tool.
const test = require('node:test');
const assert = require('node:assert');
const timecap = require('../src/timecap');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('the cap fires after its time', async () => {
  let fired = false;
  const cap = timecap.create(0.002, () => { fired = true; }); // 120 ms
  await sleep(200);
  assert.ok(fired && cap.expired);
});

test('0 minutes = never', async () => {
  let fired = false;
  const cap = timecap.create(0, () => { fired = true; });
  await sleep(30);
  cap.stop();
  assert.ok(!fired && !cap.expired);
});

test('time spent waiting for Yes/No does not count', async () => {
  let fired = false;
  const cap = timecap.create(0.002, () => { fired = true; }); // 120 ms
  await cap.whileWaiting(sleep(250)); // the pop-up stays open longer than the whole limit
  assert.ok(!fired, 'paused while waiting');
  await sleep(200);
  assert.ok(fired, 'runs again afterwards');
});

test('a hung tool no longer holds the answer once it is stopped', async () => {
  const ctl = new AbortController();
  const hung = new Promise(() => {}); // never finishes
  setTimeout(() => ctl.abort(), 30);
  await assert.rejects(timecap.raceSignal(hung, ctl.signal), { name: 'AbortError' });
  assert.strictEqual(await timecap.raceSignal(Promise.resolve('ok'), ctl.signal).catch((e) => e.name), 'AbortError');
  assert.strictEqual(await timecap.raceSignal(Promise.resolve(7), new AbortController().signal), 7);
});

test('the message says what happened and what to do', () => {
  assert.match(timecap.capMessage(15), /15-minute time limit/);
});
