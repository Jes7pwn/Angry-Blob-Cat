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
  p.tail1.rx = -0.95; p.tail2.rx = -0.25; p.tail3.rx = 0.2; p.tail4.rx = 0.45; p.tail5.rx = 0.4;
  return p;
}

const MOVES = {
  stand(t) {
    const p = sway({}, t, 3.2, 0.1);
    return Object.assign(p, { chest: { rx: breathe(t, 2.6, 0.015) }, head: { rx: breathe(t, 2.6, -0.02), rz: 0.03 * wave(t, 5) }, root: { sy: breathe(t, 2.6, 0.012) } });
  },
  // Walk: the legs take turns, each crossways pair together.
  walk(t) {
    const p = sway({}, t, 0.56, 0.1), a = (t / 0.56) * TAU;
    fourLegs(p, (front, left) => { const s = a + (front === left ? 0 : PI); return [{ rx: 0.55 * sin(s) }, { rx: 0.75 * max(0, cos(s + PI)) }]; });
    return Object.assign(p, { root: { py: 0.022 * abs(sin(a)), rz: 0.035 * sin(a) }, hips: { ry: 0.07 * sin(a) }, chest: { ry: -0.08 * sin(a) }, head: { ry: 0.04 * sin(a), rx: 0.03 * sin(a * 2) } });
  },
  // Run: both front legs, then both back legs, and the back bends.
  run(t) {
    const p = {}, a = (t / 0.36) * TAU, s = sin(a);
    fourLegs(p, (front, left) => { const x = a + (front ? 0 : PI * 0.85) + (left ? 0.35 : 0); return [{ rx: 0.95 * sin(x) }, { rx: 0.9 * max(0, -cos(x)) }]; });
    for (const i of TAIL) p[`tail${i}`] = { rx: (i === 1 ? -0.42 : 0) + 0.1 * sin(a - i * 0.6) };
    return Object.assign(p, { root: { py: 0.05 + 0.07 * sin(a + 0.9), rx: 0.05 * cos(a) }, hips: { rx: -0.16 * s }, chest: { rx: 0.22 * s }, head: { rx: -0.1 * s }, earL: { rx: -0.35 }, earR: { rx: -0.35 } });
  },
  sit: sitting,
  // Curled up on the floor.
  sleep(t) {
    const b = breathe(t, 3.8, 1), p = {};
    fourLegs(p, (front) => (front ? [{ rx: -1.25, py: 0.05 }, { rx: 0.2 }] : [{ rx: -1.2, py: 0.09 }, { rx: 0.1 }]));
    [-1.5, 0, 0.05, 0.05, 0.05].forEach((rx, i) => { p[`tail${i + 1}`] = { rx, ry: i ? 0 : 0, rz: [0.5, 0.62, 0.55, 0.45, 0.4][i] }; });
    return Object.assign(p, { root: { py: -0.21, sy: 0.02 * b, sx: 0.008 * b }, hips: { ry: 0.25 }, chest: { ry: -0.5, rx: 0.06 }, head: { ry: -0.35, rx: 0.12, rz: 0.22, py: -0.17, pz: 0.09 }, earL: { rz: -0.1 }, earR: { rz: 0.1 } });
  },
  // One quick slap at the pointer (a click).
  swat(t) {
    const p = sway({}, t, 0.9, 0.2), up = ease(0, 0.09, t) * (1 - ease(0.13, 0.2, t)), hit = ease(0.13, 0.2, t) * (1 - ease(0.3, 0.45, t));
    return Object.assign(p, { hips: { rx: -0.1 * up + 0.14 * hit }, chest: { rx: -0.12 * up + 0.12 * hit, ry: 0.12 * up }, head: { rx: 0.1 * up + 0.12 * hit },
      legFR: { rx: -1.9 * up - 0.95 * hit, rz: -0.15 * up, pz: 0.05 * hit }, footFR: { rx: 0.5 * up }, earL: { rz: -0.25 * hit }, earR: { rz: 0.25 * hit } });
  },
  // Up on the back legs, hugging the thing you drag.
  hold(t) {
    const p = sway({}, t, 0.8, 0.2, -0.1), k = 0.1 * wave(t, 0.5);
    p.tail1.rx = 0.45;
    return Object.assign(p, { root: { py: -0.02, pz: 0.1 }, hips: { rx: -0.95 }, chest: { rx: -0.12 }, head: { rx: 0.72, py: 0.02 },
      legFL: { rx: -1.15 + k, rz: 0.1 }, legFR: { rx: -1.15 - k, rz: -0.1 }, footFL: { rx: -0.25 }, footFR: { rx: -0.25 }, legBL: { rx: 0.95, rz: 0.1 }, legBR: { rx: 0.95, rz: -0.1 }, footBL: { rx: k }, footBR: { rx: -k } });
  },
  // A ball that rolls forward (scrolling). t = how far it has rolled, in turns.
  roll(t) {
    const p = {};
    fourLegs(p, (front) => (front ? [{ rx: -0.9, py: 0.06 }, { rx: 1.1 }] : [{ rx: -1.15, py: 0.05 }, { rx: 0.9 }]));
    [0.95, 0.75, 0.75, 0.6, 0.5].forEach((rx, i) => { p[`tail${i + 1}`] = { rx }; });
    return Object.assign(p, { root: { rx: t * TAU, py: 0.52 - 0.55 * cos(t * TAU), pz: -0.55 * sin(t * TAU) }, hips: { rx: -0.6 }, chest: { rx: 1.15 }, head: { rx: 1.05, py: -0.06, pz: -0.1 }, earL: { rx: -0.6 }, earR: { rx: -0.6 } });
  },
  // Shaken too hard: flopped on its side, paws wobbling.
  dizzy(t) {
    const p = {}, w = 0.2 * wave(t, 0.7);
    fourLegs(p, (front, left) => [{ rx: (front ? -0.35 : 0.35) + (left ? w : -w), rz: left ? 0.12 : -0.12 }, { rx: 0.25 }]);
    [-0.5, -0.1, 0.05, 0.15, 0.2].forEach((rx, i) => { p[`tail${i + 1}`] = { rx, rz: 0.1 * wave(t, 1.4, i) - 0.05 }; });
    return Object.assign(p, { root: { rz: -1.38, py: 0.3, px: -0.5 }, hips: { ry: 0.1 }, chest: { rz: 0.12 }, head: { rz: 0.16 + 0.1 * wave(t, 0.9), rx: 0.05 }, earL: { rz: -0.2 }, earR: { rz: 0.2 } });
  },
  // The skunk's own answer to being shaken: tail straight up, then the cloud.
  stink(t) {
    const p = {}, up = ease(0, 0.25, t), shake = 0.12 * wave(t, 0.16) * up;
    [0.35, -0.12, -0.12, -0.1, -0.1].forEach((rx, i) => { p[`tail${i + 1}`] = { rx: rx * up, rz: shake * 0.6 }; });
    return Object.assign(p, { hips: { rx: 0.22 * up }, chest: { rx: 0.05 * up }, head: { rx: -0.35 * up, ry: 0.5 * up }, legFL: { rx: -0.3 * up }, legFR: { rx: -0.3 * up }, legBL: { rx: -0.22 * up }, legBR: { rx: -0.22 * up }, root: { rz: shake * 0.2 } });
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
  sleep: { seconds: 3.8, loop: true }, swat: { seconds: 0.5 }, hold: { seconds: 0.8, loop: true }, roll: { seconds: 1, loop: true },
  dizzy: { seconds: 1.4, loop: true }, stink: { seconds: 1.4 }, hop: { seconds: 0.7 }
};

// The skunk's plume is too big to lie on the floor, so it carries it high where the cat lays its tail down.
const PLUME = { sit: [0.62, 0.05, 0, 0, 0], sleep: [-0.95, 0.1, 0.1, 0.1, 0.1], dizzy: [-0.2, 0, 0.1, 0.1, 0.1] };
export function poseAt(name, t, who = 'cat') {
  const p = (MOVES[name] || MOVES.stand)(t);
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

export function applyPose(rig, rest, pose) {
  for (const [name, bone] of Object.entries(rig)) {
    const c = pose[name] || {};
    bone.rotation.set(c.rx || 0, c.ry || 0, c.rz || 0);
    bone.position.set(rest[name].x + (c.px || 0), rest[name].y + (c.py || 0), rest[name].z + (c.pz || 0));
    bone.scale.set(1 + (c.sx || 0), 1 + (c.sy || 0), 1 + (c.sz || 0));
  }
}
