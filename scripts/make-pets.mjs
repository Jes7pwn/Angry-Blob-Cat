// scripts/make-pets.mjs
// ------------------------------------------------------------
// 🐈‍⬛🦨 Builds the 3D cat and skunk for cat cursor mode, from nothing but numbers.
//
//   a list of soft blobs ("clay": where, how big, which bone it follows)
//        │  melted together (a signed distance field: how far is this point from the clay?)
//        ▼
//   a skin of small triangles over the clay (surface nets)
//        │  colors + bone weights for every corner
//        ▼
//   src/petcursor/cat.glb, skunk.glb   (with skeleton, eyes and ready-made moves)
//
//   and paw.cur, the paw that can replace the Windows arrow
//
//   node scripts/make-pets.mjs         run it again after changing a number below
//
// No outside art is used. The .glb files also open in Blender and the 3D viewer.
// Skeleton (dots = joints):
//
//   tail1 • tail1b • tail2 … tail5b      earL • earTipL
//          ╲                                  ╱
//          hips ──• spine ──• chest ──• neck ──• head
//           │                  │
//        legB• hip           legF• shoulder
//           │                  │
//        footB• knee         footF• elbow
//           │                  │
//         pawB• ankle         pawF• wrist
//
// Axes: y is up, the animal looks toward +z, x is its left side. 1 unit is about a cat's height.
// ------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import sharp from 'sharp';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { CLIPS, poseAt, applyPose, restOf } from '../src/petcursor/pose.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'petcursor');
const CELL = 0.026; // triangle size: smaller = smoother and a bigger file
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// The same "random" numbers every time, so the same script always makes the same animal.
function dice(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

// ---------- Clay shapes ----------
//   blob  a stretched ball               tube  a stick with round ends, thick or thin at each end
const blob = (bone, at, r, o = {}) => ({ kind: 'blob', bone, at: V(...at), r: V(...r), tilt: o.tilt ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.tilt)).invert() : null, k: o.k ?? 0.06, part: o.part || 'body' });
// A pull is no clay: it only tells the skin near it to follow a joint that has no shape of its own.
const pull = (bone, at, r) => ({ ...blob(bone, at, r), pull: true });
const tube = (bone, a, b, ra, rb, o = {}) => ({ kind: 'tube', bone, a: V(...a), b: V(...b), ra, rb, k: o.k ?? 0.05, part: o.part || 'body' });

const q = new THREE.Vector3(), w = new THREE.Vector3();
function distance(s, p) {
  if (s.kind === 'blob') {
    q.copy(p).sub(s.at);
    if (s.tilt) q.applyQuaternion(s.tilt);
    w.copy(q).divide(s.r);
    const k0 = w.length();
    if (k0 < 1e-6) return -Math.min(s.r.x, s.r.y, s.r.z);
    return (k0 * (k0 - 1)) / w.divide(s.r).length();
  }
  q.copy(p).sub(s.a);
  w.copy(s.b).sub(s.a);
  const h = Math.min(1, Math.max(0, q.dot(w) / w.lengthSq()));
  return q.addScaledVector(w, -h).length() - mix(s.ra, s.rb, h);
}
const melt = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function clay(shapes, p) { let d = 9; for (const s of shapes) if (!s.pull) d = melt(d, distance(s, p), s.k); return d; }

// ---------- Clay → triangles (surface nets) ----------
// Every little cube the surface passes through gets one point, in the middle of where its edges cross.
function skin(shapes) {
  const box = new THREE.Box3();
  for (const s of shapes) {
    if (s.pull) continue;
    if (s.kind === 'blob') { const r = Math.max(s.r.x, s.r.y, s.r.z); box.expandByPoint(s.at.clone().addScalar(r)); box.expandByPoint(s.at.clone().addScalar(-r)); }
    else for (const [e, r] of [[s.a, s.ra], [s.b, s.rb]]) { box.expandByPoint(e.clone().addScalar(r)); box.expandByPoint(e.clone().addScalar(-r)); }
  }
  box.expandByScalar(CELL * 3);
  const n = box.getSize(V(0, 0, 0)).divideScalar(CELL).ceil().addScalar(1);
  const [nx, ny, nz] = [n.x, n.y, n.z];
  const id = (x, y, z) => x + nx * (y + ny * z);
  const field = new Float32Array(nx * ny * nz);
  const p = V(0, 0, 0);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) field[id(x, y, z)] = clay(shapes, p.set(x, y, z).multiplyScalar(CELL).add(box.min));
  const points = [], cell = new Int32Array(field.length).fill(-1), faces = [];
  const corners = [...Array(8)].map((_, i) => [i & 1, (i >> 1) & 1, i >> 2]);
  const edges = [];
  for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) edges.push([a, a | bit]);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const v = corners.map(([i, j, k]) => field[id(x + i, y + j, z + k)]);
    if (v.every((d) => d > 0) || v.every((d) => d <= 0)) continue;
    const sum = V(0, 0, 0); let count = 0;
    for (const [a, b] of edges) {
      if ((v[a] > 0) === (v[b] > 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      sum.add(V(...corners[a].map((c, i) => mix(c, corners[b][i], t)))); count++;
    }
    cell[id(x, y, z)] = points.length;
    points.push(sum.divideScalar(count).add(V(x, y, z)).multiplyScalar(CELL).add(box.min));
  }
  const quad = (a, b, c, d, flip) => faces.push(...(flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]));
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const inside = field[id(x, y, z)] <= 0;
    const at = (i, j, k) => cell[id(x + i, y + j, z + k)];
    if (inside !== field[id(x + 1, y, z)] <= 0) quad(at(0, -1, -1), at(0, 0, -1), at(0, 0, 0), at(0, -1, 0), !inside);
    if (inside !== field[id(x, y + 1, z)] <= 0) quad(at(-1, 0, -1), at(-1, 0, 0), at(0, 0, 0), at(0, 0, -1), !inside);
    if (inside !== field[id(x, y, z + 1)] <= 0) quad(at(-1, -1, 0), at(0, -1, 0), at(0, 0, 0), at(-1, 0, 0), !inside);
  }
  return { points, faces };
}

const NEAR = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z].map((v) => v * CELL * 0.45))));

// ---------- Putting an animal together ----------
//   bones: name -> [parent, x, y, z]   paint(point, part) -> color   extras(head) adds eyes, nose…
function build({ name, bones, shapes, paint, extras }) {
  const order = Object.keys(bones), rig = {}, world = {};
  for (const b of order) {
    const [parent, x, y, z] = bones[b];
    world[b] = V(x, y, z);
    rig[b] = new THREE.Bone();
    rig[b].name = b;
    rig[b].position.copy(world[b]).sub(parent ? world[parent] : V(0, 0, 0));
    if (parent) rig[parent].add(rig[b]);
  }
  const { points, faces } = skin(shapes);
  const pos = [], nor = [], col = [], idx = [], wei = [];
  const e = 0.012, p = V(0, 0, 0);
  for (const v of points) {
    pos.push(v.x, v.y, v.z);
    const g = V(...['x', 'y', 'z'].map((ax) => { p.copy(v)[ax] += e; const a = clay(shapes, p); p.copy(v)[ax] -= e; return a - clay(shapes, p); })).normalize();
    nor.push(g.x, g.y, g.z);
    let best = null, near = 9; const pulls = {};
    for (const s of shapes) {
      const d = distance(s, v);
      if (!s.pull && d < near) { near = d; best = s; }
      pulls[s.bone] = Math.max(pulls[s.bone] || 0, Math.exp(-Math.max(d, 0) / (s.part === 'tail' ? 0.055 : 0.028)));
    }
    // Ask for the color at a few spots around the corner and mix them: stripes get smooth edges.
    const c = new THREE.Color(0, 0, 0), one = new THREE.Color();
    for (const [dx, dy, dz] of NEAR) { p.set(v.x + dx, v.y + dy, v.z + dz); one.set(paint(p, best.part)); c.r += one.r / NEAR.length; c.g += one.g / NEAR.length; c.b += one.b / NEAR.length; }
    col.push(c.r, c.g, c.b);
    const top = Object.entries(pulls).sort((a, b) => b[1] - a[1]).slice(0, 4);
    while (top.length < 4) top.push([order[0], 0]);
    const sum = top.reduce((s, t) => s + t[1], 0);
    for (const [b, x] of top) { idx.push(order.indexOf(b)); wei.push(x / sum); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wei, 4));
  geo.setIndex(faces);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: 'fur', vertexColors: true, roughness: 0.85 }));
  mesh.name = 'fur';
  const pet = new THREE.Group();
  pet.name = name;
  pet.add(rig.root, mesh);
  pet.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(order.map((b) => rig[b])));
  extras({ rig, world, hit: (from, dir) => { // where does a line from outside meet the clay?
    const at = V(...from), d = V(...dir).normalize();
    for (let i = 0; i < 200; i++) { const x = clay(shapes, at); if (x < 0.001) break; at.addScaledVector(d, x * 0.7); }
    const g = V(...['x', 'y', 'z'].map((ax) => { const a = at.clone(), b = at.clone(); a[ax] += e; b[ax] -= e; return clay(shapes, a) - clay(shapes, b); })).normalize();
    return { at, normal: g };
  } });
  return { pet, rig, triangles: faces.length / 3 };
}

const mats = {};
const mat = (color) => (mats[color] ||= new THREE.MeshStandardMaterial({ name: `flat${color}`, color, roughness: 0.6 }));
const ball = new THREE.SphereGeometry(1, 20, 14);
function piece(name, color, scale, at = [0, 0, 0], geo = ball) {
  const m = new THREE.Mesh(geo, mat(color));
  m.name = name; m.scale.set(...scale); m.position.set(...at);
  return m;
}
const line = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(...p))), 18, r, 6);

// Eyes are flat buttons stuck on the head. Each has three looks; page code shows one at a time:
//   open (colored ring, pupil, shine)   shut (a little arc)   dizzy (a spiral)
function eyes({ rig, world, hit }, { x, y, r, tall = 1.08, iris, rim, line: ink }) {
  for (const side of [1, -1]) {
    const { at, normal } = hit([side * x * 1.6, y + 0.02, world.head.z + 1.2], [-side * x * 0.6, 0, -1.2]);
    const eye = new THREE.Group();
    eye.name = side > 0 ? 'eyeL' : 'eyeR';
    eye.position.copy(at).sub(world.head);
    eye.quaternion.setFromUnitVectors(V(0, 0, 1), V(normal.x * 0.8, normal.y * 0.35, normal.z).normalize());
    const open = new THREE.Group(); open.name = 'open';
    const pupil = new THREE.Group(); pupil.name = 'pupil';
    pupil.add(piece('black', '#0b0b10', [r * 0.62, r * 0.74, 0.012], [0, 0, 0.022]),
      piece('shine', '#ffffff', [r * 0.24, r * 0.26, 0.008], [r * 0.22, r * 0.34, 0.034]),
      piece('shine2', '#ffffff', [r * 0.11, r * 0.11, 0.008], [-r * 0.24, -r * 0.3, 0.034]));
    open.add(piece('rim', rim, [r * 1.14, r * tall * 1.12, 0.018]), piece('iris', iris, [r, r * tall, 0.024], [0, 0, 0.004]), pupil);
    const shut = piece('shut', ink, [1, 1, 1], [0, 0, 0.02], line([[-r, -r * 0.2, 0], [-r * 0.5, r * 0.28, 0.01], [0, r * 0.42, 0.012], [r * 0.5, r * 0.28, 0.01], [r, -r * 0.2, 0]], r * 0.15));
    const curl = [...Array(26)].map((_, i) => { const a = i * 0.62, d = (r * i) / 25; return [Math.cos(a) * d, Math.sin(a) * d, 0]; });
    const dizzy = piece('dizzy', ink, [1, 1, 1], [0, 0, 0.02], new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curl.map((p) => V(...p))), 60, r * 0.11, 5));
    eye.add(open, shut, dizzy);
    rig.head.add(eye);
  }
}
function face({ rig, world, hit }, { y, nose, ink, w: wide = 0.055, size = 0.034 }) {
  const n = hit([0, y, world.head.z + 1.5], [0, 0, -1]).at.sub(world.head);
  rig.head.add(piece('nose', nose, [size * 1.25, size * 0.85, size * 0.7], [n.x, n.y, n.z + 0.004]));
  const drop = (dx, dy) => { const h = hit([dx, y + dy, world.head.z + 1.5], [0, 0, -1]).at.sub(world.head); return [h.x, h.y, h.z + 0.006]; };
  rig.head.add(piece('smile', ink, [1, 1, 1], [0, 0, 0], line([drop(-wide, -0.052), drop(-wide * 0.55, -0.075), drop(0, -0.042), drop(wide * 0.55, -0.075), drop(wide, -0.052)], 0.0085)));
  const m = hit([0, y - 0.085, world.head.z + 1.5], [0, 0, -1]).at.sub(world.head);
  const mouth = new THREE.Group(); mouth.name = 'mouth'; mouth.position.set(m.x, m.y, m.z);
  mouth.add(piece('gap', '#7d1f35', [0.05, 0.055, 0.02]), piece('tongue', '#ff8fa3', [0.032, 0.026, 0.014], [0, -0.024, 0.012]));
  rig.head.add(mouth);
}

const legs = (bones, shapes, { x, front, back, top, r, paw, k = 0.05, part = 'leg' }) => {
  for (const [end, z, parent] of [['F', front, 'chest'], ['B', back, 'hips']]) for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const up = `leg${end}${s}`, low = `foot${end}${s}`, foot = `paw${end}${s}`, X = sx * x, knee = top * 0.48, ankle = paw * 1.05;
    bones[up] = [parent, X, top, z];
    bones[low] = [up, X, knee, z + (end === 'F' ? 0.01 : -0.02)];
    bones[foot] = [low, X, ankle, z - 0.01];
    shapes.push(tube(up, [X * 0.92, top, z], [X, knee, z], end === 'B' ? r * 1.3 : r * 1.12, r, { k: 0.09, part }),
      tube(low, [X, knee, z], [X, ankle, z + 0.005], r, r * 0.95, { k, part }),
      tube(foot, [X, ankle, z + 0.005], [X, paw * 0.9, z + 0.01], r * 0.95, r * 0.94, { k, part }),
      blob(foot, [X, paw * 0.78, z + 0.045], [paw * 1.02, paw * 0.8, paw * 1.25], { k: 0.04, part: 'paw' }));
  }
};
// The tail: points it passes through, and its thickness at each point. Every piece gets a second joint
// halfway (tail1b…), so it bends in a smooth curve; pose.js shares each bend between the two.
const tail = (bones, shapes, pts, radii, o = {}) => pts.slice(0, -1).forEach((p, i) => {
  const name = `tail${i + 1}`, half = p.map((v, a) => mix(v, pts[i + 1][a], 0.5)), r = mix(radii[i], radii[i + 1], 0.5);
  bones[name] = [i ? `tail${i}b` : 'hips', ...p];
  bones[`${name}b`] = [name, ...half];
  shapes.push(tube(name, p, half, radii[i], r, { k: 0.05, part: 'tail', ...o }), tube(`${name}b`, half, pts[i + 1], r, radii[i + 1], { k: 0.05, part: 'tail', ...o }));
});

// ---------- 🐈‍⬛ The cat ----------
// Black fur, amber eyes, turquoise tail tip and forehead streak, a collar with a small cat charm.
function cat() {
  const BLACK = '#1b1a24', TEAL = '#22dfe0';
  const bones = { root: [null, 0, 0, 0], hips: ['root', 0, 0.5, -0.27], spine: ['hips', 0, 0.52, -0.1], chest: ['spine', 0, 0.52, 0.06], neck: ['chest', 0, 0.64, 0.16], head: ['neck', 0, 0.76, 0.24],
    earL: ['head', 0.2, 1.24, 0.28], earR: ['head', -0.2, 1.24, 0.28], earTipL: ['earL', 0.255, 1.35, 0.27], earTipR: ['earR', -0.255, 1.35, 0.27] };
  const shapes = [
    blob('hips', [0, 0.47, -0.26], [0.235, 0.235, 0.27]),
    blob('chest', [0, 0.49, 0.08], [0.225, 0.235, 0.25], { k: 0.12 }),
    blob('chest', [0, 0.6, 0.18], [0.17, 0.17, 0.17], { k: 0.1 }),
    pull('spine', [0, 0.48, -0.09], [0.23, 0.235, 0.1]), pull('neck', [0, 0.69, 0.2], [0.18, 0.05, 0.18]),
    blob('head', [0, 0.98, 0.31], [0.415, 0.36, 0.355], { k: 0.035, part: 'head' }),
    blob('head', [0.19, 0.87, 0.36], [0.215, 0.18, 0.21], { k: 0.12, part: 'head' }),
    blob('head', [-0.19, 0.87, 0.36], [0.215, 0.18, 0.21], { k: 0.12, part: 'head' }),
    blob('head', [0, 0.855, 0.6], [0.1, 0.07, 0.07], { k: 0.09, part: 'head' })
  ];
  for (const [s, b] of [[1, 'earL'], [-1, 'earR']]) {
    // a flat cone: wide foot on the head, point up and a little outward
    shapes.push(blob(b, [s * 0.225, 1.25, 0.28], [0.145, 0.15, 0.07], { tilt: [0, 0, -s * 0.2], k: 0.06, part: 'ear' }),
      tube(b, [s * 0.235, 1.28, 0.275], [s * 0.262, 1.38, 0.267], 0.088, 0.0565, { k: 0.075, part: 'ear' }),
      tube(b.replace('ear', 'earTip'), [s * 0.262, 1.38, 0.267], [s * 0.3, 1.52, 0.255], 0.0565, 0.012, { k: 0.075, part: 'ear' }),
      tube('head', [s * 0.36, 0.9, 0.3], [s * 0.475, 0.83, 0.25], 0.06, 0.006, { k: 0.05, part: 'head' })); // cheek fluff
  }
  legs(bones, shapes, { x: 0.128, front: 0.17, back: -0.33, top: 0.36, r: 0.085, paw: 0.102 });
  tail(bones, shapes, [[0, 0.58, -0.46], [0, 0.72, -0.62], [0, 0.92, -0.69], [0, 1.12, -0.68], [0, 1.3, -0.63], [0, 1.47, -0.56]], [0.07, 0.066, 0.064, 0.062, 0.062, 0.05]);
  return build({ name: 'cat', bones, shapes,
    paint(p, part) {
      if (part === 'tail') return p.y > 1.27 + 0.03 * Math.sin(Math.atan2(p.x, p.z + 0.64) * 4) ? TEAL : BLACK;
      if (part === 'ear' && p.z > 0.285) { // soft pink inside
        const h = (p.y - 1.2) / 0.27, mid = Math.sign(p.x) * (0.225 + 0.065 * h);
        if (h > 0 && h < 1 && Math.abs(p.x - mid) < 0.078 * (1 - h)) return '#f3bfd0';
      }
      if (part === 'head' && p.y > 1.04 && p.z > 0.3) { // the streak, like a lock of hair
        const h = (p.y - 1.05) / 0.3, mid = 0.03 + 0.05 * Math.sin(h * 2.2);
        if (Math.abs(p.x - mid) < 0.034 * Math.sin(Math.min(1, h) * Math.PI) ** 0.7) return TEAL;
      }
      return BLACK;
    },
    extras(kit) {
      eyes(kit, { x: 0.178, y: 0.955, r: 0.096, iris: '#ffb52e', rim: '#4a2a08', line: '#ffb52e' });
      face(kit, { y: 0.862, nose: '#f08aa4', ink: '#6d6b80' });
      const { rig, world } = kit;
      const ring = piece('collar', TEAL, [1, 1, 1], [0, 0.665 - world.chest.y, 0.205 - world.chest.z], new THREE.TorusGeometry(0.205, 0.026, 8, 40));
      ring.rotation.x = Math.PI / 2 + 0.38;
      const charm = new THREE.Group(); charm.name = 'charm'; charm.position.set(0, 0.555 - world.chest.y, 0.425 - world.chest.z);
      const cone = new THREE.ConeGeometry(0.02, 0.04, 8);
      charm.add(piece('coin', '#ffd257', [0.046, 0.042, 0.026]), piece('coinEarL', '#ffd257', [1, 1, 0.6], [0.026, 0.04, 0], cone), piece('coinEarR', '#ffd257', [1, 1, 0.6], [-0.026, 0.04, 0], cone));
      rig.chest.add(ring, charm);
    } });
}

// ---------- 🦨 The skunk ----------
// Low and long, small round ears, a pointed snout, a white stripe that splits over its back, and a huge plume.
function skunk() {
  const BLACK = '#201f27', WHITE = '#f7f4ee';
  const bones = { root: [null, 0, 0, 0], hips: ['root', 0, 0.45, -0.3], spine: ['hips', 0, 0.45, -0.1], chest: ['spine', 0, 0.44, 0.08], neck: ['chest', 0, 0.53, 0.22], head: ['neck', 0, 0.62, 0.32],
    earL: ['head', 0.21, 0.98, 0.32], earR: ['head', -0.21, 0.98, 0.32], earTipL: ['earL', 0.235, 1.03, 0.31], earTipR: ['earR', -0.235, 1.03, 0.31] };
  const shapes = [
    blob('hips', [0, 0.45, -0.28], [0.29, 0.27, 0.31]),
    blob('chest', [0, 0.42, 0.1], [0.235, 0.225, 0.29], { k: 0.14 }),
    blob('chest', [0, 0.52, 0.24], [0.17, 0.16, 0.17], { k: 0.1 }),
    pull('spine', [0, 0.44, -0.09], [0.27, 0.25, 0.1]), pull('neck', [0, 0.58, 0.28], [0.17, 0.05, 0.17]),
    blob('head', [0, 0.78, 0.38], [0.33, 0.29, 0.3], { k: 0.04, part: 'head' }),
    blob('head', [0.14, 0.7, 0.42], [0.18, 0.155, 0.2], { k: 0.1, part: 'head' }),
    blob('head', [-0.14, 0.7, 0.42], [0.18, 0.155, 0.2], { k: 0.1, part: 'head' }),
    tube('head', [0, 0.72, 0.6], [0, 0.695, 0.79], 0.14, 0.062, { k: 0.13, part: 'head' })
  ];
  for (const [s, b] of [[1, 'earL'], [-1, 'earR']]) shapes.push(
    blob(b, [s * 0.235, 1.0, 0.31], [0.098, 0.098, 0.05], { k: 0.04, part: 'ear' }),
    tube('head', [s * 0.27, 0.72, 0.36], [s * 0.38, 0.65, 0.3], 0.07, 0.008, { k: 0.05, part: 'head' }));
  legs(bones, shapes, { x: 0.142, front: 0.2, back: -0.36, top: 0.31, r: 0.08, paw: 0.092 });
  const pts = [[0, 0.52, -0.52], [0, 0.68, -0.74], [0, 0.95, -0.84], [0, 1.24, -0.84], [0, 1.5, -0.74], [0, 1.68, -0.56]];
  const radii = [0.13, 0.2, 0.26, 0.285, 0.24, 0.1];
  tail(bones, shapes, pts, radii, { k: 0.12 });
  // Tufts: little points of fur all around the plume, leaning toward the tip.
  const roll = dice(4242), path3 = new THREE.CatmullRomCurve3(pts.map((p) => V(...p)));
  for (let ring = 0; ring < 12; ring++) for (let i = 0; i < 9; i++) {
    const t = 0.1 + (ring / 12) * 0.88 + roll() * 0.04, a = ((i + (ring % 2) / 2 + roll() * 0.4) / 9) * Math.PI * 2;
    const seg = Math.min(4, Math.floor(t * 5)), half = t * 5 - seg > 0.5 ? 'b' : '', r = mix(radii[seg], radii[seg + 1], t * 5 - seg);
    const at = path3.getPoint(Math.min(1, t)), along = path3.getTangent(Math.min(1, t));
    const out = V(Math.cos(a), 0, 0).addScaledVector(V(1, 0, 0).cross(along).normalize(), Math.sin(a));
    const from = at.clone().addScaledVector(out, r * 0.78), to = at.clone().addScaledVector(out, r * (1.12 + roll() * 0.1)).addScaledVector(along, 0.13 + roll() * 0.05);
    shapes.push(tube(`tail${seg + 1}${half}`, from.toArray(), to.toArray(), 0.062, 0.006, { k: 0.045, part: 'tail' }));
  }
  const spine = [...Array(80)].map((_, i) => ({ at: path3.getPoint(i / 79), back: path3.getTangent(i / 79).cross(V(1, 0, 0)).normalize() }));
  return build({ name: 'skunk', bones, shapes,
    paint(p, part) {
      if (part === 'paw' || part === 'leg') return BLACK;
      const ax = Math.abs(p.x);
      if (part === 'tail') { // black in front, white down its back and at the very tip
        let near = 9, i = 0;
        spine.forEach((s, n) => { const d = s.at.distanceToSquared(p); if (d < near) { near = d; i = n; } });
        const { at, back } = spine[i], t = i / (spine.length - 1);
        const behind = q.copy(p).sub(at).dot(back) + 0.022 * Math.sin(t * 40 + ax * 25) + 0.014 * Math.sin(t * 91);
        return behind > 0.03 - 0.3 * step(0.86, 1, t) ? WHITE : BLACK;
      }
      if (part === 'ear') return p.z > 0.335 && Math.hypot(ax - 0.235, p.y - 1.0) < 0.056 ? '#e9a7b4' : BLACK;
      if (part === 'head') { // thin on the snout, wide at the back of the head
        const back = step(0.72, 0.2, p.z), up = step(0.74, 0.8, p.y);
        return up > 0.5 && ax < 0.022 + 0.1 * back + 0.006 * Math.sin(p.z * 60) ? WHITE : BLACK;
      }
      const z = p.z; // back: one stripe at the neck, two after the shoulders
      const top = p.y > 0.5, mid = 0.17 * step(0.24, -0.12, z), half = 0.085 - 0.012 * step(0.2, -0.2, z);
      return top && Math.abs(ax - mid) < half + 0.008 * Math.sin(z * 55) ? WHITE : BLACK;
    },
    extras(kit) {
      eyes(kit, { x: 0.158, y: 0.79, r: 0.076, iris: '#7a4a2a', rim: '#f7f4ee', line: '#f7f4ee' });
      face(kit, { y: 0.7, nose: '#f39ab0', ink: '#8b8794', size: 0.044, w: 0.045 });
    } });
}

// ---------- Moves, then the file ----------
// The app works the pose out live. The file also gets each move as a clip, so it plays in Blender.
function clips(rig, who) {
  const rest = restOf(rig);
  return Object.entries(CLIPS).map(([move, { seconds, loop }]) => {
    const n = Math.round(seconds * 24), times = [], tracks = {};
    for (let i = 0; i <= n; i++) {
      times.push(i / 24);
      applyPose(rig, rest, poseAt(move, loop ? (i / n) * seconds : i / 24, who));
      for (const [b, o] of Object.entries(rig)) {
        ((tracks[b] ||= { q: [], p: [], s: [] }).q).push(...o.quaternion.toArray());
        tracks[b].p.push(...o.position.toArray()); tracks[b].s.push(...o.scale.toArray());
      }
    }
    const moves = (a, size) => a.some((v, i) => Math.abs(v - a[i % size]) > 1e-4 || i < size);
    const list = [];
    for (const [b, t] of Object.entries(tracks)) {
      if (moves(t.q, 4)) list.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, t.q));
      if (b === 'root' || b === 'hips') list.push(new THREE.VectorKeyframeTrack(`${b}.position`, times, t.p));
      if (b === 'root') list.push(new THREE.VectorKeyframeTrack(`${b}.scale`, times, t.s));
    }
    applyPose(rig, rest, {});
    return new THREE.AnimationClip(move, seconds, list);
  });
}

// GLTFExporter was made for web pages; Node.js only lacks this one piece.
globalThis.FileReader ||= class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend(); }); } };

for (const make of [cat, skunk]) {
  const { pet, rig, triangles } = make();
  const glb = await new GLTFExporter().parseAsync(pet, { binary: true, animations: clips(rig, pet.name), onlyVisible: false });
  fs.writeFileSync(path.join(OUT, `${pet.name}.glb`), Buffer.from(glb));
  console.log(`${pet.name}.glb: ${triangles} triangles, ${(glb.byteLength / 1024).toFixed(0)} KB`);
}

// ---------- 🐾 The paw pointer ----------
// A .cur file is a small list of pictures (one per size) and the spot that does the clicking: the top left toe.
const PAW = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g stroke="#fff" stroke-width="7" stroke-linejoin="round" fill="#1b1a24">
  <g><path d="M20 26 C30 16 46 20 50 32 C54 42 62 50 62 62 L38 62 C34 54 16 50 15 38 C15 33 17 29 20 26 Z"/><ellipse cx="9.5" cy="12" rx="6" ry="8.5" transform="rotate(-38 9.5 12)"/><ellipse cx="25" cy="10" rx="6" ry="8" transform="rotate(-8 25 10)"/><ellipse cx="40" cy="14" rx="6" ry="7.5" transform="rotate(24 40 14)"/><ellipse cx="9" cy="29" rx="5.5" ry="7" transform="rotate(-62 9 29)"/></g></g>
  <g fill="#1b1a24"><path d="M20 26 C30 16 46 20 50 32 C54 42 62 50 62 62 L38 62 C34 54 16 50 15 38 C15 33 17 29 20 26 Z"/><ellipse cx="9.5" cy="12" rx="6" ry="8.5" transform="rotate(-38 9.5 12)"/><ellipse cx="25" cy="10" rx="6" ry="8" transform="rotate(-8 25 10)"/><ellipse cx="40" cy="14" rx="6" ry="7.5" transform="rotate(24 40 14)"/><ellipse cx="9" cy="29" rx="5.5" ry="7" transform="rotate(-62 9 29)"/></g>
  <g fill="#f3a9bf"><path d="M25 32 C31 26 41 29 42 37 C42 43 35 42 32 43 C27 45 21 40 25 32 Z"/><ellipse cx="9.5" cy="11" rx="3" ry="4.6" transform="rotate(-38 9.5 11)"/><ellipse cx="25" cy="9.500" rx="3" ry="4.4" transform="rotate(-8 25 9.5)"/><ellipse cx="40" cy="13.500" rx="3" ry="4.2" transform="rotate(24 40 13.5)"/></g></svg>`;
async function pawPointer() {
  const sizes = [32, 48, 64, 96, 128], pictures = [];
  for (const n of sizes) {
    const rgba = await sharp(Buffer.from(PAW), { density: 72 * (n / 64) * 2 }).resize(n, n).ensureAlpha().raw().toBuffer();
    const head = Buffer.alloc(40), body = Buffer.alloc(n * n * 4), mask = Buffer.alloc(Math.ceil(n / 32) * 4 * n);
    head.writeUInt32LE(40, 0); head.writeInt32LE(n, 4); head.writeInt32LE(n * 2, 8); head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { // bottom row first, blue before red
      const a = (y * n + x) * 4, b = ((n - 1 - y) * n + x) * 4;
      body[b] = rgba[a + 2]; body[b + 1] = rgba[a + 1]; body[b + 2] = rgba[a]; body[b + 3] = rgba[a + 3];
      if (!rgba[a + 3]) mask[(n - 1 - y) * Math.ceil(n / 32) * 4 + (x >> 3)] |= 128 >> (x & 7);
    }
    pictures.push(Buffer.concat([head, body, mask]));
  }
  const top = Buffer.alloc(6 + 16 * sizes.length);
  top.writeUInt16LE(2, 2); top.writeUInt16LE(sizes.length, 4);
  let at = top.length;
  sizes.forEach((n, i) => {
    const o = 6 + 16 * i, spot = Math.round(n * 0.05);
    top[o] = n; top[o + 1] = n; top.writeUInt16LE(spot, o + 4); top.writeUInt16LE(spot, o + 6);
    top.writeUInt32LE(pictures[i].length, o + 8); top.writeUInt32LE(at, o + 12); at += pictures[i].length;
  });
  fs.writeFileSync(path.join(OUT, 'paw.cur'), Buffer.concat([top, ...pictures]));
  if (process.argv[2]) await sharp(Buffer.from(PAW), { density: 300 }).resize(256).png().toFile(process.argv[2]);
}
await pawPointer();
