// pose.js: how the cat and skunk move. Pure math, so the app and scripts/make-pets.mjs share it.
//
//   poseAt('walk', 0.4) ─► { chest: { rx: 0.1 }, legFL: { rx: -0.5 }, … }
//        rx, ry, rz   turn a bone (radians)     px, py, pz  move it     sx, sy, sz  stretch it (0 = normal)
//   blend([[pose, 0.7], [pose, 0.3]]) ─► one pose in between, so moves melt into each other
//   applyPose(rig, rest, pose)        ─► puts it on the skeleton
//
// Turning on x: a plus tips the nose down, and swings a leg toward the tail.

const { sin, cos, max, min, abs, PI } = Math;
const TAU = PI * 2;
const TAIL = [1, 2, 3, 4, 5];
const wave = (t, every, late = 0) => sin((t / every) * TAU - late);
const ease = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function sway(p, t, every, size, curl = 0) {
  for (const i of TAIL) p[`tail${i}`] = { rz: size * wave(t, every, i * 0.55), rx: curl };
  return p;
}
const breathe = (t, every, size) => size * wave(t, every);
const fourLegs = (p, fn) => { for (const l of ['FL', 'FR', 'BL', 'BR']) { const [up, low] = fn(l[0] === 'F', l[1] === 'L'); p[`leg${l}`] = up; p[`foot${l}`] = low; } return p; };

// Sitting: the back half goes down, the chest and head stay up.
function sitting(t) {
  const p = sway({}, t, 3.6, 0.13, -0.05);
  Object.assign(p, { hips: { rx: -0.78, py: -0.24, pz: 0.06 }, chest: { rx: 0.2 + breathe(t, 2.8, 0.015) }, head: { rx: 0.52, py: 0.03 } });
  fourLegs(p, (front) => (front ? [{ rx: 0.6, py: -0.03 }, { rx: -0.03 }] : [{ rx: -0.72, py: 0.1, pz: 0.04 }, { rx: 0.1, py: 0.05 }]));
  p.tail1.rx = -0.42; p.tail2.rx = -0.12; p.tail3.rx = 0.05; p.tail4.rx = 0.35; p.tail5.rx = 0.4;
  return flatFeet(p);
}

// A whole turn, said as the shortest angle, so melting into the next move never unwinds it.
const mix = (a, b, k) => a + (b - a) * k;
const wrap = (a) => a - TAU * Math.round(a / TAU);

// Up with the paw, down hard on the pointer, stay low a moment, back. Both paws = it rears up.
function slap(t, long, left, right) {
  const p = {}, k = t / long, both = left * right, one = left - right;
  const up = ease(0.02, 0.3, k) * (1 - ease(0.34, 0.45, k)), hit = ease(0.35, 0.45, k) * (1 - ease(0.66, 1, k));
  const rear = up * (0.2 + 0.4 * both), low = 0.3 * hit;
  for (const i of TAIL) p[`tail${i}`] = { rx: 0.05 * up + 0.04 * hit, rz: one * 0.08 * up };
  fourLegs(p, (front, isLeft) => {
    if (!front) return [{ rx: rear - low, py: 0.02 * hit }, { rx: 0 }];
    const on = isLeft ? left : right;
    return on ? [{ rx: -(1.7 + 0.35 * both) * up - 1.5 * hit, rz: (isLeft ? 0.35 : -0.35) * up, pz: 0.1 * hit, py: 0.05 * hit }, { rx: 0.7 * up - 0.1 * hit }]
      : [{ rx: rear - low - 0.25 * hit, py: 0.06 * hit }, { rx: 0.15 * hit }];
  });
  const out = Object.assign(p, { root: { rx: -rear + low, py: 0.4 * sin(rear) + (0.04 - 0.1 * both) * hit, pz: 0.12 * hit - 0.08 * up, sy: 0.06 * up - 0.07 * hit, sz: 0.09 * hit }, chest: { rx: -0.12 * up + 0.1 * hit, ry: one * (0.18 * up - 0.12 * hit) },
    head: { rx: 0.5 * rear - 0.12 * hit, rz: one * 0.1 * up }, earL: { rx: -0.25 * hit }, earR: { rx: -0.25 * hit } });
  // A raised paw folds back at the wrist, then slaps down flat.
  return ankles(out, (front, isLeft) => (front && (isLeft ? left : right) ? { flat: 1 - up, curl: 0.7 * up } : {}));
}

// The ankles. flat: 1 = the paw lies on the floor however the leg leans, 0 = it follows the leg.
//   curl: a plus lets the toes trail behind, such as a paw that just left the floor.
function ankles(p, fn) {
  const rx = (b) => p[b]?.rx || 0, body = wrap(rx('root')) + rx('hips');
  for (const l of ['FL', 'FR', 'BL', 'BR']) {
    const front = l[0] === 'F', leans = body + (front ? rx('spine') + rx('chest') : 0) + rx(`leg${l}`) + rx(`foot${l}`);
    const { flat = 1, curl = 0 } = fn(front, l[1] === 'L');
    p[`paw${l}`] = { rx: max(-1.5, min(1.5, -leans)) * flat + curl };
  }
  return p;
}
const flatFeet = (p) => ankles(p, () => ({}));

const MOVES = {
  stand(t) {
    const p = sway({}, t, 3.2, 0.1);
    return flatFeet(Object.assign(p, { chest: { rx: breathe(t, 2.6, 0.015) }, head: { rx: breathe(t, 2.6, -0.02), rz: 0.03 * wave(t, 5) }, root: { sy: breathe(t, 2.6, 0.012) } }));
  },
  // Walk: the legs take turns, each crossways pair together. One round = one full stride, so the app can
  // match it to the ground covered and the paws don't slide.
  walk(t) {
    const p = {}, a = (t / 0.56) * TAU, dip = cos(a * 2);
    for (const i of TAIL) p[`tail${i}`] = { rz: 0.11 * sin(a - i * 0.6), rx: 0.05 * sin(a * 2 - i * 0.7) };
    fourLegs(p, (front, left) => { const s = a + (front === left ? 0 : PI) + (front ? 0 : 0.35); return [{ rx: 0.62 * sin(s), py: 0.035 * max(0, -cos(s)) }, { rx: 0.95 * max(0, -cos(s)) }]; });
    Object.assign(p, { root: { py: 0.012 + 0.012 * dip, rz: 0.055 * sin(a), sy: -0.022 * dip }, hips: { ry: 0.1 * sin(a), rz: 0.05 * sin(a + 0.6) }, chest: { ry: -0.13 * sin(a), rx: 0.04 * dip },
      head: { ry: 0.05 * sin(a), rx: 0.06 + 0.055 * sin(a * 2 + 0.5), rz: -0.05 * sin(a) }, earL: { rz: 0.06 * sin(a * 2) }, earR: { rz: -0.06 * sin(a * 2) } });
    // On the floor the paw is flat; it peels off toes last, trails, and reaches out flat again.
    return ankles(p, (front, left) => { const s = a + (front === left ? 0 : PI) + (front ? 0 : 0.35); return { flat: ease(-0.5, 0.3, cos(s) - 0.5 * max(0, sin(s))), curl: 0.75 * max(0, -cos(s + 0.5)) }; });
  },
  // Run: gather all four paws under the body, then fly out long. The back bends with it.
  run(t) {
    const p = {}, a = (t / 0.36) * TAU, s = sin(a), out = 0.5 + 0.5 * s; // out: 0 = bunched up, 1 = stretched
    fourLegs(p, (front, left) => { const x = a + (left ? 0.3 : -0.1), k = front ? -1 : 1; return [{ rx: k * (1.12 * sin(x) - 0.12), pz: k * -0.03 * s }, { rx: 0.95 * max(0, -sin(x + 0.5)) * (front ? 1 : 0.7) }]; });
    for (const i of TAIL) p[`tail${i}`] = { rx: [-0.6, -0.14, -0.1, -0.06, -0.02][i - 1] + 0.12 * sin(a - 0.7 - i * 0.6) };
    const curl = 0.5 - out; // plus = the back is round, minus = it is hollow
    for (const l of ['FL', 'FR', 'BL', 'BR']) p[`paw${l}`] = { rx: 0.45 * p[`leg${l}`].rx + 0.3 * p[`foot${l}`].rx };
    return Object.assign(p, { root: { py: 0.02 + 0.09 * max(0, sin(a + 0.35)), rx: 0.11 * cos(a), sz: 0.12 * (out - 0.45), sy: -0.09 * (out - 0.45) }, hips: { rx: -0.4 * curl },
      spine: { rx: 0.5 * curl }, chest: { rx: 0.1 * curl }, neck: { rx: -0.2 * curl }, head: { rx: 0.06 + 0.16 * (0.5 - out), pz: 0.03 * out }, earL: { rx: -0.5, rz: 0.1 }, earR: { rx: -0.5, rz: -0.1 } });
  },
  sit: sitting,
  // Curled up on the floor.
  sleep(t) {
    const b = breathe(t, 3.8, 1), p = {};
    fourLegs(p, (front) => (front ? [{ rx: -1.25, py: 0.05 }, { rx: 0.2 }] : [{ rx: -1.2, py: 0.09 }, { rx: 0.1 }]));
    [-1.5, 0, 0.05, 0.05, 0.05].forEach((rx, i) => { p[`tail${i + 1}`] = { rx, ry: i ? 0 : 0, rz: [0.5, 0.62, 0.55, 0.45, 0.4][i] }; });
    return flatFeet(Object.assign(p, { root: { py: -0.21, sy: 0.02 * b, sx: 0.008 * b }, hips: { ry: 0.45, rx: -0.06 }, spine: { ry: -0.45, rx: 0.1 }, chest: { ry: -0.4, rx: 0.06 }, neck: { rx: 0.15, ry: -0.1, py: -0.06 }, head: { ry: -0.35, rx: 0.05, rz: 0.22, py: -0.11, pz: 0.07 }, earL: { rz: -0.1 }, earR: { rz: 0.1 } }));
  },
  // Clicks: left button = left paw, right button = right paw, wheel button = both.
  swat: (t) => slap(t, 0.42, 1, 0), swatR: (t) => slap(t, 0.42, 0, 1), pounce: (t) => slap(t, 0.52, 1, 1),
  // Licking a paw.
  groom(t) {
    const p = sitting(t), k = ease(0, 0.3, t) * (1 - ease(2.7, 3, t)), lick = sin(t * 11) * k;
    p.legFR = { rx: 0.6 - 1.75 * k, py: -0.03 + 0.06 * k, rz: 0.22 * k }; p.footFR = { rx: -0.03 - 0.85 * k + 0.1 * lick }; p.pawFR = { rx: mix(p.pawFR.rx, 0.55 + 0.25 * lick, k) };
    p.head = { rx: 0.52 + 0.3 * k + 0.09 * lick, py: 0.03, ry: -0.22 * k, rz: 0.14 * k };
    return p;
  },
  // A long stretch: chest down, bottom up.
  stretch(t) {
    const p = {}, k = ease(0, 0.5, t) * (1 - ease(2.3, 2.8, t)), shake = 0.02 * sin(t * 45) * ease(0.5, 0.8, t) * k;
    for (const i of TAIL) p[`tail${i}`] = { rx: (i === 1 ? -0.1 : -0.12) * k, rz: shake * 2 };
    fourLegs(p, (front) => (front ? [{ rx: -1.95 * k, py: 0.02 * k, pz: 0.05 * k }, { rx: 0.02 * k }] : [{ rx: -0.5 * k }, { rx: 0 }]));
    return flatFeet(Object.assign(p, { hips: { rx: 0.5 * k, py: 0.01 * k }, spine: { rx: 0.12 * k }, chest: { rx: -0.02 * k + shake }, neck: { rx: -0.35 * k }, head: { rx: -0.4 * k, py: 0.02 * k }, earL: { rx: -0.35 * k }, earR: { rx: -0.35 * k } }));
  },
  // Waiting for an answer: sitting up straight, the tip of the tail tapping. page.js draws the little wheel on its head.
  load(t) {
    const p = sitting(t), tap = max(0, sin(t * 3.9));
    p.head.rx -= 0.06; p.head.rz = 0.05 * wave(t, 3.2);
    p.tail4.rx += 0.35 * tap; p.tail5.rx += 0.45 * tap;
    return p;
  },
  // Going to sleep: stand, sit, down on the belly, head on the paws. It can start at SEATED when it sits already.
  lie(t, who) {
    const sit = ease(0, 0.6, t), down = ease(0.95, 1.6, t), nod = 0.16 * ease(1.2, 1.45, t) * (1 - ease(1.6, 2.1, t));
    const p = blend([[MOVES.stand(t), 1 - sit], [poseAt('sit', t, who), sit * (1 - down)], [poseAt('sleep', t, who), sit * down]]);
    (p.head ||= {}).rx = (p.head.rx || 0) - nod; // the head comes down last
    return p;
  },
  // Waking up: head up, onto its feet, a long stretch, and a shake of the head.
  wake(t, who) {
    const up = ease(0.7, 1.15, t), low = ease(1.15, 1.45, t) * (1 - ease(1.95, 2.3, t)), shake = ease(2.3, 2.4, t) * (1 - ease(2.65, 2.8, t)), look = ease(0.1, 0.4, t) * (1 - up);
    const p = blend([[poseAt('sleep', t, who), 1 - up], [MOVES.stand(t), up * (1 - low)], [poseAt('stretch', 1, who), up * low]]);
    const h = (p.head ||= {});
    h.rx = (h.rx || 0) - 0.42 * look; h.py = (h.py || 0) + 0.1 * look; h.rz = (h.rz || 0) + 0.22 * sin(t * 38) * shake;
    return p;
  },
  // Petted by a gentle shake: eyes shut, it turns one slow circle on the spot in little steps.
  purr(t) {
    const p = sway({}, t, 0.9, 0.14), k = ease(0.1, 0.5, t) * (1 - ease(2.2, 2.6, t)), a = (t / 0.44) * TAU, b = 0.012 * sin(t * 70) * k;
    fourLegs(p, (front, left) => { const s = a + (front === left ? 0 : PI); return [{ rx: 0.25 * sin(s) * k, py: 0.05 * max(0, cos(s)) * k }, { rx: 0.3 * max(0, cos(s)) * k }]; });
    p.tail1.rx = 0.12 * k;
    return flatFeet(Object.assign(p, { root: { ry: wrap(TAU * ease(0.2, 2.4, t)), rz: 0.05 * sin(a) * k, py: 0.02 * abs(sin(a)) * k, sx: b, sy: -b }, head: { rx: -0.18 * k, rz: 0.13 * sin(a / 2) * k }, earL: { rz: 0.12 * k }, earR: { rz: -0.12 * k } }));
  },
  // Head up, mouth open.
  meow(t) {
    const p = sway({}, t, 0.9, 0.16), k = ease(0, 0.12, t) * (1 - ease(0.75, 0.95, t));
    return flatFeet(Object.assign(p, { root: { sy: 0.07 * k, sx: -0.03 * k }, spine: { rx: -0.05 * k }, chest: { rx: -0.1 * k }, neck: { rx: -0.15 * k }, head: { rx: -0.32 * k, py: 0.03 * k }, earL: { rx: -0.3 * k }, earR: { rx: -0.3 * k } }));
  },
  // A ball that rolls forward (scrolling). t = how far it has rolled, in turns.
  roll(t, who) {
    const p = {}, high = (who === 'skunk' ? 0.45 : 0.38) + 0.17 * sin(t * TAU) ** 2; // the ball is longer than it is tall
    fourLegs(p, (front) => (front ? [{ rx: -0.9, py: 0.06 }, { rx: 1.1 }] : [{ rx: -1.15, py: 0.05 }, { rx: 0.9 }]));
    [1.3, 0.95, 0.7, 0.5, 0.4].forEach((rx, i) => { p[`tail${i + 1}`] = { rx }; });
    return Object.assign(p, { root: { rx: wrap(t * TAU), py: high - 0.52 * cos(t * TAU), pz: -0.52 * sin(t * TAU) }, hips: { rx: -1.1 }, spine: { rx: 0.8 }, chest: { rx: 0.7 }, neck: { rx: 0.7, py: -0.05 }, head: { rx: 0.8, py: -0.16, pz: -0.06 }, earL: { rx: -0.6 }, earR: { rx: -0.6 } });
  },
  // Shaken too hard: it spins, staggers, drops on its back with its paws in the air, and gets up again.
  dizzy(t, who) {
    const p = {}, spin = ease(0, 0.2, t) * (1 - ease(1.3, 1.6, t)), down = ease(1.45, 1.75, t) * (1 - ease(2.95, 3.35, t)), w = 0.14 * wave(t, 0.5);
    const a = (t / 0.3) * TAU, roll = -2.75 * down, c = 0.42;
    fourLegs(p, (front, left) => [{ rx: 0.4 * sin(a + (front === left ? 0 : PI)) * spin + ((front ? -0.12 : 0.2) + (left ? w : -w)) * down, rz: (left ? 0.16 : -0.16) * (spin + down) }, { rx: (front ? 0.45 : 0.25) * down }]);
    for (const l of ['FL', 'FR', 'BL', 'BR']) p[`paw${l}`] = { rx: (0.6 + 0.2 * wave(t, 0.5, l[1] === 'L' ? 0 : 2)) * down }; // limp paws flop at the ankle
    (who === 'skunk' ? [-0.55, -0.35, -0.38, -0.32, -0.2] : [-0.8, -0.24, -0.14, -0.08, 0]).forEach((rx, i) => { p[`tail${i + 1}`] = { rx: rx * down - 0.1 * spin, rz: 0.22 * spin + (0.06 * wave(t, 1.4, i) + (who === 'skunk' ? 0.3 : 0)) * down }; });
    return Object.assign(p, { root: { ry: wrap(2 * TAU * ease(0, 1.5, t)), rx: 0.08 * sin(a / 2) * spin, rz: roll + 0.16 * sin(a / 3) * spin, px: c * sin(roll), py: down ? c - c * cos(roll) + 0.2 * down : 0 }, head: { rz: (0.3 + 0.12 * wave(t, 0.9)) * down + 0.18 * sin(a / 3) * spin, rx: 0.75 * down }, earL: { rz: -0.1 * down }, earR: { rz: 0.1 * down } });
  },
  // Pushing the ball of yarn along (a drag): chest low, bottom up, back legs trotting.
  drag(t) {
    const p = {}, a = (t / 0.5) * TAU;
    for (const i of TAIL) p[`tail${i}`] = { rz: 0.16 * sin(a - i * 0.6), rx: 0.03 };
    fourLegs(p, (front, left) => { const s = a + (left ? 0 : PI); return front ? [{ rx: -1.2 + 0.16 * sin(s), py: 0.05 + 0.03 * max(0, cos(s)) }, { rx: 0.2 }] : [{ rx: -0.24 + 0.42 * sin(s), py: 0.04 * max(0, -cos(s)) }, { rx: 0.6 * max(0, -cos(s)) }]; });
    return ankles(Object.assign(p, { root: { rx: 0.24, py: -0.06 + 0.015 * cos(a * 2) }, hips: { rz: 0.07 * sin(a) }, chest: { rx: 0.08 }, head: { rx: -0.2, rz: 0.06 * sin(a) } }), (front, left) => ({ flat: front ? 0.5 : 1, curl: front ? 0 : 0.6 * max(0, -cos(a + (left ? 0 : PI))) }));
  },
  // The skunk's own answer to being shaken: tail straight up, then the cloud.
  stink(t) {
    const p = {}, up = ease(0, 0.25, t), shake = 0.12 * wave(t, 0.16) * up;
    [0.35, -0.12, -0.12, -0.1, -0.1].forEach((rx, i) => { p[`tail${i + 1}`] = { rx: rx * up, rz: shake * 0.6 }; });
    return flatFeet(Object.assign(p, { hips: { rx: 0.22 * up }, chest: { rx: 0.05 * up }, head: { rx: -0.35 * up, ry: 0.5 * up }, legFL: { rx: -0.3 * up }, legFR: { rx: -0.3 * up }, legBL: { rx: -0.22 * up }, legBR: { rx: -0.22 * up }, root: { rz: shake * 0.2 } }));
  },
  // A happy hop (an answer is ready, or the morph just finished).
  hop(t) {
    const p = sway({}, t, 0.5, 0.2), a = min(1, t / 0.45), h = sin(a * PI), land = ease(0.38, 0.46, t) * (1 - ease(0.46, 0.65, t));
    fourLegs(p, (front) => [{ rx: (front ? -0.6 : 0.6) * h }, { rx: 0.4 * h }]);
    return Object.assign(p, { root: { py: 0.34 * h, sy: 0.1 * h - 0.16 * land, sx: 0.09 * land, sz: 0.09 * land }, head: { rx: -0.2 * h }, earL: { rz: -0.2 * h }, earR: { rz: 0.2 * h } });
  }
};

// How long each move is; loop = it goes round and round.
export const CLIPS = {
  stand: { seconds: 5.2, loop: true }, walk: { seconds: 0.56, loop: true }, run: { seconds: 0.36, loop: true }, sit: { seconds: 5.2, loop: true },
  sleep: { seconds: 3.8, loop: true }, swatR: { seconds: 0.42 }, pounce: { seconds: 0.52 }, drag: { seconds: 0.5, loop: true }, groom: { seconds: 3 }, stretch: { seconds: 2.8 }, load: { seconds: 3.2, loop: true }, lie: { seconds: 2.1 }, wake: { seconds: 2.8 }, purr: { seconds: 2.6 }, meow: { seconds: 1 }, swat: { seconds: 0.5 }, roll: { seconds: 1, loop: true },
  dizzy: { seconds: 3.6 }, stink: { seconds: 1.4 }, hop: { seconds: 0.7 }
};

export const SEATED = 0.7; // seconds into 'lie' when it sits
// What the eyes do during a move.
export function eyesAt(name, t) {
  if (name === 'lie') return t < 1.5 ? 'open' : 'sleep';
  if (name === 'wake') return t < 0.2 ? 'sleep' : t > 1.2 && t < 2.1 ? 'happy' : 'open';
  return { purr: 'happy', meow: 'happy', stretch: 'happy', groom: 'happy', hop: 'happy', roll: 'happy', sleep: 'sleep', dizzy: 'dizzy' }[name] || 'open';
}

// The skunk's plume is too big to lie on the floor, so it carries it high where the cat lays its tail down.
const PLUME = { sit: [0.62, 0.05, 0, 0, 0], groom: [0.62, 0.05, 0, 0, 0], load: [0.62, 0.05, 0, 0, 0], run: [-0.02, 0.02, 0.05, 0.05, 0.05], sleep: [-0.95, 0.1, 0.1, 0.1, 0.1] };
export const MOVE_NAMES = Object.keys(MOVES); // the tests check that every clip really has its move
export function poseAt(name, t, who = 'cat') {
  const p = (MOVES[name] || MOVES.stand)(t, who);
  if (who === 'skunk' && PLUME[name]) PLUME[name].forEach((rx, i) => { p[`tail${i + 1}`].rx = rx; });
  return p;
}

export function blend(list) {
  const out = {};
  for (const [pose, k] of list) for (const [bone, c] of Object.entries(pose)) {
    const o = (out[bone] ||= {});
    for (const [axis, v] of Object.entries(c)) o[axis] = (o[axis] || 0) + v * k;
  }
  return out;
}

export const restOf = (rig) => Object.fromEntries(Object.entries(rig).map(([b, o]) => [b, o.position.clone()]));

// One bend, shared by neighboring joints, so the skin curves instead of folding in one spot.
//   [joint that gets a share, joint it comes from, how much]
const SHARED = [['spine', 'chest', 0.5], ['neck', 'head', 0.45], ...TAIL.slice(1).map((i) => [`tail${i - 1}b`, `tail${i}`, 0.5]), ['tail5b', 'tail5', 0.35]];
export function share(pose) {
  const out = { ...pose };
  for (const [to, from, k] of SHARED) {
    if (!pose[from]) continue;
    const a = (out[from] = { ...pose[from] }), b = (out[to] = { ...pose[to] });
    for (const axis of ['rx', 'ry', 'rz']) if (a[axis]) { b[axis] = (b[axis] || 0) + a[axis] * k; a[axis] *= 1 - k; }
  }
  for (const s of ['L', 'R']) if (pose[`ear${s}`]) out[`earTip${s}`] = { rx: (pose[`ear${s}`].rx || 0) * 0.6, rz: (pose[`ear${s}`].rz || 0) * 0.6, ...pose[`earTip${s}`] }; // soft tips fold a little more
  return out;
}

export function applyPose(rig, rest, asked) {
  const pose = share(asked);
  for (const [name, bone] of Object.entries(rig)) {
    const c = pose[name] || {};
    bone.rotation.set(c.rx || 0, c.ry || 0, c.rz || 0);
    bone.position.set(rest[name].x + (c.px || 0), rest[name].y + (c.py || 0), rest[name].z + (c.pz || 0));
    bone.scale.set(1 + (c.sx || 0), 1 + (c.sy || 0), 1 + (c.sz || 0));
  }
}
