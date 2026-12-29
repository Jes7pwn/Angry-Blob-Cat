// brain.js: decides where the cat goes and what it does. Pure math: no windows, no clock of its own,
// so test/petcursor.test.js can play whole scenes in a millisecond.
//
//   where the pointer is ─┐
//   clicks, wheel        ─┼─► step(ms, pointer) ─► { x, y, move, face, look, … }
//   what the app is doing ┘
//
//   the pointer moves ─► it keeps right up: walk, or run ─► stand with a paw on it ─► sit (3 s) ─► sleep (45 s)
//   left click ─► left paw     right click ─► right paw     wheel button ─► both paws
//   drag ─► push the yarn      wheel ─► roll
//   small shake on the cat ─► purr and turn     big shake ─► spin and fall (the skunk: stink)
//   bored = it licks a paw, meows, then stretches     the app is thinking ─► it sits and waits with a loading wheel
//
// x, y = the middle of the animal on the screen. Numbers in pixels are for size 1.

const NEAR = 50;           // its middle stays this far beside the pointer, so only a paw touches what you point at …
const LIFT = 34;           // … and this far above it, because the paws are lower than the middle
const SLACK = 9;           // the pointer may move this much more before it follows
const TURN = 60;           // the pointer goes this far one way ─► the cat changes sides to walk behind it
const RUN_AT = 300;        // pixels per second where walking becomes running
const TOP_SPEED = 4200;    // it has to keep up with a quick flick
const SIT_AFTER = 3000;
const SLEEP_AFTER = 45000;
const DRAG = 14;           // held and moved this far = a drag, not a click
const SHAKE = { turns: 6, size: 70, within: 1100 };
const PET = { turns: 5, size: 10, within: 1200, near: 150 }; // the same, but small and close: petting
const STRIDE = { walk: 62, run: 150 };                       // pixels covered in one round of the legs
const BORED = [9000, 20000, 32000];                          // at these times of rest it does something small
const FACES = { drag: 1.15, roll: 1.35, dizzy: 0.9, swat: 1.05, swatR: 1.05, pounce: 0.85 }; // which way these look best
const IDLE = { groom: 3000, meow: 950, stretch: 2800 };      // ms, in the order it does them
const LIE = 2100, WAKE = 2800, UP = 900;                     // going to sleep, waking up, and when it's awake enough to run
const PAWS = { left: ['swat', 420], right: ['swatR', 420], middle: ['pounce', 520] };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function createBrain({ animal = 'cat', size = 1, x = 0, y = 0, reactions = true } = {}) {
  let vx = 0, vy = 0;
  let chasing = false, thinking = false, asleep = false;
  let restingFor = 0, act = null;        // act = { move, left } a short move that plays to its end
  let button = null, rolling = 0, rollDir = 1;
  let last = null, turns = [], swing = { from: 0, dir: 0 };
  let home = null, face = 0.95, side = 1; // side 1 = left of the pointer, looking right
  let pets = [], going = { from: x, dir: 0, at: x };

  let count = 0; // goes up with every short move, so a second click swats again
  const play = (move, ms) => { count++; act = { move, left: ms }; restingFor = 0; };

  // Shaking = the pointer turns around again and again, with big swings.
  // Returns 'big', 'small' or ''.
  function watchShake(now, p) {
    const dx = p.x - (last?.x ?? p.x);
    if (!dx) return '';
    const dir = Math.sign(dx);
    if (dir !== swing.dir) {
      const wide = Math.abs((last?.x ?? p.x) - swing.from);
      if (wide > SHAKE.size) turns.push(now);
      else if (wide > PET.size && Math.hypot(p.x - x, p.y - y) < PET.near * size) pets.push(now);
      swing = { from: last?.x ?? p.x, dir };
    }
    turns = turns.filter((t) => now - t < SHAKE.within);
    pets = pets.filter((t) => now - t < PET.within);
    if (turns.length >= SHAKE.turns) { turns = []; pets = []; return 'big'; }
    if (pets.length >= PET.turns) { pets = []; return 'small'; }
    return '';
  }

  // The place beside the pointer. It changes sides once the pointer has clearly gone the other way.
  function goal(p) {
    const d = Math.sign(p.x - going.at);
    if (d && d !== going.dir) going = { from: going.at, dir: d, at: p.x };
    going.at = p.x;
    if (going.dir && Math.abs(p.x - going.from) > TURN * size) side = going.dir;
    return { x: p.x - side * NEAR * size, y: p.y - LIFT * size };
  }

  function moveTo(tx, ty, dt, { stop = 0, pull = 14, top = TOP_SPEED } = {}) {
    const dx = tx - x, dy = ty - y, far = Math.hypot(dx, dy);
    const want = far > stop ? clamp((far - stop) * pull, 70, top) * Math.sqrt(size) : 0;
    const ease = 1 - Math.exp(-dt * 24);
    vx += ((far ? (dx / far) * want : 0) - vx) * ease;
    vy += ((far ? (dy / far) * want : 0) - vy) * ease;
    const step = Math.hypot(vx, vy) * dt, room = Math.max(0, far - stop);
    const k = step > room && step > 0 ? room / step : 1; // never past the goal
    x += vx * dt * k; y += vy * dt * k;
    return far - stop < 2;
  }

  // Which way the body turns. Going sideways it keeps its face a little toward you; only going up shows its back.
  const heading = (hx, hy) => { const a = Math.atan2(hx, hy * 1.2); return Math.abs(a) < 1.95 ? clamp(a, -1.3, 1.3) : Math.sign(a) * Math.max(2.05, Math.min(2.5, Math.abs(a))); };

  let now = 0;
  function step(ms, p) {
    const dt = clamp(ms, 1, 100) / 1000;
    now += ms;
    const moved = last ? Math.hypot(p.x - last.x, p.y - last.y) : 0;
    const shaken = reactions && !home ? watchShake(now, p) : '';
    if (shaken === 'big' && act?.move !== 'dizzy' && act?.move !== 'stink') play(animal === 'skunk' ? 'stink' : 'dizzy', animal === 'skunk' ? 1900 : 3600);
    if (shaken === 'small' && !button && !act) play('purr', 2600);
    last = { x: p.x, y: p.y };
    const to = goal(p), far = Math.hypot(to.x - x, to.y - y);
    let move = 'stand', speed = 0;

    if (button && !button.drag && Math.hypot(p.x - button.x, p.y - button.y) > DRAG) button.drag = true;

    if (home) {
      // Going home to change back. A goal, not the pointer.
      const there = moveTo(home.x, home.y, dt, { pull: 7 });
      home.left -= ms;
      if (there || home.left <= 0) home.done = true;
    } else if (act) {
      act.left -= ms;
      move = act.move;
      if (move in IDLE || move === 'lie') { restingFor += ms; if (far > SLACK * size) { act.left = 0; asleep = false; } } // never too busy to follow
      if (move === 'wake' && far > 160 * size && act.left < WAKE - UP) act.left = 0;
      if (Object.values(PAWS).some(([m]) => m === move)) moveTo(to.x, to.y, dt); // a click on the way doesn't stop it
      else vx = vy = 0;
      if (act.left <= 0) act = null;
      return out(move, 0, p);
    } else if (button?.drag) {
      moveTo(to.x, to.y, dt, { pull: 20, top: 6000 });
      restingFor = 0; chasing = false;
      speed = Math.hypot(vx, vy);
      return out('drag', speed, p);
    } else {
      if (far > SLACK * size) chasing = true;
      if (chasing) { if (moveTo(to.x, to.y, dt)) chasing = false; } else { vx *= 0.5; vy *= 0.5; }
    }

    speed = Math.hypot(vx, vy);
    if (speed > 25) {
      restingFor = 0;
      move = speed > RUN_AT ? 'run' : 'walk';
      if (speed > 90 || home) face = heading(vx, vy); // a tiny step doesn't turn it around
      if (rolling > 0) { rolling -= ms; move = 'roll'; }
      return out(move, speed, p);
    }
    if (rolling > 0) {
      rolling -= ms; restingFor = 0;
      return out('roll', 0, p);
    }
    const before = restingFor;
    restingFor = moved > 3 && restingFor < SLEEP_AFTER ? Math.min(restingFor, SIT_AFTER) : restingFor + ms;
    if (asleep && (moved > 3 || thinking)) { asleep = false; restingFor = 0; play('wake', WAKE); return out('wake', 0, p); }
    if (thinking) { restingFor = Math.min(restingFor, SIT_AFTER); face = 0.95 * side; return out(restingFor > 300 ? 'load' : 'stand', 0, p); }
    const bored = BORED.findIndex((t) => before < t && restingFor >= t);
    if (bored >= 0) { const m = Object.keys(IDLE)[bored]; act = { move: m, left: IDLE[m] }; count++; }
    if (before <= SLEEP_AFTER && restingFor > SLEEP_AFTER) { act = { move: 'lie', left: LIE }; count++; }
    asleep = restingFor > SLEEP_AFTER;
    if (act) return out(act.move, 0, p);
    move = restingFor > SLEEP_AFTER ? 'sleep' : restingFor > SIT_AFTER ? 'sit' : 'stand';
    face = 0.95 * side;
    return out(move, 0, p);
  }

  function out(move, speed, p) {
    // Legs follow the ground: rounds per second = speed ÷ stride. A very fast run only gets longer, not faster.
    const rate = move === 'walk' ? clamp((speed / (STRIDE.walk * size)) * 0.56, 0.5, 2.4) : move === 'run' ? clamp((speed / (STRIDE.run * size)) * 0.36, 0.85, 1.5) : move === 'roll' ? 1.5 * rollDir : move === 'drag' ? clamp(speed / (240 * size), 0, 2) : 1;
    let f = face;
    if (move in FACES) f = side * FACES[move];
    if (move === 'stink') f = p.x >= x ? -2.2 : 2.2; // tail toward the pointer
    return { x, y, move, count, rate, face: f, look: { x: clamp((p.x - x) / (260 * size), -1, 1), y: clamp((p.y - (y - 20 * size)) / (260 * size), -1, 1) },
      home: !!home?.done, asleep: move === 'sleep', still: ['sit', 'stand', 'load', 'sleep'].includes(move) };
  }

  return {
    step,
    press(p, which = 'left') {
      if (!reactions) return;
      if (which === 'left') button = { x: p.x, y: p.y, drag: false }; // only the left button drags
      if (!home) play(...PAWS[which]);
    },
    release() { button = null; },
    think(on) { thinking = !!on; },
    wheel(dir) { if (reactions && !act) { rolling = 640; rollDir = dir < 0 ? -1 : 1; restingFor = 0; } },
    hop() { if (!home && !button) play('hop', 680); },
    goHome(to, ms = 2500) { home = { ...to, left: ms, done: false }; act = null; button = null; rolling = 0; },
    set(options) { ({ size = size, reactions = reactions } = options); },
    get at() { return { x, y }; }
  };
}

module.exports = { createBrain, NEAR, LIFT, SIT_AFTER, SLEEP_AFTER };
