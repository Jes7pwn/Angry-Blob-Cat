// brain.js: decides where the cat goes and what it does. Pure math: no windows, no clock of its own,
// so test/petcursor.test.js can play whole scenes in a millisecond.
//
//   where the pointer is ─┐
//   clicks, wheel        ─┼─► step(ms, pointer) ─► { x, y, move, face, look, … }
//   what the app is doing ┘
//
//   far from the pointer ─► run ─► closer ─► walk ─► next to it ─► stand ─► sit (3 s) ─► sleep (45 s)
//   click ─► swat     drag ─► hold on     wheel ─► roll     shake hard ─► dizzy (the skunk: stink)
//
// x, y = the middle of the animal on the screen. Numbers in pixels are for size 1.

const NEAR = 74;           // it stops this far from the pointer, so it never covers what you point at
const SLACK = 26;          // the pointer may move this much more before it gets up
const COVER = 44;          // closer than this it's in the way: it steps aside
const RUN_AT = 300;        // pixels per second where walking becomes running
const TOP_SPEED = 1700;
const SIT_AFTER = 3000;
const SLEEP_AFTER = 45000;
const DRAG = 14;           // held and moved this far = a drag, not a click
const SHAKE = { turns: 6, size: 70, within: 1100 };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function createBrain({ animal = 'cat', size = 1, x = 0, y = 0, reactions = true } = {}) {
  let vx = 0, vy = 0;
  let chasing = false, aside = null, coveredFor = 0;
  let restingFor = 0, act = null;        // act = { move, left } a short move that plays to its end
  let button = null, rolling = 0, rollDir = 1;
  let last = null, turns = [], swing = { from: 0, dir: 0 };
  let home = null, face = 0.5, side = 1;

  const play = (move, ms) => { act = { move, left: ms }; restingFor = 0; };

  // Shaking = the pointer turns around again and again, with big swings.
  function watchShake(now, p) {
    const dx = p.x - (last?.x ?? p.x);
    if (!dx) return false;
    const dir = Math.sign(dx);
    if (dir !== swing.dir) {
      if (Math.abs((last?.x ?? p.x) - swing.from) > SHAKE.size) turns.push(now);
      swing = { from: last?.x ?? p.x, dir };
    }
    turns = turns.filter((t) => now - t < SHAKE.within);
    if (turns.length < SHAKE.turns) return false;
    turns = [];
    return true;
  }

  function moveTo(tx, ty, dt, { stop = 0, pull = 5, top = TOP_SPEED } = {}) {
    const dx = tx - x, dy = ty - y, far = Math.hypot(dx, dy);
    const want = far > stop ? clamp((far - stop) * pull, 70, top) * Math.sqrt(size) : 0;
    const ease = 1 - Math.exp(-dt * 11);
    vx += ((far ? (dx / far) * want : 0) - vx) * ease;
    vy += ((far ? (dy / far) * want : 0) - vy) * ease;
    const step = Math.hypot(vx, vy) * dt, room = Math.max(0, far - stop);
    const k = step > room && step > 0 ? room / step : 1; // never past the goal
    x += vx * dt * k; y += vy * dt * k;
    return far - stop < 2;
  }

  let now = 0;
  function step(ms, p) {
    const dt = clamp(ms, 1, 100) / 1000;
    now += ms;
    const moved = last ? Math.hypot(p.x - last.x, p.y - last.y) : 0;
    if (reactions && watchShake(now, p) && !act && !home) play(animal === 'skunk' ? 'stink' : 'dizzy', animal === 'skunk' ? 1900 : 2600);
    last = { x: p.x, y: p.y };
    const reach = NEAR * size;
    const dx = p.x - x, dy = p.y - y, far = Math.hypot(dx, dy);
    let move = 'stand', speed = 0;

    if (button && !button.drag && Math.hypot(p.x - button.x, p.y - button.y) > DRAG) button.drag = true;

    if (home) {
      // Going home to change back. A goal, not the pointer.
      const there = moveTo(home.x, home.y, dt, { pull: 7 });
      home.left -= ms;
      if (there || home.left <= 0) home.done = true;
    } else if (act) {
      vx = vy = 0;
      act.left -= ms;
      move = act.move;
      if (act.left <= 0) act = null;
      return out(move, 0, p);
    } else if (button?.drag) {
      // Holding on: right next to the pointer, paws up.
      side = dx >= 0 ? 1 : -1;
      moveTo(p.x - side * 40 * size, p.y + 34 * size, dt, { pull: 16, top: 6000 });
      restingFor = 0; chasing = false;
      return out('hold', 0, p);
    } else {
      if (!chasing && far > reach + SLACK * size) chasing = true;
      if (chasing) {
        aside = null;
        if (moveTo(p.x, p.y, dt, { stop: reach })) chasing = false;
      } else if (aside) {
        if (moveTo(aside.x, aside.y, dt, { pull: 6, top: 420 })) aside = null;
      } else {
        vx *= 0.5; vy *= 0.5;
        coveredFor = far < COVER * size && !moved ? coveredFor + ms : 0;
        if (coveredFor > 500) { const s = dx > 0 ? -1 : 1; aside = { x: p.x + s * reach, y: p.y + 14 * size }; coveredFor = 0; }
      }
    }

    speed = Math.hypot(vx, vy);
    if (speed > 25) {
      restingFor = 0;
      move = speed > RUN_AT ? 'run' : 'walk';
      face = Math.atan2(vx, vy * 1.4);
      side = vx >= 0 ? 1 : -1;
      if (rolling > 0) { rolling -= ms; move = 'roll'; }
      return out(move, speed, p);
    }
    if (rolling > 0) {
      rolling -= ms; restingFor = 0;
      return out('roll', 0, p);
    }
    restingFor = moved > 3 && restingFor < SLEEP_AFTER ? Math.min(restingFor, SIT_AFTER) : restingFor + ms;
    move = restingFor > SLEEP_AFTER ? 'sleep' : restingFor > SIT_AFTER ? 'sit' : 'stand';
    face = clamp((p.x - x) / (170 * size), -0.75, 0.75) || 0.4 * side;
    return out(move, 0, p);
  }

  function out(move, speed, p) {
    const rate = move === 'walk' ? clamp(speed / (150 * size), 0.6, 1.9) : move === 'run' ? clamp(speed / (640 * size), 0.8, 1.6) : move === 'roll' ? 1.5 * rollDir : 1;
    let f = face;
    if (move === 'hold') f = side * 0.75;
    if (move === 'swat') f = clamp((p.x - x) / (80 * size), -1, 1) * 1.1;
    if (move === 'dizzy') f = 0.15;
    if (move === 'stink') f = p.x >= x ? -2.2 : 2.2; // tail toward the pointer
    if (move === 'roll') f = side * 1.35;
    return { x, y, move, rate, face: f, look: { x: clamp((p.x - x) / (260 * size), -1, 1), y: clamp((p.y - (y - 20 * size)) / (260 * size), -1, 1) },
      home: !!home?.done, asleep: move === 'sleep', still: ['sit', 'stand', 'sleep'].includes(move) && !aside };
  }

  return {
    step,
    press(p) { if (reactions) { button = { x: p.x, y: p.y, drag: false }; if (!home) { act = null; play('swat', 460); } } },
    release() { button = null; },
    wheel(dir) { if (reactions && !act) { rolling = 380; rollDir = dir < 0 ? -1 : 1; restingFor = 0; } },
    hop() { if (!home && !button) play('hop', 680); },
    goHome(to, ms = 2500) { home = { ...to, left: ms, done: false }; act = null; button = null; rolling = 0; },
    set(options) { ({ size = size, reactions = reactions } = options); },
    get at() { return { x, y }; }
  };
}

module.exports = { createBrain, NEAR, SIT_AFTER, SLEEP_AFTER };
