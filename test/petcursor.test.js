// test/petcursor.test.js
// 🐾 Cat cursor mode without any window: the cat's decisions, the mouse helper's lines, and the 3D files.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
require('./stub-electron');
const { createBrain, NEAR, LIFT } = require('../src/petcursor/brain');
const mousewatch = require('../src/local/mousewatch');

const PAGE = path.join(__dirname, '..', 'src', 'petcursor');

// Play `ms` of time in 16 ms steps. pointer = a fixed place, or a function of the time.
function play(brain, ms, pointer) {
  const seen = []; let s;
  for (let t = 0; t < ms; t += 16) { s = brain.step(16, typeof pointer === 'function' ? pointer(t) : pointer); if (seen.at(-1) !== s.move) seen.push(s.move); }
  return { seen, ...s };
}
// How far it is from the place beside the pointer, on whichever side it is.
const far = (s, p) => Math.hypot(Math.abs(p.x - s.x) - NEAR, p.y - s.y - LIFT);
const beside = { x: 100 + NEAR, y: 100 + LIFT }; // a pointer that a cat at 100, 100 is already next to

test('it runs to a far pointer and stops with a paw on it', () => {
  const p = { x: 1400, y: 500 };
  const s = play(createBrain({ x: 0, y: 0 }), 2000, p);
  assert.ok(s.seen.includes('run'));
  assert.strictEqual(s.move, 'stand');
  assert.ok(far(s, p) < 4, `stopped ${far(s, p)} px off`);
});

test('it keeps up with a quick flick and is there soon after the pointer stops', () => {
  const b = createBrain({ x: 300 - NEAR, y: 350 - LIFT }), flick = (t) => ({ x: Math.min(1000, 300 + t * 2), y: 350 });
  const mid = play(b, 350, flick);
  assert.ok(1000 - NEAR - mid.x < 220, `${1000 - NEAR - mid.x} px behind`);
  assert.ok(far(play(b, 250, { x: 1000, y: 350 }), { x: 1000, y: 350 }) < 12);
});

test('it changes sides when the pointer turns back, but not for a small wiggle', () => {
  const b = createBrain({ x: 450, y: 350 - LIFT });
  play(b, 500, { x: 500, y: 350 });
  assert.ok(play(b, 600, (t) => ({ x: 500 + 12 * Math.sin(t / 60), y: 350 })).x < 500);
  assert.ok(play(b, 1200, (t) => ({ x: Math.max(200, 500 - t / 2), y: 350 })).x > 200);
});

test('left alone it sits, then sleeps, and wakes when the pointer leaves', () => {
  const b = createBrain({ x: 100, y: 100 }), p = beside;
  const { seen } = play(b, 60000, p);
  assert.deepStrictEqual(seen.filter((m) => !['groom', 'stretch', 'meow', 'lie'].includes(m)).filter((m, i, all) => m !== all[i - 1]), ['stand', 'sit', 'sleep']);
  assert.ok(['groom', 'stretch', 'meow'].some((m) => seen.includes(m)), 'it does something small while it waits');
  assert.strictEqual(play(b, 200, { x: 900, y: 100 }).move, 'run');
});

test('clicks = left paw, right paw, both; drag = yarn; wheel = roll, and all of them end', () => {
  const p = beside, b = createBrain({ x: 100, y: 100 });
  b.press(p);
  assert.strictEqual(b.step(16, p).move, 'swat');
  b.release();
  assert.strictEqual(play(b, 800, p).move, 'stand');
  for (const [which, move] of [['right', 'swatR'], ['middle', 'pounce']]) { b.press(p, which); assert.strictEqual(b.step(16, p).move, move); play(b, 700, p); }
  b.press(p);
  const s = play(b, 1500, (t) => ({ x: p.x + t / 4, y: p.y }));
  assert.strictEqual(s.move, 'drag');
  b.release();
  const first = b.step(16, p).count;
  b.press(p); b.release();
  assert.ok(b.step(16, p).count > first, 'a second click starts a new swat');
  play(b, 700, p);
  b.wheel(1);
  assert.strictEqual(b.step(16, p).move, 'roll');
  assert.notStrictEqual(play(b, 900, p).move, 'roll');
});

test('shaking makes the cat dizzy and the skunk stink; moving normally does neither', () => {
  const shake = (t) => ({ x: 500 + 150 * Math.sin(t / 25), y: 300 });
  assert.ok(play(createBrain({ x: 480, y: 300 }), 1500, shake).seen.includes('dizzy'));
  assert.ok(play(createBrain({ x: 480, y: 300, animal: 'skunk' }), 1500, shake).seen.includes('stink'));
  const wander = play(createBrain({ x: 480, y: 300 }), 6000, (t) => ({ x: 500 + 400 * Math.sin(t / 700), y: 300 + 200 * Math.cos(t / 500) }));
  assert.ok(!wander.seen.includes('dizzy'));
});

test('a small shake close to it is petting', () => {
  const rub = (t) => ({ x: 170 + 18 * Math.sin(t / 40), y: 100 });
  const s = play(createBrain({ x: 100, y: 100 }), 1500, rub);
  assert.ok(s.seen.includes('purr') && !s.seen.includes('dizzy'), s.seen.join());
  assert.ok(!play(createBrain({ x: 100, y: 100 }), 600, (t) => ({ x: 900 + 18 * Math.sin(t / 40), y: 100 })).seen.includes('purr'), 'not from far away');
});

test('every move is really there, and each one is different from standing', async () => {
  const { CLIPS, MOVE_NAMES, poseAt } = await import('../src/petcursor/pose.js');
  assert.deepStrictEqual([...MOVE_NAMES].sort(), Object.keys(CLIPS).sort());
  for (const n of MOVE_NAMES) if (n !== 'stand') assert.notDeepStrictEqual(poseAt(n, 0.3), poseAt('stand', 0.3), n);
});

test('it lies down before it sleeps, wakes up properly, and waits with a wheel while the app thinks', () => {
  const b = createBrain({ x: 100, y: 100 });
  const { seen } = play(b, 49000, beside);
  assert.deepStrictEqual(seen, ['stand', 'sit', 'groom', 'sit', 'meow', 'sit', 'stretch', 'sit', 'lie', 'sleep']);
  assert.deepStrictEqual(play(b, 3000, { x: beside.x + 5, y: beside.y }).seen, ['wake', 'stand']);
  b.think(true);
  assert.strictEqual(play(b, 60000, beside).move, 'load');
  b.think(false);
  assert.strictEqual(play(b, 200, beside).move, 'sit');
  assert.strictEqual(play(b, 60000, beside).move, 'sleep');
  assert.ok(play(b, 1300, { x: 900, y: 100 }).seen.includes('run'), 'a far pointer makes it hurry');
});

test('a bored cat still follows at once', () => {
  const b = createBrain({ x: 100, y: 100 });
  assert.strictEqual(play(b, 9600, beside).move, 'groom');
  assert.strictEqual(play(b, 200, { x: 900, y: 100 }).move, 'run');
});

test('reactions off: it only follows', () => {
  const p = beside, b = createBrain({ x: 100, y: 100, reactions: false });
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
  block(15, 'RawButtonPress', 3); block(15, 'RawButtonPress', 2);
  block(15, 'RawButtonPress', 5); block(16, 'RawButtonRelease', 5); block(15, 'RawButtonPress', 4); block(13, 'RawKeyPress', 38);
  assert.deepStrictEqual(got, [['down', 0], ['up', 0], ['right', 0], ['middle', 0], ['wheel', 1], ['wheel', -1]]);
});

test('a standing paw stays flat however the leg leans, and shared bends add up to what was asked', async () => {
  const { poseAt, share } = await import('../src/petcursor/pose.js');
  const rx = (p, b) => p[b]?.rx || 0;
  for (const [move, t] of [['stand', 1], ['sit', 1], ['stretch', 1.2], ['pounce', 0.3]]) {
    const p = poseAt(move, t), body = rx(p, 'root') + rx(p, 'hips');
    assert.ok(Math.abs(body + rx(p, 'spine') + rx(p, 'chest') + rx(p, 'legFL') + rx(p, 'footFL') + rx(p, 'pawFL')) < 0.02, `${move}: front paw`);
    assert.ok(Math.abs(body + rx(p, 'legBL') + rx(p, 'footBL') + rx(p, 'pawBL')) < 0.02, `${move}: back paw`);
  }
  const asked = { chest: { rx: 0.4 }, head: { rz: -0.6 }, tail3: { rx: 0.2 } }, got = share(asked);
  assert.ok(Math.abs(rx(got, 'spine') + rx(got, 'chest') - 0.4) < 1e-9 && rx(got, 'spine') > 0);
  assert.ok(Math.abs(got.neck.rz + got.head.rz + 0.6) < 1e-9);
  assert.ok(Math.abs(rx(got, 'tail2b') + rx(got, 'tail3') - 0.2) < 1e-9);
  assert.strictEqual(asked.chest.rx, 0.4, 'the pose it was given stays as it was');
});

test('cat.glb and skunk.glb have the skeleton, eyes and moves the app uses', async () => {
  const { CLIPS } = await import('../src/petcursor/pose.js');
  for (const name of ['cat', 'skunk']) {
    const file = fs.readFileSync(path.join(PAGE, `${name}.glb`));
    assert.strictEqual(file.toString('latin1', 0, 4), 'glTF');
    const gltf = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
    const nodes = gltf.nodes.map((n) => n.name);
    for (const n of ['root', 'hips', 'chest', 'head', 'spine', 'neck', 'legFL', 'footBR', 'pawFL', 'pawBR', 'tail5', 'tail5b', 'earTipL', 'eyeL', 'eyeR', 'mouth', 'smile', 'fur']) assert.ok(nodes.includes(n), `${name}: ${n}`);
    assert.deepStrictEqual(gltf.animations.map((a) => a.name).sort(), Object.keys(CLIPS).sort());
  }
});

// The real helper on real Windows: it must start, take the paw, and end when told to.
test('the Windows mouse helper runs', { skip: process.platform !== 'win32' && 'Windows only', timeout: 90000 }, async (t) => {
  t.after(() => mousewatch.stop()); // also when a check fails: a helper left behind keeps the test running for hours
  const got = [];
  const until = async (what) => { for (let i = 0; i < 400 && !got.includes(what); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(got.includes(what), `${what}, got: ${got}`); };
  mousewatch.start((what) => got.push(what));
  await until('ready');
  mousewatch.setPaw(path.join(PAGE, 'paw.cur'));
  await until('paw on');
  // Click the wheel and scroll with Windows' own fake mouse: the helper must see it. On GitHub's empty PC also the real buttons.
  const real = process.env.CI ? '0x2,0x4,0x8,0x10' : '';
  const fake = `Add-Type -Namespace W -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, int d, UIntPtr e);'
[W.M]::mouse_event(0x20,0,0,0,[UIntPtr]::Zero); [W.M]::mouse_event(0x40,0,0,0,[UIntPtr]::Zero); [W.M]::mouse_event(0x800,0,0,-120,[UIntPtr]::Zero)
foreach ($f in @(${real})) { [W.M]::mouse_event($f,0,0,0,[UIntPtr]::Zero) }`;
  await new Promise((r) => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(fake, 'utf16le').toString('base64')], { stdio: 'ignore' }).on('exit', r));
  for (const what of ['middle', 'wheel', ...(real ? ['down', 'up', 'right'] : [])]) await until(what);
  const ended = new Promise((r) => mousewatch._child().on('exit', r));
  mousewatch.stop();
  await ended;
});
