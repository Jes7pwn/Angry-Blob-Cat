// test/petcursor.test.js
// 🐾 Cat cursor mode without any window: the cat's decisions, the mouse helper's lines, and the 3D files.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
require('./stub-electron');
const { createBrain, NEAR } = require('../src/petcursor/brain');
const mousewatch = require('../src/local/mousewatch');

const PAGE = path.join(__dirname, '..', 'src', 'petcursor');

// Play `ms` of time in 16 ms steps. pointer = a fixed place, or a function of the time.
function play(brain, ms, pointer) {
  const seen = []; let s;
  for (let t = 0; t < ms; t += 16) { s = brain.step(16, typeof pointer === 'function' ? pointer(t) : pointer); if (seen.at(-1) !== s.move) seen.push(s.move); }
  return { seen, ...s };
}
const far = (s, p) => Math.hypot(p.x - s.x, p.y - s.y);

test('it runs to a far pointer, slows to a walk, and stops beside it', () => {
  const p = { x: 1400, y: 500 };
  const s = play(createBrain({ x: 0, y: 0 }), 4000, p);
  assert.deepStrictEqual(s.seen.filter((m) => ['run', 'walk'].includes(m)).slice(0, 3), ['walk', 'run', 'walk']);
  assert.strictEqual(s.move, 'stand');
  assert.ok(Math.abs(far(s, p) - NEAR) < 4, `stopped ${far(s, p)} px away`);
});

test('left alone it sits, then sleeps, and wakes when the pointer leaves', () => {
  const b = createBrain({ x: 100, y: 100 }), p = { x: 170, y: 100 };
  assert.deepStrictEqual(play(b, 60000, p).seen, ['stand', 'sit', 'sleep']);
  assert.strictEqual(play(b, 600, { x: 900, y: 100 }).move, 'run');
});

test('a pointer resting on the cat makes it step aside', () => {
  const p = { x: 100, y: 100 };
  const s = play(createBrain({ x: 105, y: 100 }), 2500, p);
  assert.ok(far(s, p) > 44, `still ${far(s, p)} px away`);
});

test('click = swat, drag = hold on, wheel = roll, and all of them end', () => {
  const p = { x: 170, y: 100 }, b = createBrain({ x: 100, y: 100 });
  b.press(p);
  assert.strictEqual(b.step(16, p).move, 'swat');
  b.release();
  assert.strictEqual(play(b, 800, p).move, 'stand');
  b.press(p);
  assert.strictEqual(play(b, 1500, (t) => ({ x: 170 + t / 4, y: 100 })).move, 'hold');
  b.release();
  b.wheel(1);
  assert.strictEqual(b.step(16, { x: 545, y: 100 }).move, 'roll');
  assert.notStrictEqual(play(b, 900, { x: 545, y: 100 }).move, 'roll');
});

test('shaking makes the cat dizzy and the skunk stink; moving normally does neither', () => {
  const shake = (t) => ({ x: 500 + 150 * Math.sin(t / 25), y: 300 });
  assert.ok(play(createBrain({ x: 480, y: 300 }), 1500, shake).seen.includes('dizzy'));
  assert.ok(play(createBrain({ x: 480, y: 300, animal: 'skunk' }), 1500, shake).seen.includes('stink'));
  const wander = play(createBrain({ x: 480, y: 300 }), 6000, (t) => ({ x: 500 + 400 * Math.sin(t / 700), y: 300 + 200 * Math.cos(t / 500) }));
  assert.ok(!wander.seen.includes('dizzy'));
});

test('reactions off: it only follows', () => {
  const p = { x: 170, y: 100 }, b = createBrain({ x: 100, y: 100, reactions: false });
  b.press(p); b.wheel(1);
  assert.strictEqual(b.step(16, p).move, 'stand');
});

test('going home always ends, even from far away', () => {
  const b = createBrain({ x: 0, y: 0 });
  b.goHome({ x: 9000, y: 9000 });
  let s; let ms = 0;
  do { s = b.step(16, { x: 0, y: 0 }); ms += 16; } while (!s.home && ms < 9000);
  assert.ok(ms <= 2600, `${ms} ms`);
});

test('the mouse helper: Windows lines and xinput blocks', () => {
  assert.deepStrictEqual(['ready', 'down', 'up', 'wheel -1', 'wheel 1', 'paw on'].map(mousewatch.readLine), [['ready', 0], ['down', 0], ['up', 0], ['wheel', -1], ['wheel', 1], ['paw on', 0]]);
  assert.strictEqual(mousewatch.readLine('key 65'), null);
  const got = [], read = mousewatch.readXinput((...e) => got.push(e));
  const block = (type, name, detail) => `EVENT type ${type} (${name})\n    device: 2 (4)\n    detail: ${detail}\n    valuators:`.split('\n').forEach(read);
  block(15, 'RawButtonPress', 1); block(16, 'RawButtonRelease', 1); block(17, 'RawMotion', 0);
  block(15, 'RawButtonPress', 5); block(16, 'RawButtonRelease', 5); block(15, 'RawButtonPress', 4); block(13, 'RawKeyPress', 38);
  assert.deepStrictEqual(got, [['down', 0], ['up', 0], ['wheel', 1], ['wheel', -1]]);
});

test('cat.glb and skunk.glb have the skeleton, eyes and moves the app uses', async () => {
  const { CLIPS } = await import('../src/petcursor/pose.js');
  for (const name of ['cat', 'skunk']) {
    const file = fs.readFileSync(path.join(PAGE, `${name}.glb`));
    assert.strictEqual(file.toString('latin1', 0, 4), 'glTF');
    const gltf = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
    const nodes = gltf.nodes.map((n) => n.name);
    for (const n of ['root', 'hips', 'chest', 'head', 'legFL', 'footBR', 'tail5', 'eyeL', 'eyeR', 'mouth', 'smile', 'fur']) assert.ok(nodes.includes(n), `${name}: ${n}`);
    assert.deepStrictEqual(gltf.animations.map((a) => a.name).sort(), Object.keys(CLIPS).sort());
  }
});

// The real helper on real Windows: it must start, take the paw, and end when told to.
test('the Windows mouse helper runs', { skip: process.platform !== 'win32' && 'Windows only', timeout: 90000 }, async () => {
  const got = [];
  const until = async (what) => { for (let i = 0; i < 400 && !got.includes(what); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(got.includes(what), `${what}, got: ${got}`); };
  mousewatch.start((what) => got.push(what));
  await until('ready');
  mousewatch.setPaw(path.join(PAGE, 'paw.cur'));
  await until('paw on');
  // Click and scroll with Windows' own fake mouse: the helper must see it.
  const fake = `Add-Type -Namespace W -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, int d, UIntPtr e);'
[W.M]::mouse_event(0x20,0,0,0,[UIntPtr]::Zero); [W.M]::mouse_event(0x40,0,0,0,[UIntPtr]::Zero); [W.M]::mouse_event(0x800,0,0,-120,[UIntPtr]::Zero)`;
  await new Promise((r) => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(fake, 'utf16le').toString('base64')], { stdio: 'ignore' }).on('exit', r));
  await until('down'); await until('up'); await until('wheel');
  const ended = new Promise((r) => mousewatch._child().on('exit', r));
  mousewatch.stop();
  await ended;
});
