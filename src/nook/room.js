// room.js: the 3D room itself. src/nook.js opens this page and answers what it asks.
//
//   ask('open', { word: 'music' })  ─► the app opens YouTube Music (or says why not)
//   ask('design', S)                ─► saves your design on this PC
//   window.nook.mood({ ... })       ◄─ the app tells your character to think, talk, dance or sleep
//
// Top to bottom: files, scene, objects, the room, the window edge, placing and collision,
// the character, the panel, views, mouse and keys, camera, controls, draw loop.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { load as loadCharacter, paint as paintFrame, SIZE } from './character.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  EDGE_NAMES,
  EDGE_COLORS,
  BASES,
  CEIL,
  COLORS,
  DECOS,
  FEATURES,
  FRAMES_C,
  LAYOUTS,
  LOOKS,
  NAMES,
  NEKO,
  PRESETS,
  SHAPES,
  SWATCHES,
  TRIMS_C,
  WALL,
  isWall,
  withRain,
} from './data.js';

const $ = (id) => document.getElementById(id);

// If the room can't start (no 3D graphics, say), show why instead of an empty window.
addEventListener('error', (e) => {
  const load = document.getElementById('load');
  if (load) load.textContent = `The nook could not start. ${e.message || ''}`;
});

// ---------- Talking to the app (src/nook.js) ----------
const ask = async (what, body) => {
  const res = await fetch(what, { method: 'POST', body: body instanceof ArrayBuffer ? body : JSON.stringify(body ?? {}) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'the app did not answer');
  return out;
};
const app = await (await fetch('data')).json();

// ---------- State, undo, saving in this browser ----------
const EXTRA = {
  paper: '',
  paperOn: 'back',
  paperFit: 'cover',
  see: false,
  skin: '',
  edge: null,
  edgeOwn: false,
  touch: 'stop',
  snap: true,
  who: 'app', // who lives here: your character in the app, or 'neko'
  motion: 'windows', // what moves: 'all', 'character', 'none', or 'windows' (all, unless Windows' animation effects are off)
};
let S = { ...EXTRA, ...PRESETS.alley, size: 45, px: true, preset: 'alley', rooms: {} };
const knownItem = (i) => i && (i.k === 'import' || i.k in NAMES || (i.e && i.k in EDGE_NAMES)) && i.f in FEATURES;
{
  const o = app.design;
  if (o && LOOKS[o.inside] && SHAPES[o.shape] && DECOS[o.deco] && BASES[o.base] && o.rooms) S = { ...S, ...o };
  for (const k in S.rooms) S.rooms[k] = S.rooms[k].filter(knownItem);
  S.edge = S.edge?.filter(knownItem) || null;
}
// ---------- What may move (Decorate → Animations) ----------
const calm = matchMedia('(prefers-reduced-motion: reduce)'); // Windows' "Animation effects: off"
let still = false, // nothing moves
  lively = true; // the room moves too: stars, lights, leaves…
function readMotion() {
  const m = S.motion === 'windows' ? (calm.matches ? 'none' : 'all') : S.motion;
  still = m === 'none';
  lively = m === 'all';
}
if (!['windows', 'all', 'character', 'none'].includes(S.motion)) S.motion = 'windows';
readMotion();
let who = await (await fetch('who')).json(); // the app's character: { kind, name, ... }
// The ready-made signs name whoever lives here: "Skunk Alley", "Cat Bookstore".
const whoName = () =>
  S.who === 'neko'
    ? 'Neko'
    : who.kind === 'drawn' && !who.design
      ? who.drawn === 'skunk'
        ? 'Skunk'
        : 'Cat'
      : /^\S{2,9}$/.test(who.name || '')
        ? who.name
        : 'My';
const signText = () => S.sign.replace('{who}', whoName());
// v0.76.0 wrote "Neko" on everyone's sign. A pack may really be Neko, so leave those alone.
if (who.kind !== 'pack' && /^Neko (Alley|Bookstore)$/.test(S.sign)) S.sign = S.sign.replace('Neko', '{who}');
const roomKey = () => S.inside;
const defaults = () => (S.inside === 'alley' ? withRain(LAYOUTS.alley()) : LAYOUTS[S.inside]());
const items = () => (S.rooms[roomKey()] ||= defaults());
let undo = [];
// Saved a moment after your last change, and at once when you press Done or Hide.
let saveTimer = 0,
  unsaved = false;
function save() {
  unsaved = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
async function saveNow() {
  clearTimeout(saveTimer);
  if (!unsaved) return;
  unsaved = false;
  try {
    await ask('design', S);
  } catch (err) {
    unsaved = true;
    $('note').textContent = 'Your design could not be saved: ' + err.message;
  }
}
function mark(before = JSON.stringify(S)) {
  undo.push(before);
  if (undo.length > 40) undo.shift();
  $('undo').disabled = false;
}

// ---------- Your files: pictures, GIFs, videos and 3D models ----------
const SAMPLES = {
  'sample-rain': ['Rain (GIF)', 'samples/rain.gif'],
  'sample-fireflies': ['Fireflies (animated WebP)', 'samples/fireflies.webp'],
  'sample-wisteria': ['Wisteria (PNG)', 'samples/wisteria.png'],
};
const assets = new Map(); // id -> { name, kind: 'img' | 'glb', tex, aspect, group, step }
const library = new Map(app.files.map((f) => [f.id, f])); // files saved on this PC: id -> { name, type }
const small = (w, h) => {
  const k = Math.min(1, 1024 / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
};
async function readPicture(blob, a) {
  a.url = URL.createObjectURL(blob);
  if (blob.type.startsWith('video/')) {
    const v = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, src: a.url });
    await new Promise((ok, no) => {
      v.onloadeddata = ok;
      v.onerror = () => no(new Error('this video type is not supported here'));
    });
    await v.play().catch(() => {});
    a.aspect = v.videoWidth / v.videoHeight;
    a.tex = new THREE.VideoTexture(v);
    a.tex.colorSpace = THREE.SRGBColorSpace;
    a.moves = true;
    a.step = () => {
      dirty = true;
    };
    return;
  }
  const c = document.createElement('canvas'),
    x = c.getContext('2d');
  let dec = null,
    frames = 1;
  if ('ImageDecoder' in window && (await ImageDecoder.isTypeSupported(blob.type))) {
    dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
    await dec.tracks.ready;
    await dec.completed;
    frames = dec.tracks.selectedTrack?.frameCount || 1;
  }
  if (frames > 1) {
    let n = 0,
      due = 0,
      busy = false;
    const next = async (now) => {
      busy = true;
      const { image } = await dec.decode({ frameIndex: n });
      if (!a.tex) [c.width, c.height] = small(image.displayWidth, image.displayHeight);
      x.clearRect(0, 0, c.width, c.height);
      x.drawImage(image, 0, 0, c.width, c.height);
      due = now + Math.max(20, (image.duration || 100000) / 1000);
      image.close();
      n = (n + 1) % frames;
      if (a.tex) a.tex.needsUpdate = true;
      dirty = true;
      busy = false;
    };
    await next(performance.now());
    a.moves = true;
    a.step = (now) => {
      if (!busy && now >= due)
        next(now).catch(() => {
          a.step = null;
        });
    };
  } else {
    dec?.close();
    const im = new Image();
    im.src = a.url;
    await im.decode();
    [c.width, c.height] = small(im.naturalWidth || 512, im.naturalHeight || 512);
    x.drawImage(im, 0, 0, c.width, c.height);
  }
  a.aspect = c.width / c.height;
  a.tex = new THREE.CanvasTexture(c);
  a.tex.colorSpace = THREE.SRGBColorSpace;
  a.tex.wrapS = a.tex.wrapT = THREE.RepeatWrapping;
  if (Math.max(c.width, c.height) <= 256) a.tex.magFilter = THREE.NearestFilter;
}
async function addAsset(blob, name, id) {
  const a = { name, kind: 'img' };
  if (/\.(glb|gltf)$/i.test(name)) {
    a.kind = 'glb';
    const m = (await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')).scene,
      b = new THREE.Box3().setFromObject(m),
      z = b.getSize(new THREE.Vector3()),
      c = b.getCenter(new THREE.Vector3()),
      k = 1.2 / Math.max(z.x, z.y, z.z);
    if (!isFinite(k)) throw new Error('this file has no visible shapes');
    m.position.set(-c.x, -b.min.y, -c.z);
    m.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
    });
    a.group = new THREE.Group();
    a.group.add(m);
    a.group.scale.setScalar(k);
  } else await readPicture(blob, a);
  assets.set(id, a);
  return id;
}
async function want(id) {
  // load a sample or one of your files
  const f = SAMPLES[id]
    ? { name: SAMPLES[id][0], at: SAMPLES[id][1] }
    : library.has(id) && { name: library.get(id).name, at: 'file/' + id };
  if (!f || assets.has(id)) return;
  await addAsset(await (await fetch(f.at)).blob(), f.name, id);
}
const usedFiles = () =>
  new Set([S.paper, S.skin, ...[...Object.values(S.rooms).flat(), ...(S.edge || [])].flatMap((i) => [i.id, i.img])].filter(Boolean));
async function wantAll() {
  await Promise.all([...usedFiles()].map((id) => want(id).catch(() => {})));
}
const picMats = new Map();
function picMat(id) {
  const a = assets.get(id);
  if (!a?.tex) return null;
  if (!picMats.has(id))
    picMats.set(id, new THREE.MeshBasicMaterial({ map: a.tex, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide }));
  return picMats.get(id);
}
// A flat picture that fills w x h without stretching (cover), or repeats (tile)
function picPlane(id, w, h, fit = 'cover') {
  const a = assets.get(id),
    g = new THREE.PlaneGeometry(w, h),
    uv = g.attributes.uv,
    k = a.aspect / (w / h);
  let sx = 1,
    sy = 1;
  if (fit === 'cover') {
    if (k > 1) sx = 1 / k;
    else sy = k;
  }
  if (fit === 'tile') {
    sx = w / 1.3;
    sy = (h / 1.3) * a.aspect;
  }
  for (let n = 0; n < 4; n++)
    uv.setXY(
      n,
      fit === 'tile' ? uv.getX(n) * sx : 0.5 + (uv.getX(n) - 0.5) * sx,
      fit === 'tile' ? uv.getY(n) * sy : 0.5 + (uv.getY(n) - 0.5) * sy,
    );
  const m = new THREE.Mesh(g, picMat(id));
  m.userData.own = true;
  return m;
}

// ---------- Scene ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
stage.prepend(renderer.domElement);
const canvas = renderer.domElement;
canvas.setAttribute('aria-label', '3D room. Walk with W A S D and press E at an object to open it.');
canvas.tabIndex = 0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = !still;
controls.screenSpacePanning = true;
controls.listenToKeyEvents = () => {};
const hemi = new THREE.HemisphereLight('#fff', '#8a8078', 1.4);
const sun = new THREE.DirectionalLight('#fff', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.002;
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 5, bottom: -5, near: 0.5, far: 24 });
const lamps = [new THREE.PointLight('#fff', 12, 7, 1.6), new THREE.PointLight('#fff', 12, 7, 1.6)];
scene.add(hemi, sun, sun.target, ...lamps);
const shell = new THREE.Group(),
  loft = new THREE.Group(),
  stuff = new THREE.Group(),
  front = new THREE.Group(),
  rim = new THREE.Group();
scene.add(shell, loft, stuff, front, rim);

const mats = new Map();
const mat = (c, glow) => {
  const k = c + (glow || '');
  if (!mats.has(k)) mats.set(k, new THREE.MeshLambertMaterial({ color: c, emissive: glow ? c : '#000', emissiveIntensity: glow || 0 }));
  return mats.get(k);
};
const boxGeo = new THREE.BoxGeometry(1, 1, 1),
  cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  sphGeo = new THREE.IcosahedronGeometry(0.5, 1),
  coneGeo = new THREE.ConeGeometry(0.5, 1, 4);
function put(g, geo, c, w, h, d, x, y, z, o = {}) {
  // y is the bottom of the piece
  const m = new THREE.Mesh(geo, c.isMaterial ? c : mat(c, o.glow));
  m.scale.set(w, h, d);
  m.position.set(x, y + h / 2, z);
  if (o.rx) m.rotation.x = o.rx;
  if (o.ry) m.rotation.y = o.ry;
  if (o.rz) m.rotation.z = o.rz;
  m.castShadow = !o.flat;
  m.receiveShadow = true;
  g.add(m);
  return m;
}
// Room movement: BUILD adds little functions here; tick() calls them with the seconds so far.
const animate = (g, fn) => (g.userData.moves ||= []).push(fn);
// Grow and shrink a piece while its bottom stays where it is.
function breathe(g, m, size, speed, late = 0) {
  const h = m.scale.y,
    foot = m.position.y - h / 2;
  animate(g, (t) => {
    m.scale.y = h * (1 + size * Math.sin(t * speed + late));
    m.position.y = foot + m.scale.y / 2;
  });
}
// A light that glows a bit more and less.
function glimmer(g, m, c, speed, late = 0) {
  animate(g, (t) => {
    m.material = mat(c, [0.45, 0.6, 0.75, 0.9][Math.round(1.5 + 1.5 * Math.sin(t * speed + late))]);
  });
}
const B = (g, ...a) => put(g, boxGeo, ...a),
  C = (g, ...a) => put(g, cylGeo, ...a);

// Pixel-art textures made on small canvases
function pixels(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function bits(hex) {
  hex = hex.padStart(16, '0');
  const on = [];
  for (let y = 0; y < 8; y++) {
    const b = parseInt(hex.substr(y * 2, 2), 16);
    for (let x = 0; x < 8; x++) if ((b >> (7 - x)) & 1) on.push([x, y]);
  }
  return on;
}
const screens = new Map(),
  isScreen = new Set();
let inside = null; // inside: the picture an object being built should show
function screen(f, fg = '#2ee6df', bg = '#10262b') {
  const k = f + fg + bg;
  if (!screens.has(k))
    screens.set(
      k,
      new THREE.MeshBasicMaterial({
        map: pixels(12, 12, (c) => {
          c.fillStyle = bg;
          c.fillRect(0, 0, 12, 12);
          c.fillStyle = fg;
          for (const [x, y] of bits(FEATURES[f].icon)) c.fillRect(x + 2, y + 2, 1, 1);
        }),
      }),
    );
  isScreen.add(screens.get(k));
  return screens.get(k);
}
const face = (g, m, w, h, x, y, z, rx = 0) => {
  if (isScreen.has(m) && !g.userData.screen) {
    g.userData.screen = true;
    if (inside && picMat(inside)) {
      const q = picPlane(inside, w, h);
      q.position.set(x, y, z + 0.004);
      q.rotation.x = rx;
      g.add(q);
      m = mat('#15171d');
    }
  }
  const p = new THREE.Mesh(planeGeo, m);
  p.scale.set(w, h, 1);
  p.position.set(x, y, z);
  p.rotation.x = rx;
  g.add(p);
  return p;
};
const planeGeo = new THREE.PlaneGeometry(1, 1);

// ---------- Objects (all face +z). c = the color you can change ----------
const BUILD = {
  desk(g, c, f) {
    B(g, c, 1.5, 0.08, 0.7, 0, 0.72, 0);
    B(g, c, 0.4, 0.72, 0.62, -0.5, 0, 0);
    B(g, '#3a3f4c', 0.07, 0.72, 0.6, 0.68, 0, 0);
    B(g, '#2b2f3a', 0.78, 0.5, 0.08, 0.1, 0.92, -0.18);
    B(g, '#2b2f3a', 0.12, 0.14, 0.1, 0.1, 0.8, -0.18);
    face(g, screen(f), 0.7, 0.42, 0.1, 1.17, -0.135);
    B(g, '#e8e2d4', 0.5, 0.03, 0.18, 0.1, 0.8, 0.14);
    C(g, '#ffb52e', 0.11, 0.14, 0.11, -0.5, 0.8, 0.1);
    B(g, '#d9ae7c', 0.3, 0.04, 0.05, -0.5, 0.5, 0.31);
  },
  shelf(g, c) {
    B(g, c, 1.3, 1.9, 0.06, 0, 0, -0.17);
    for (const x of [-0.62, 0.62]) B(g, c, 0.07, 1.95, 0.4, x, 0, 0);
    const p = ['#e2503f', '#ffb52e', '#2ea8a3', '#f4efe2', '#4f7fd1', '#6bbf59', '#7a4b8a'];
    for (let r = 0; r < 4; r++) {
      B(g, c, 1.24, 0.06, 0.38, 0, r * 0.47, 0);
      let x = -0.54,
        i = r * 3;
      while (x < 0.5) {
        const w = 0.07 + ((i * 7) % 4) * 0.016,
          h = 0.26 + ((i * 5) % 4) * 0.035;
        if ((i * 11) % 9) B(g, p[i % 7], w, h, 0.24, x, r * 0.47 + 0.06, 0.02);
        x += w + 0.012;
        i++;
      }
    }
    B(g, c, 1.31, 0.07, 0.42, 0, 1.9, 0);
  },
  core(g, c, f) {
    B(g, '#3a3f4c', 0.8, 0.3, 0.7, 0, 0, 0);
    glimmer(g, C(g, c, 0.46, 0.95, 0.46, 0, 0.3, 0, { glow: 0.75 }), c, 1.6);
    for (const y of [0.42, 0.74, 1.06]) C(g, '#3a3f4c', 0.54, 0.06, 0.54, 0, y, 0);
    B(g, '#3a3f4c', 0.7, 0.24, 0.6, 0, 1.25, 0);
    face(g, screen(f, '#ffb52e'), 0.2, 0.2, 0, 1.37, 0.305);
    g.userData.spin = null;
  },
  chair(g, c) {
    const velvet = (w, h, d, x, y, z) => put(g, sphGeo, c, w, h, d, x, y, z);
    const fur = '#211c2b';
    for (const s of [-1, 1]) {
      for (const z of [-0.29, 0.29]) C(g, '#623626', 0.085, 0.26, 0.085, s * 0.32, 0, z);
      velvet(0.19, 0.31, 0.83, s * 0.405, 0.28, 0);
    }
    B(g, c, 0.86, 0.16, 0.76, 0, 0.2, 0);
    velvet(0.95, 0.22, 0.89, 0, 0.27, 0);
    velvet(1, 1, 0.29, 0, 0.23, -0.32).rotation.x = -0.13;
    for (const x of [-0.17, 0, 0.17]) put(g, sphGeo, '#d9a557', 0.04, 0.04, 0.04, x, 0.9, -0.16);
    breathe(g, put(g, sphGeo, fur, 0.54, 0.29, 0.41, 0.04, 0.46, 0.05), 0.07, 1.7); // asleep
    put(g, sphGeo, fur, 0.29, 0.26, 0.25, -0.13, 0.52, 0.2);
    for (const s of [-1, 1]) {
      put(g, coneGeo, fur, 0.12, 0.13, 0.1, -0.13 + s * 0.09, 0.71, 0.2, { rz: -s * 0.29 });
      B(g, '#deb673', 0.045, 0.009, 0.015, -0.13 + s * 0.063, 0.64, 0.31);
    }
    const tail = put(g, sphGeo, fur, 0.32, 0.09, 0.11, 0.12, 0.49, 0.23);
    animate(g, (t) => (tail.rotation.z = Math.max(0, Math.sin(t * 0.7)) ** 8 * 0.35)); // a flick now and then
  },
  bed(g, c) {
    C(g, c, 1.15, 0.24, 1.15, 0, 0, 0);
    C(g, '#fbe9cf', 0.86, 0.06, 0.86, 0, 0.21, 0);
    C(g, c, 0.3, 0.34, 0.22, 0.42, 0.05, -0.42);
    C(g, c, 0.3, 0.34, 0.22, -0.42, 0.05, -0.42);
    B(g, '#2ea8a3', 0.36, 0.11, 0.26, 0, 0.26, -0.18, { ry: 0.3 });
  },
  jukebox(g, c, f) {
    B(g, c, 0.85, 1.05, 0.55, 0, 0, 0);
    C(g, c, 0.85, 0.55, 0.85, 0, 0.775, 0, { rx: Math.PI / 2 });
    B(g, '#ffd98a', 0.08, 1, 0.06, -0.33, 0.08, 0.27, { glow: 0.6 });
    B(g, '#ffd98a', 0.08, 1, 0.06, 0.33, 0.08, 0.27, { glow: 0.6 });
    B(g, '#3b2a2a', 0.5, 0.42, 0.04, 0, 0.12, 0.27);
    face(g, screen(f, '#ffe9a8', '#40202a'), 0.34, 0.34, 0, 0.78, 0.285);
    const d = C(g, '#1c1d25', 0.34, 0.03, 0.34, 0, 1.17, 0.28, { rx: Math.PI / 2 });
    C(g, '#ffb52e', 0.1, 0.035, 0.1, 0, 1.17, 0.285, { rx: Math.PI / 2 });
    g.userData.spin = d;
  },
  cabinet(g, c) {
    B(g, c, 0.75, 1.25, 0.55, 0, 0, 0);
    for (let i = 0; i < 3; i++) {
      B(g, new THREE.Color(c).lerp(new THREE.Color('#fff'), 0.16).getStyle(), 0.65, 0.35, 0.04, 0, 0.06 + i * 0.4, 0.27);
      B(g, '#e8e2d4', 0.2, 0.05, 0.05, 0, 0.2 + i * 0.4, 0.3);
    }
    B(g, '#d9a05b', 0.4, 0.3, 0.3, 0, 1.25, 0);
  },
  easel(g, c, f) {
    for (const x of [-0.36, 0.36]) B(g, c, 0.06, 1.6, 0.06, x, 0, 0, { rz: x * -0.25 });
    B(g, c, 0.06, 1.5, 0.06, 0, 0, -0.3, { rx: 0.18 });
    B(g, c, 0.9, 0.06, 0.14, 0, 0.6, 0.07);
    B(g, '#fffaf0', 0.85, 0.72, 0.04, 0, 0.66, 0.08);
    face(g, screen(f, '#e2503f', '#fff3d6'), 0.74, 0.6, 0, 1.02, 0.105);
    for (const [i, k] of ['#2ea8a3', '#ffb52e', '#e58bb0'].entries()) C(g, k, 0.09, 0.1, 0.09, -0.3 + i * 0.14, 0, 0.34);
  },
  bench(g, c, f) {
    B(g, '#a8683c', 1.3, 0.1, 0.7, 0, 0.66, 0);
    for (const x of [-0.55, 0.55]) B(g, c, 0.1, 0.66, 0.6, x, 0, 0);
    B(g, c, 0.6, 0.06, 0.5, -0.25, 0.76, 0);
    for (const x of [-0.52, 0.02]) B(g, c, 0.06, 0.75, 0.06, x, 0.8, -0.15);
    B(g, c, 0.6, 0.06, 0.08, -0.25, 1.5, -0.15);
    const m = put(g, new THREE.OctahedronGeometry(0.5), mat('#2ee6df', 0.7), 0.3, 0.36, 0.3, -0.25, 0.9, 0.02);
    g.userData.spin = m;
    g.userData.spinY = true;
    B(g, '#3a3f4c', 0.4, 0.3, 0.05, 0.38, 0.82, -0.2);
    face(g, screen(f), 0.32, 0.24, 0.38, 0.97, -0.17);
  },
  scope(g, c) {
    for (let i = 0; i < 3; i++) {
      const a = i * 2.09;
      B(g, '#7a4a2c', 0.05, 0.95, 0.05, Math.sin(a) * 0.2, 0, Math.cos(a) * 0.2, { rx: -Math.cos(a) * 0.4, rz: Math.sin(a) * 0.4 });
    }
    C(g, c, 0.2, 0.95, 0.2, 0, 0.75, 0.08, { rx: -1 });
    C(g, '#3a3f4c', 0.25, 0.14, 0.25, 0, 1.34, -0.3, { rx: -1 });
  },
  minicats(g, c) {
    [
      [-0.4, 0, c],
      [0.05, 0.25, '#3a3f4c'],
      [0.45, -0.05, '#e8a25c'],
    ].forEach(([x, z, k]) => {
      put(g, sphGeo, k, 0.32, 0.3, 0.3, x, 0, z);
      put(g, sphGeo, k, 0.28, 0.25, 0.25, x, 0.22, z + 0.04);
      for (const e of [-0.08, 0.08]) {
        put(g, coneGeo, k, 0.1, 0.12, 0.08, x + e, 0.42, z + 0.04, { ry: 0.78 });
        const eye = B(g, '#2ee6df', 0.035, 0.05, 0.02, x + e * 0.75, 0.33, z + 0.165, { glow: 0.8 });
        animate(g, (t) => (eye.scale.y = (t + x * 3 + 9) % 4.3 < 0.17 ? 0.008 : 0.05)); // blink
      }
    });
  },
  board(g, c, f) {
    B(g, '#b67c4e', 1.15, 0.8, 0.05, 0, -0.4, 0);
    face(g, screen(f, '#f4efe2', c), 1.03, 0.68, 0, 0, 0.03);
    B(g, '#b67c4e', 1.05, 0.04, 0.1, 0, -0.44, 0.05);
  },
  calendar(g, c, f) {
    B(g, c, 0.55, 0.62, 0.04, 0, -0.31, 0);
    B(g, '#e2503f', 0.55, 0.15, 0.05, 0, 0.17, 0);
    face(g, screen(f, '#3a3f4c', c), 0.4, 0.4, 0, -0.08, 0.03);
  },
  lever(g, c) {
    B(g, '#3a3f4c', 0.42, 0.62, 0.1, 0, -0.31, 0);
    for (const y of [-0.2, -0.08]) B(g, y < -0.1 ? '#6bbf59' : '#ffb52e', 0.07, 0.07, 0.04, 0.12, y, 0.06, { glow: 0.7 });
    B(g, '#c8cdd6', 0.06, 0.36, 0.06, -0.06, -0.02, 0.16, { rx: 0.5 });
    put(g, sphGeo, c, 0.15, 0.15, 0.15, -0.06, 0.26, 0.25);
  },
  arcade(g, c, f) {
    B(g, c, 0.72, 0.8, 0.62, 0, 0, 0);
    B(g, c, 0.72, 0.85, 0.3, 0, 0.8, -0.16);
    for (const x of [-0.36, 0.36]) B(g, '#22252f', 0.05, 1.78, 0.68, x, 0, -0.01);
    B(g, '#22252f', 0.7, 0.1, 0.4, 0, 0.8, 0.12, { rx: 0.2 });
    B(g, c, 0.72, 0.28, 0.5, 0, 1.52, -0.06);
    face(g, screen(f), 0.56, 0.56, 0, 1.2, 0.0, -0.1);
    face(g, screen(f, '#22252f', '#ffe9a8'), 0.24, 0.24, 0, 1.66, 0.195);
    B(g, '#ffe9a8', 0.64, 0.24, 0.01, 0, 1.54, 0.188, { glow: 0.5, flat: 1 });
    put(g, sphGeo, '#e2503f', 0.09, 0.09, 0.09, -0.16, 0.98, 0.2);
    B(g, '#c8cdd6', 0.025, 0.1, 0.025, -0.16, 0.9, 0.2);
    for (const x of [0.05, 0.16]) C(g, x > 0.1 ? '#ffb52e' : '#2ee6df', 0.07, 0.04, 0.07, x, 0.9, 0.2);
    B(g, '#22252f', 0.3, 0.3, 0.02, 0, 0.18, 0.31);
  },
  plant(g, c) {
    C(g, '#c9704a', 0.36, 0.34, 0.36, 0, 0, 0);
    for (let i = 0; i < 6; i++) {
      const rz = -Math.sin(i) * 0.5,
        leaf = put(g, sphGeo, c, 0.2, 0.62, 0.12, Math.sin(i) * 0.15, 0.3, Math.cos(i) * 0.15, { rz, rx: Math.cos(i) * 0.5 });
      animate(g, (t) => (leaf.rotation.z = rz + Math.sin(t * 0.9 + i) * 0.045));
    }
  },
  lamp(g, c) {
    C(g, '#3a3f4c', 0.36, 0.05, 0.36, 0, 0, 0);
    C(g, '#3a3f4c', 0.05, 1.4, 0.05, 0, 0, 0);
    C(g, mat(c, 0.8), 0.42, 0.32, 0.42, 0, 1.35, 0);
  },
  rug(g, c) {
    C(g, c, 1.8, 0.02, 1.8, 0, 0, 0, { flat: 1 });
    C(g, '#fbe9cf', 1.4, 0.024, 1.4, 0, 0, 0, { flat: 1 });
    C(g, c, 1, 0.028, 1, 0, 0, 0, { flat: 1 });
  },
  fire(g, c) {
    B(g, c, 1.15, 1.05, 0.42, 0, 0, 0);
    B(g, '#1d1512', 0.72, 0.68, 0.06, 0, 0.06, 0.2);
    B(g, '#4b2c1a', 1.3, 0.1, 0.54, 0, 1.05, 0.02);
    B(g, c, 0.8, 0.95, 0.32, 0, 1.15, -0.05);
    B(g, '#d9a94e', 0.3, 0.3, 0.03, 0, 1.45, 0.12);
    for (const [x, h, k] of [
      [-0.17, 0.3, '#ff8a3c'],
      [0.02, 0.44, '#ffc24d'],
      [0.18, 0.26, '#ff8a3c'],
    ])
      breathe(g, put(g, coneGeo, k, 0.22, h, 0.1, x, 0.16, 0.24, { glow: 1, flat: 1 }), 0.22, 7 + x * 9, x * 20);
    for (const x of [-0.1, 0.1]) B(g, '#6b4326', 0.42, 0.08, 0.1, x * 0.6, 0.08 + Math.abs(x), 0.25, { rz: x });
  },
  window(g, c) {
    if (S.inside === 'moonlit' && !inside) {
      const gold = '#d9a557';
      const disk = (color, size, x, y, z, glow) => C(g, color, size, 0.025, size, x, y - 0.0125, z, { rx: Math.PI / 2, glow, flat: 1 });
      disk(c, 1.2, 0, 0.04, 0);
      B(g, c, 1.2, 0.94, 0.045, 0, -0.9, 0);
      disk('#324477', 1.06, 0, 0.04, 0.032, 0.6);
      B(g, '#324477', 1.06, 0.88, 0.025, 0, -0.84, 0.034, { glow: 0.6 });
      disk('#d9eaff', 0.26, 0, 0.23, 0.066, 0.52);
      for (let i = 0; i < 16; i++) {
        const star = disk('#adcaff', 0.017, 0.46 * Math.sin(i * 17), -0.72 + ((i * 0.37) % 0.75), 0.065, 0.8);
        animate(g, (t) => (star.scale.x = star.scale.z = 0.017 * (1 + 0.75 * Math.sin(t * (0.9 + (i % 5) * 0.3) + i * 2)))); // twinkle
      }
      for (const s of [-1, 1]) B(g, gold, 0.026, 1.33, 0.035, s * 0.22, -0.84, 0.082);
      for (const y of [0.04, -0.42]) B(g, gold, 1.1, 0.028, 0.035, 0, y, 0.082);
      B(g, c, 1.29, 0.07, 0.19, 0, -0.91, 0.06);
      g.userData.screen = true;
      return;
    }
    B(g, c, 1, 1, 0.07, 0, -0.5, 0);
    const sky = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ map: dusk() }));
    sky.scale.set(0.86, 0.86, 1);
    sky.position.z = 0.04;
    g.add(sky);
    g.userData.screen = true;
    if (inside && picMat(inside)) {
      const q = picPlane(inside, 0.86, 0.86);
      q.position.z = 0.048;
      g.add(q);
    }
    B(g, c, 0.05, 0.9, 0.03, 0, -0.45, 0.05);
    B(g, c, 0.9, 0.05, 0.03, 0, -0.025, 0.05);
    B(g, c, 1.08, 0.07, 0.16, 0, -0.55, 0.05);
  },
  chandelier(g, c) {
    C(g, c, 0.03, 1, 0.03, 0, -1, 0);
    C(g, c, 0.2, 0.12, 0.2, 0, -1.05, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + 0.3,
        x = Math.cos(a) * 0.46,
        z = Math.sin(a) * 0.46;
      B(g, c, 0.46, 0.035, 0.035, x / 2, -1.03, z / 2, { ry: -a });
      breathe(g, put(g, sphGeo, '#ffd98a', 0.17, 0.2, 0.17, x, -0.99, z, { glow: 1, flat: 1 }), 0.08, 5, i * 2);
    }
  },
  lights(g, c) {
    for (let i = 0; i < 6; i++) {
      const u = i / 5,
        y = -0.42 - Math.sin(u * Math.PI) * 0.28;
      const k = i % 2 ? '#ffcf7a' : c;
      glimmer(g, put(g, sphGeo, k, 0.15, 0.19, 0.15, (u - 0.5) * (dim.w - 0.5), y, 0, { glow: 0.9, flat: 1 }), k, 1.1, i * 1.9);
      B(g, '#3a2a22', 0.012, 0.16, 0.012, (u - 0.5) * (dim.w - 0.5), y + 0.18, 0, { flat: 1 });
    }
  },
  picture(g, c, f, i) {
    const a = assets.get(i.id).aspect,
      w = a >= 1 ? 1.2 : 1.2 * a,
      h = w / a,
      q = picPlane(i.id, w, h, 'fill');
    q.position.y = i.how === 'stand' ? h / 2 : 0;
    q.castShadow = i.how === 'stand';
    q.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: assets.get(i.id).tex,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    g.add(q);
  },
  crate(g, c) {
    B(g, c, 0.7, 0.7, 0.7, 0, 0, 0);
    for (const y of [0, 0.6]) B(g, '#8b5232', 0.74, 0.1, 0.74, 0, y, 0);
  },
};

// ---------- Room shell ----------
let dim = { w: 6, d: 6, h: 3 };
const loftY = () => dim.h * 0.52;
function tiles(a, b, kind) {
  return pixels(32, 32, (c) => {
    c.fillStyle = a;
    c.fillRect(0, 0, 32, 32);
    c.fillStyle = b;
    if (kind === 'wood')
      for (let y = 0; y < 32; y += 8) {
        c.fillRect(0, y, 32, 1);
        c.fillRect((y * 5) % 32, y, 1, 8);
      }
    if (kind === 'brick')
      for (let y = 0; y < 32; y += 8) {
        c.fillRect(0, y, 32, 1);
        for (let x = 0; x < 32; x += 16) c.fillRect(x + (y % 16 ? 8 : 0), y, 1, 8);
      }
    if (kind === 'cobble')
      for (let y = 0; y < 32; y += 8)
        for (let x = 0; x < 32; x += 8) {
          c.fillRect(x + (y % 16 ? 4 : 0), y, 1, 8);
          c.fillRect(x, y, 8, 1);
        }
    if (kind === 'stripe') for (let x = 0; x < 32; x += 8) c.fillRect(x, 0, 4, 32);
    if (kind === 'carpet') {
      c.fillStyle = '#ffb52e';
      for (const [x, y] of [
        [4, 5],
        [20, 14],
        [10, 25],
      ]) {
        c.fillRect(x, y, 3, 1);
        c.fillRect(x + 1, y - 1, 1, 3);
      }
      c.fillStyle = '#2ee6df';
      for (const [x, y] of [
        [14, 3],
        [27, 24],
        [3, 16],
      ])
        c.fillRect(x, y, 2, 2);
      c.fillStyle = b;
      c.fillRect(22, 4, 5, 2);
      c.fillRect(15, 20, 2, 5);
    }
    if (kind === 'panel') {
      c.fillRect(0, 0, 1, 32);
      c.fillRect(16, 0, 1, 32);
      c.fillRect(0, 24, 32, 1);
    }
  });
}
function tiled(g, kind, a, b, w, h, x, y, z, rx, ry, tag) {
  const t = tiles(a, b, kind);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(w / 1.6, h / 1.6);
  const m = new THREE.Mesh(planeGeo, new THREE.MeshLambertMaterial({ map: t, side: THREE.DoubleSide }));
  m.scale.set(w, h, 1);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, 0);
  m.receiveShadow = true;
  m.userData.tile = true;
  if (tag !== undefined) {
    m.userData.floor = tag;
  }
  g.add(m);
  return m;
}
function buildShell() {
  loft.userData.moves = null;
  for (const g of [shell, loft, front]) {
    g.traverse((o) => {
      if (o.userData.tile) o.material.map.dispose();
      if (o.userData.own) o.geometry.dispose();
    });
    g.clear();
  }
  const k = LOOKS[S.inside],
    t = S.size / 100;
  dim = { w: 2.7 + t * 1.3, d: 4.4, h: 5.2 };
  const { w, d, h } = dim,
    y = loftY(),
    ld = d * 0.56;
  hemi.color.set(k.sky);
  hemi.intensity = k.amb;
  sun.color.set(k.sun);
  sun.intensity = k.sunI;
  sun.position.set(2, h + 4, 9);
  sun.target.position.set(0, 1, 0);
  tiled(shell, k.fk, k.floor, k.floor2, w, d, 0, 0, 0, -Math.PI / 2, 0, 0);
  const side = (m, n) => {
      m.userData.side = n;
      return m;
    },
    paper = S.paper && picMat(S.paper);
  if (!S.see) side(tiled(shell, k.wk, k.wall, k.wall2, w, h, 0, h / 2, -d / 2, 0, 0), 'back');
  if (paper) {
    const q = side(picPlane(S.paper, w, h, S.paperFit), 'back');
    q.position.set(0, h / 2, -d / 2 + 0.012);
    shell.add(q);
  }
  for (const s of [-1, 1]) {
    const n = s < 0 ? 'left' : 'right';
    side(tiled(shell, k.wk, k.wall, k.wall2, d, h, (s * w) / 2, h / 2, 0, 0, (-s * Math.PI) / 2), n);
    side(B(shell, k.trim, 0.05, 0.14, d, s * (w / 2 - 0.02), 0, 0), n);
    if (paper && S.paperOn === 'all') {
      const q = side(picPlane(S.paper, d, h, S.paperFit), n);
      q.position.set(s * (w / 2 - 0.012), h / 2, 0);
      q.rotation.y = (-s * Math.PI) / 2;
      shell.add(q);
    }
  }
  side(B(shell, k.trim, w, 0.14, 0.05, 0, 0, -d / 2 + 0.02), 'back');
  // loft, railing and ladder
  B(loft, k.trim, w, 0.12, ld, 0, y - 0.125, -d / 2 + ld / 2);
  tiled(
    loft,
    'wood',
    k.floor === '#8f5a35' ? k.floor : '#b67c4e',
    k.floor === '#8f5a35' ? k.floor2 : '#a56d42',
    w,
    ld,
    0,
    y,
    -d / 2 + ld / 2,
    -Math.PI / 2,
    0,
    1,
  );
  B(loft, k.trim, w, 0.06, 0.05, 0, y + 0.36, -d / 2 + ld);
  const bars = S.inside === 'library' ? 15 : 7;
  for (let i = 0; i <= bars; i++)
    if (S.inside === 'library' || i !== 1) B(loft, k.trim, 0.045, 0.36, 0.045, -w / 2 + 0.05 + (i * (w - 0.1)) / bars, y, -d / 2 + ld);
  const lx = -w / 2 + 0.3;
  for (const o of [-0.17, 0.17]) B(loft, '#7a4a2c', 0.05, y + 0.36, 0.05, lx + o, 0, -d / 2 + ld + 0.1);
  for (let r = 0.25; r < y; r += 0.28) B(loft, '#a8683c', 0.34, 0.05, 0.05, lx, r, -d / 2 + ld + 0.1);
  if (S.inside === 'library')
    for (const s of [-1, 1])
      for (let r = 0; r < 3; r++)
        side(B(shell, k.trim, 0.09, h, 0.1, s * (w / 2 - 0.04), 0, -d / 2 + 0.1 + r * d * 0.46), s < 0 ? 'left' : 'right');
  if (S.inside === 'arcade')
    for (const [yy, c] of [
      [h - 0.3, '#2ee6df'],
      [y - 0.3, '#ffb52e'],
    ])
      side(B(shell, c, w, 0.05, 0.05, 0, yy, -d / 2 + 0.04, { glow: 0.9, flat: 1 }), 'back');
  lamps[0].position.set(0.2, y - 0.6, 0.5);
  lamps[1].position.set(0, h - 1.1, d * 0.12);
  lamps.forEach((l) => {
    l.color.set(k.lamp);
    l.intensity = k.li;
  });
  if (S.inside === 'moonlit') {
    lamps[1].color.set('#92baff');
    lamps[1].position.set(0, h - 1, -0.85);
    B(loft, '#d9a557', w, 0.024, 0.06, 0, y + 0.41, -d / 2 + ld);
    B(loft, '#d9a557', w, 0.022, 0.035, 0, y - 0.11, -d / 2 + ld + 0.01);
    for (const s of [-1, 1]) {
      const vine = new THREE.Group();
      vine.position.set(s * (w / 2 - 0.17), y - 0.38, -d / 2 + ld + 0.05);
      vine.scale.setScalar(0.8);
      stem(vine, s + 2, ['#638652', '#93ab65', '#39705b']);
      loft.add(vine);
      const x = vine.position.x;
      animate(loft, (t) => {
        vine.rotation.z = Math.sin(t * 0.8 + s) * 0.06;
        vine.position.x = x + Math.sin(vine.rotation.z) * 0.37; // it hangs from its top
      });
    }
  }
  buildFront();
}
let duskTex;
function dusk() {
  return (duskTex ||= pixels(24, 24, (c) => {
    ['#27466b', '#3f6a8f', '#6f9db3', '#f0b98d', '#f58f6b'].forEach((s, i) => {
      c.fillStyle = s;
      c.fillRect(0, i * 5, 24, 5);
    });
    c.fillStyle = '#fff3c9';
    c.fillRect(16, 4, 3, 3);
    for (const [x, y] of [
      [4, 3],
      [9, 7],
      [21, 11],
    ])
      c.fillRect(x, y, 1, 1);
    c.fillStyle = '#2b3d49';
    c.fillRect(0, 19, 7, 5);
    c.fillRect(9, 16, 5, 8);
    c.fillRect(16, 20, 8, 4);
  }));
}

// ---------- The one window: a flat rectangle with a hole cut in it, plus trim and decorations ----------
const BASE_H = 0.95,
  SIDE = 0.3;
let box = { w: 3.8, y0: -BASE_H, y1: 6 };
function opening(kind, cx, a, y0, y1, e = 0) {
  // e grows the outline, for the trim ring
  const p = new THREE.Path(),
    l = cx - a - e,
    r = cx + a + e,
    b = y0 - e,
    t = y1 + e;
  p.moveTo(l, b);
  p.lineTo(r, b);
  if (kind === 'gothic') {
    const s = y1 - a * 1.55;
    p.lineTo(r, s);
    p.quadraticCurveTo(r, s + (t - s) * 0.62, cx, t);
    p.quadraticCurveTo(l, s + (t - s) * 0.62, l, s);
  } else if (kind === 'round') {
    const s = y1 - a * 0.85;
    p.lineTo(r, s);
    p.bezierCurveTo(r, s + (t - s) * 0.56, cx + (a + e) * 0.56, t, cx, t);
    p.bezierCurveTo(cx - (a + e) * 0.56, t, l, s + (t - s) * 0.56, l, s);
  } else {
    p.lineTo(r, t);
    p.lineTo(l, t);
  }
  p.closePath();
  return p;
}
function plate(outer, holes, depth, c, z) {
  const s = new THREE.Shape(outer.getPoints(20));
  s.holes = holes.map((o) => new THREE.Path(o.getPoints(20)));
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), mat(c));
  m.position.z = z;
  m.userData.own = true;
  m.receiveShadow = true;
  front.add(m);
  return m;
}
const rect = (x0, y0, x1, y1) => {
  const p = new THREE.Path();
  p.moveTo(x0, y0);
  p.lineTo(x1, y0);
  p.lineTo(x1, y1);
  p.lineTo(x0, y1);
  p.closePath();
  return p;
};
function tube(pts, c, r, z, glow, to = front) {
  const m = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0))), pts.length * 3, r, 5),
    mat(c, glow),
  );
  m.position.z = z;
  m.userData.own = true;
  to.add(m);
}
const spiral = (cx, cy, r, turns, start, dir) =>
  Array.from({ length: 22 }, (_, i) => {
    const u = i / 21,
      a = start + dir * u * turns * Math.PI * 2;
    return [cx + Math.cos(a) * r * (1 - u * 0.85), cy + Math.sin(a) * r * (1 - u * 0.85)];
  });
const shade = (c, n) => new THREE.Color(c).offsetHSL(0, 0, n).getStyle();
function signTex(text, bg, fg) {
  const c = document.createElement('canvas'),
    x = c.getContext('2d');
  c.width = 512;
  c.height = 72;
  x.fillStyle = bg;
  x.fillRect(0, 0, 512, 72);
  x.fillStyle = fg;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = '64px "Jersey 10", monospace';
  const k = Math.min(1, 480 / x.measureText(text).width);
  x.font = `${64 * k}px "Jersey 10", monospace`;
  x.fillText(text, 256, 38);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function buildFront() {
  const { w, d, h } = dim,
    Z = d / 2,
    W = w + SIDE * 2,
    shop = S.shape === 'shop',
    top = h + (shop || S.sign ? 0.95 : 0.5),
    c = S.frame,
    g = S.trim,
    hi = shade(c, 0.055),
    lo = new THREE.Color(c).lerp(new THREE.Color('#0c0e14'), 0.22).getStyle(),
    zf = Z + 0.22;
  box = { w: W, y0: -BASE_H, y1: top };
  // the box itself: one clean rectangle from every side
  for (const s of [-1, 1]) B(front, c, SIDE - 0.02, top + BASE_H, d + 0.1, s * (w / 2 + SIDE / 2 + 0.01), -BASE_H, 0, { flat: 1 });
  B(front, c, W, top - h, d + 0.1, 0, h, 0, { flat: 1 });
  B(front, c, W, BASE_H - 0.02, d + 0.1, 0, -BASE_H, 0, { flat: 1 });
  if (!S.see) B(front, c, W, top + BASE_H, 0.08, 0, -BASE_H, -d / 2 - 0.06, { flat: 1 });
  if (S.skin && picMat(S.skin)) {
    const q = picPlane(S.skin, W, top + BASE_H, 'fill');
    q.position.set(0, (top - BASE_H) / 2, zf);
    front.add(q);
    return buildRim();
  }
  // window holes
  const a = w / 2 - 0.02,
    yT = h - 0.06,
    holes = [];
  if (shop) {
    const m = -w / 2 + w * 0.36;
    holes.push(
      ['plain', (-w / 2 + m) / 2 + 0.0, (m + w / 2) / 2 - 0.05, 0.02, yT - 0.06],
      ['round', (m + w / 2) / 2 + 0.03, (w / 2 - m) / 2 - 0.07, 0.1, yT],
    );
  } else holes.push([S.shape, 0, a - (S.shape === 'plain' ? 0.02 : 0.06), 0.04, yT]);
  plate(
    rect(-W / 2, -BASE_H, W / 2, top),
    holes.map((o) => opening(...o)),
    0.22,
    c,
    Z,
  );
  for (const o of holes) {
    plate(opening(...o, 0.07), [opening(...o)], 0.07, g, zf);
    plate(opening(...o, 0.15), [opening(...o, 0.1)], 0.035, hi, zf);
  }
  // outer edge, top cornice and foot
  plate(rect(-W / 2, -BASE_H, W / 2, top), [rect(-W / 2 + 0.07, -BASE_H + 0.07, W / 2 - 0.07, top - 0.07)], 0.07, lo, zf);
  if (shop) {
    B(front, hi, W, 0.1, 0.16, 0, h + 0.02, zf + 0.02);
    B(front, g, W, 0.03, 0.18, 0, h + 0.12, zf + 0.02);
    B(front, lo, W, 0.1, 0.16, 0, top - 0.1, zf + 0.02);
    // the door, open into the room, with glass bars and a fan window above
    const [, cx, da] = holes[0],
      x0 = cx - da,
      dh = yT - 1.25;
    B(front, c, da * 2, 0.12, 0.16, cx, dh, Z + 0.12);
    B(front, g, da * 2, 0.025, 0.17, cx, dh + 0.12, Z + 0.12);
    for (let i = 1; i < 6; i++) {
      const an = (i * Math.PI) / 6;
      B(front, c, 0.03, 0.95, 0.04, cx + Math.cos(an) * 0.46, dh + 0.12 + Math.sin(an) * 0.46 - 0.475, Z + 0.1, { rz: an - Math.PI / 2 });
    }
    const door = new THREE.Group();
    door.position.set(x0 + 0.02, 0.03, Z - 0.02);
    door.rotation.y = 1.25;
    front.add(door);
    const dw = da * 2 - 0.06;
    B(door, c, 0.08, dh, 0.06, 0.04, 0, 0);
    B(door, c, 0.08, dh, 0.06, dw - 0.04, 0, 0);
    B(door, c, dw, 0.75, 0.05, dw / 2, 0, 0);
    B(door, hi, dw - 0.24, 0.5, 0.07, dw / 2, 0.13, 0);
    B(door, c, dw, 0.1, 0.06, dw / 2, dh - 0.1, 0);
    B(door, c, dw, 0.06, 0.05, dw / 2, dh * 0.55, 0);
    put(door, sphGeo, g, 0.09, 0.09, 0.09, dw - 0.08, 1.15, 0.06);
    const bw = da * 1.75;
    const wm = new THREE.MeshBasicMaterial({ map: signTex('WELCOME', '#f3e6c8', '#4a2a1c') });
    B(front, '#4a2a1c', bw + 0.05, bw * 0.25 + 0.05, 0.03, cx, dh - 0.62, Z + 0.04);
    face(front, wm, bw, bw * 0.25, cx, dh - 0.595 + bw * 0.125, Z + 0.062);
    for (const s of [-1, 1]) B(front, g, 0.015, 0.38, 0.015, cx + s * bw * 0.38, dh - 0.38, Z + 0.04);
    B(front, c, 0.035, yT - 0.1, 0.04, holes[1][1], 0.1, Z + 0.08);
    B(front, c, holes[1][2] * 2, 0.035, 0.04, holes[1][1], yT - holes[1][2] * 0.85 - 0.1, Z + 0.08);
  }
  // name sign
  if (S.sign) {
    const sw = Math.min(W - 0.5, 3.3),
      sh = ((sw * 72) / 512) * 1.15,
      sy = shop ? h + 0.52 : h + 0.5;
    face(front, new THREE.MeshBasicMaterial({ map: signTex(signText(), c, g) }), sw, sh, 0, sy, zf + 0.012);
    if (!shop)
      plate(
        rect(-sw / 2 - 0.08, sy - sh / 2 - 0.06, sw / 2 + 0.08, sy + sh / 2 + 0.06),
        [rect(-sw / 2 - 0.03, sy - sh / 2 - 0.01, sw / 2 + 0.03, sy + sh / 2 + 0.01)],
        0.03,
        g,
        zf,
      );
  }
  // base
  const by = -BASE_H / 2 - 0.02,
    bh = BASE_H - 0.34;
  if (S.base === 'swirl') {
    for (const s of [-1, 1]) {
      tube(spiral(s * 0.5, by, 0.2, 1.4, s > 0 ? Math.PI : 0, s), g, 0.014, zf + 0.01);
      tube(spiral(s * 0.95, by + 0.02, 0.17, 1.4, s > 0 ? Math.PI : 0, -s), g, 0.014, zf + 0.01);
      tube(
        [
          [s * 0.25, by - 0.12],
          [s * 0.6, by - 0.26],
          [s * 1, by - 0.2],
          [s * (W / 2 - 0.25), by],
        ],
        g,
        0.014,
        zf + 0.01,
      );
      tube(
        [
          [s * 0.25, by + 0.12],
          [s * 0.6, by + 0.26],
          [s * 1, by + 0.22],
          [s * (W / 2 - 0.25), by],
        ],
        g,
        0.014,
        zf + 0.01,
      );
    }
    C(front, g, 0.27, 0.06, 0.27, 0, by - 0.03, zf + 0.02, { rx: Math.PI / 2 });
    C(front, '#fff1d6', 0.17, 0.07, 0.17, 0, by - 0.035, zf + 0.035, { rx: Math.PI / 2, glow: 0.5 });
  }
  if (S.base === 'lattice' || S.base === 'panels') {
    const spans = shop
      ? [
          [-W / 2 + 0.2, holes[0][1] + holes[0][2]],
          [holes[1][1] - holes[1][2], W / 2 - 0.2],
        ]
      : [
          [-W / 2 + 0.2, -0.06],
          [0.06, W / 2 - 0.2],
        ];
    spans.forEach(([x0, x1], n) => {
      plate(
        rect(x0, by - bh / 2, x1, by + bh / 2),
        [rect(x0 + 0.05, by - bh / 2 + 0.05, x1 - 0.05, by + bh / 2 - 0.05)],
        0.04,
        S.base === 'panels' ? hi : g,
        zf,
      );
      if (S.base === 'panels' || (shop && !n))
        return void B(front, hi, x1 - x0 - 0.22, bh - 0.22, 0.03, (x0 + x1) / 2, by - bh / 2 + 0.11, zf + 0.01);
      B(front, '#15110f', x1 - x0 - 0.1, bh - 0.1, 0.01, (x0 + x1) / 2, by - bh / 2 + 0.05, zf + 0.002);
      const nn = Math.max(2, Math.round((x1 - x0) / 0.32)),
        q = (x1 - x0 - 0.1) / nn;
      for (let i = 0; i < nn; i++) {
        const cx = x0 + 0.05 + q * (i + 0.5),
          r = q * 0.48;
        tube(
          Array.from({ length: 13 }, (_, j) => [cx + Math.cos((j / 12) * 6.283) * r, by + Math.sin((j / 12) * 6.283) * (bh / 2 - 0.07)]),
          g,
          0.013,
          zf + 0.02,
        );
        tube(
          [
            [cx - q / 2, by],
            [cx, by + bh * 0.2],
            [cx + q / 2, by],
          ],
          g,
          0.01,
          zf + 0.02,
        );
        tube(
          [
            [cx - q / 2, by],
            [cx, by - bh * 0.2],
            [cx + q / 2, by],
          ],
          g,
          0.01,
          zf + 0.02,
        );
      }
    });
  }
  buildRim();
}

// ---------- Edge pieces: each one can be moved, turned, swapped or removed ----------
const rosy = (g, c, x, y, r) => {
  put(g, sphGeo, c, r, r, 0.1, x, y - r / 2, 0.1);
  put(g, sphGeo, shade(c, 0.13), r * 0.62, r * 0.62, 0.08, x + 0.012, y - r * 0.12, 0.14);
};
const TRIM = {
  vine(g, c, n) {
    stem(g, n, ['#5b8a4a', '#48753f', '#79a35c']);
    rosy(g, c, n % 2 ? 0.06 : -0.06, 0.22, 0.17);
    rosy(g, c, n % 2 ? -0.05 : 0.07, -0.2, 0.13);
  },
  ivy(g, c, n) {
    stem(g, n, [c, shade(c, -0.06), shade(c, 0.08)]);
  },
  rose(g, c) {
    for (const a of [0.4, 2.4, 4.5]) {
      const l = put(g, sphGeo, '#5b8a4a', 0.12, 0.2, 0.04, Math.cos(a) * 0.13, Math.sin(a) * 0.13 - 0.1, 0.05);
      l.rotation.z = a - 1.57;
    }
    rosy(g, c, 0, 0, 0.22);
  },
  scroll(g, c) {
    for (const [dx, dy, r, st, di] of [
      [0, 0, 0.2, 0, 1],
      [-0.3, 0.14, 0.13, 3, -1],
      [0.1, -0.34, 0.14, 1.5, 1],
    ])
      tube(spiral(dx, dy, r, 1.5, st, di), c, 0.02, 0.03, 0.9, g);
    for (const [x, y] of [
      [-0.5, 0.05],
      [0.02, -0.6],
      [0.17, 0.2],
    ])
      put(g, sphGeo, c, 0.06, 0.06, 0.04, x, y, 0.03, { glow: 0.9 });
  },
  paw(g, c) {
    c ||= S.trim;
    put(g, sphGeo, c, 0.13, 0.11, 0.05, 0, -0.08, 0.04);
    for (const [x, y] of [
      [-0.075, 0.02],
      [-0.027, 0.06],
      [0.027, 0.06],
      [0.075, 0.02],
    ])
      put(g, sphGeo, c, 0.045, 0.055, 0.04, x, y, 0.04);
  },
  lantern(g, c) {
    const k = '#25262e';
    B(g, k, 0.05, 0.05, 0.34, 0, 0.28, 0.1);
    B(g, k, 0.02, 0.1, 0.02, 0, 0.2, 0.24);
    put(g, coneGeo, k, 0.3, 0.12, 0.3, 0, 0.1, 0.24, { ry: 0.785 });
    B(g, c, 0.15, 0.24, 0.15, 0, -0.14, 0.24, { glow: 1 });
    for (const [p, q] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ])
      B(g, k, 0.02, 0.26, 0.02, p * 0.085, -0.14, 0.24 + q * 0.085);
    B(g, k, 0.2, 0.04, 0.2, 0, -0.18, 0.24);
  },
  star(g, c) {
    for (const a of [0, 1.047, 2.094]) {
      const m = put(g, boxGeo, c, 0.05, 0.3, 0.03, 0, -0.15, 0.04, { glow: 0.7 });
      m.rotation.z = a;
    }
  },
};
function stem(g, n, greens) {
  // a piece of vine, about 0.9 tall
  let q = 11 + n * 97;
  const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4; i++) rnd();
  tube(
    [
      [0, -0.46],
      [0.05, -0.2],
      [-0.04, 0.1],
      [0, 0.46],
    ],
    '#5a4630',
    0.018,
    0.03,
    0,
    g,
  );
  for (let i = 0; i < 9; i++) {
    const l = put(
      g,
      sphGeo,
      greens[i % 3],
      0.1 + rnd() * 0.07,
      0.15 + rnd() * 0.07,
      0.05,
      (rnd() - 0.5) * 0.28,
      -0.52 + i * 0.11 + rnd() * 0.05,
      0.03 + rnd() * 0.07,
    );
    l.rotation.z = rnd() * 6;
  }
}
function makeEdges() {
  // the starting pieces for each edge style. x: -1..1 across, y: 0..1 up the frame
  const W = box.w,
    H = box.y1 - box.y0,
    e = (k, x, y, r = 0, s = 1, o = {}) => ({ e: 1, k, x, y, r, s, f: 'none', ...o }),
    X = 1 - 0.3 / W,
    out = [];
  if (S.deco === 'roses' || S.deco === 'ivy') {
    const k = S.deco === 'roses' ? 'vine' : 'ivy',
      up = 7,
      over = Math.round(W / 0.75);
    for (const s of [-1, 1]) for (let i = 0; i < up; i++) out.push(e(k, s * X, 0.4 + (i * 0.57) / (up - 1), s * (i % 2 ? 6 : -5), 1));
    for (let i = 0; i < over; i++) out.push(e(k, -1 + ((i + 0.5) * 2) / over, 0.985, 90 + (i % 2 ? 6 : -6), 1));
  }
  if (S.deco === 'scrolls') {
    const y = (S.shape === 'shop' ? H - 0.3 : dim.h - 0.25 - box.y0) / H,
      x = 1 - 0.84 / W;
    out.push(e('scroll', -x, y, 0, 1, { flip: 1 }), e('scroll', x, y));
  }
  if (S.deco === 'paws')
    for (const s of [-1, 1])
      for (let i = 0; i < 9; i++) out.push(e('paw', s * X + (i % 2 ? 0.02 : -0.02), 0.18 + i * 0.092, i % 2 ? -12 : 12));
  if (S.deco === 'lanterns') out.push(e('lantern', -X, 0.56), e('lantern', X, 0.56), e('minicats', 0.52, 0.998, 0, 0.62));
  return out;
}
const edges = () => S.edge || [];
let liveE = [];
function buildRim() {
  rim.traverse((o) => {
    if (o.userData.own) o.geometry.dispose();
  });
  rim.clear();
  liveE = [];
  if (!S.edgeOwn) S.edge = makeEdges();
  edges().forEach((i, n) => {
    const g = new THREE.Group(),
      a = assets.get(i.id);
    if (i.k === 'import' || i.k === 'picture') {
      if (!a) return;
      if (a.kind === 'glb') {
        const m = a.group.clone();
        m.position.y = -0.5;
        g.add(m);
      } else {
        const w = a.aspect >= 1 ? 1 : a.aspect,
          q = picPlane(i.id, w, w / a.aspect, 'fill');
        q.position.z = 0.08;
        g.add(q);
      }
    } else if (TRIM[i.k]) TRIM[i.k](g, i.c || EDGE_COLORS[i.k], n);
    else BUILD[i.k](g, i.c || COLORS[i.k], i.f, i);
    g.userData.item = i;
    seat(i, g);
    rim.add(g);
    liveE.push({ i, g });
  });
}
function seat(i, g) {
  g.position.set((i.x * box.w) / 2, box.y0 + i.y * (box.y1 - box.y0), dim.d / 2 + 0.3);
  g.rotation.z = (i.r * Math.PI) / 180;
  g.scale.set(i.s * (i.flip ? -1 : 1), i.s, i.s);
}

// ---------- Placing objects ----------
const turn = (r) => new THREE.Vector3(Math.sin((r * Math.PI) / 2), 0, Math.cos((r * Math.PI) / 2));
function depthOf(i, axis) {
  // the half of the room an object can use on this floor
  if (i.l && axis === 'z') {
    const ld = dim.d * 0.56;
    return { c: -dim.d / 2 + ld / 2, h: ld / 2 };
  }
  return { c: 0, h: (axis === 'x' ? dim.w : dim.d) / 2 };
}
const EDGE = 0.42;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reach = (i, axis) => {
  const D = depthOf(CEIL.has(i.k) ? { l: 0 } : i, axis),
    e = (isWall(i) ? 0.65 : i.k === 'lights' && axis === 'x' ? D.h : EDGE) * (i.k === 'import' ? 1 : Math.min(i.s, 1.6));
  return { c: D.c, h: Math.max(0.01, D.h - e), full: D.h };
};
function place(i, g) {
  const X = reach(i, 'x'),
    Z = reach(i, 'z'),
    wall = isWall(i);
  const at = (R, t) => R.c + clamp(clamp(t, -1.6, 1.6) * R.h, 0.12 - R.full, R.full - 0.12);
  let x = at(X, i.u),
    z = at(Z, i.v),
    y = (i.l ? loftY() : 0) + (i.y || 0);
  if (CEIL.has(i.k)) y = dim.h + (i.y || 0) - (i.y > 0 ? i.y : 0);
  if (wall) {
    y += 1.75;
    if (i.r % 2) x = X.c + (i.r === 1 ? -1 : 1) * (X.full - 0.05);
    else z = Z.c - (Z.full - 0.05);
  }
  g.position.set(x, y, z);
  g.rotation.y = (i.r * Math.PI) / 2;
  g.scale.setScalar(i.s);
}
let live = []; // [{ i, g }]
const node = (i) => live.find((e) => e.i === i) || liveE.find((e) => e.i === i);
function buildStuff() {
  stuff.traverse((o) => {
    if (o.userData.own) o.geometry.dispose();
  });
  stuff.clear();
  live = [];
  for (const i of items()) {
    const g = new THREE.Group(),
      a = assets.get(i.id);
    if (i.k === 'import') {
      if (!a?.group) continue;
      g.add(a.group.clone());
    } else {
      if (i.k === 'picture' && !a?.tex) continue;
      inside = i.img;
      BUILD[i.k](g, i.c || COLORS[i.k], i.f, i);
      inside = null;
    }
    place(i, g);
    g.userData.item = i;
    stuff.add(g);
    live.push({ i, g });
  }
  if (sel && !items().includes(sel) && !edges().includes(sel)) select(null);
  else ring();
  chips();
  cull();
}
const outline = new THREE.BoxHelper(new THREE.Object3D(), '#ffffff');
outline.visible = false;
outline.material.depthTest = false;
outline.material.color.set('#ffb52e');
scene.add(outline);
let blocked = false;
function ring() {
  const o = node(sel || hover);
  outline.visible = !!o;
  if (o) {
    outline.setFromObject(o.g);
    outline.material.color.set(blocked ? '#ff4d3d' : '#ffb52e');
  }
  dirty = true;
}

// ---------- Collision (only while decorating) ----------
// Each object is treated as a box. "stop": it can't enter another box. "push": it shoves the others along.
const GHOST = new Set(['rug']);
const solids = () =>
  live.filter(({ i }) => !GHOST.has(i.k)).map(({ i, g }) => ({ i, g, b: new THREE.Box3().setFromObject(g).expandByScalar(-0.015) }));
let world = [],
  ignore = new Set();
const pair = (a, b) => [items().indexOf(a.i), items().indexOf(b.i)].sort((x, y) => x - y).join();
function startSolids() {
  world = solids();
  ignore = new Set();
  for (const a of world) for (const b of world) if (a !== b && a.b.intersectsBox(b.b)) ignore.add(pair(a, b));
}
function limits(o, axis) {
  const D = depthOf(CEIL.has(o.i.k) ? { l: 0 } : o.i, axis);
  return [D.c - D.h - 0.02, D.c + D.h + 0.02];
}
function shove(o, axis, by, push, deep = 0) {
  if (deep > 8 || (deep && (isWall(o.i) || CEIL.has(o.i.k)))) return false;
  const v = new THREE.Vector3();
  v[axis] = by;
  const nb = o.b.clone().translate(v),
    [lo, hi] = limits(o, axis);
  if ((by > 0 && nb.max[axis] > hi) || (by < 0 && nb.min[axis] < lo)) return false;
  for (const t of world)
    if (t !== o && nb.intersectsBox(t.b) && !ignore.has(pair(o, t))) {
      if (!push) return false;
      const need = by > 0 ? nb.max[axis] - t.b.min[axis] + 0.002 : nb.min[axis] - t.b.max[axis] - 0.002;
      if (!shove(t, axis, need, push, deep + 1)) return false;
    }
  o.b.copy(nb);
  o.g.position[axis] += by;
  const R = reach(o.i, axis === 'x' ? 'x' : 'z');
  o.i[axis === 'x' ? 'u' : 'v'] = (o.g.position[axis] - R.c) / R.h;
  return true;
}
function moveTo(i, x, z) {
  const o = world.find((t) => t.i === i),
    wall = isWall(i),
    go = { x: !wall || i.r % 2 === 0, z: !wall || i.r % 2 === 1 },
    to = { x, z };
  blocked = false;
  if (S.touch === 'free' || !o) {
    for (const [axis, k] of [
      ['x', 'u'],
      ['z', 'v'],
    ])
      if (go[axis]) {
        const R = reach(i, axis);
        i[k] = clamp((to[axis] - R.c) / R.h, -1, 1);
      }
    place(i, node(i).g);
    return;
  }
  for (const axis of ['x', 'z'])
    if (go[axis]) {
      let left = to[axis] - o.g.position[axis];
      const [lo, hi] = limits(o, axis);
      left = clamp(left, Math.min(0, lo - o.b.min[axis]), Math.max(0, hi - o.b.max[axis]));
      while (Math.abs(left) > 0.001) {
        const st = Math.sign(left) * Math.min(0.06, Math.abs(left));
        if (!shove(o, axis, st, S.touch === 'push')) {
          blocked = true;
          break;
        }
        left -= st;
      }
    }
}
function untangle() {
  // push everything apart until nothing overlaps, or there is no more space
  world = solids();
  ignore = new Set();
  const free = (o) => !isWall(o.i) && !CEIL.has(o.i.k);
  let left = 0;
  const nudge = (o, axis, by) => {
    const [lo, hi] = limits(o, axis),
      d = clamp(by, Math.min(0, lo - o.b.min[axis]), Math.max(0, hi - o.b.max[axis]));
    const v = new THREE.Vector3();
    v[axis] = d;
    o.b.translate(v);
    o.g.position[axis] += d;
    const R = reach(o.i, axis);
    o.i[axis === 'x' ? 'u' : 'v'] = (o.g.position[axis] - R.c) / R.h;
    return d;
  };
  for (let n = 0; n < 120; n++) {
    left = 0;
    for (let a = 0; a < world.length; a++)
      for (let b = a + 1; b < world.length; b++) {
        const p = world[a],
          q = world[b];
        if (!p.b.intersectsBox(q.b) || (!free(p) && !free(q))) continue;
        left++;
        const ox = Math.min(p.b.max.x, q.b.max.x) - Math.max(p.b.min.x, q.b.min.x),
          oz = Math.min(p.b.max.z, q.b.max.z) - Math.max(p.b.min.z, q.b.min.z);
        const axis = (n % 9 === 8) !== ox < oz ? 'x' : 'z',
          o = Math.min(axis === 'x' ? ox : oz, 0.2) + 0.004,
          s = Math.sign(p.g.position[axis] - q.g.position[axis]) || 1;
        if (free(p)) nudge(p, axis, (s * o) / (free(q) ? 2 : 1));
        if (free(q)) nudge(q, axis, (-s * o) / (free(p) ? 2 : 1));
      }
    if (!left) break;
  }
  return left;
}

// ---------- The character: a flat 256-pixel sprite standing in the 3D room ----------
// It is whoever you use in the app (character.js), or Neko if you pick her in Decorate.
const bitmap = document.createElement('canvas');
bitmap.width = bitmap.height = SIZE;
const bitmapPen = bitmap.getContext('2d');
const bitmapData = bitmapPen.createImageData(SIZE, SIZE);
const heroTex = new THREE.CanvasTexture(bitmap);
heroTex.colorSpace = THREE.SRGBColorSpace;
heroTex.anisotropy = 1;
heroTex.premultiplyAlpha = true;
const heroMat = new THREE.MeshBasicMaterial({ map: heroTex, alphaTest: 0.5, side: THREE.DoubleSide });
// Sharp pixels at any zoom: stay in the middle of each art pixel, blend only on its border.
heroMat.onBeforeCompile = (p) => {
  p.fragmentShader = p.fragmentShader.replace(
    '#include <map_fragment>',
    `
  vec2 tx = vMapUv * ${SIZE}.0, fw = max(fwidth(tx), vec2(1e-4)), md = floor(tx + .5);
  vec2 uvS = (md + clamp((tx - md) / fw, -.5, .5)) / ${SIZE}.0;
  vec4 sampledDiffuseColor = textureGrad(map, uvS, dFdx(vMapUv), dFdy(vMapUv)); sampledDiffuseColor.rgb /= max(sampledDiffuseColor.a, .01); diffuseColor *= sampledDiffuseColor;`,
  );
};
const heroMesh = new THREE.Mesh(planeGeo, heroMat);
heroMesh.castShadow = true;
heroMesh.visible = false;
scene.add(heroMesh);
let hero = null, // from character.js
  heroTurn = 0,
  shownFrame = null;
async function loadHero() {
  const turn = ++heroTurn;
  try {
    const now = await (await fetch('who')).json();
    const next = await loadCharacter(S.who === 'neko' ? { kind: 'neko' } : now);
    if (turn !== heroTurn) return next.drop();
    hero?.drop();
    hero = next;
    who = now;
    shownFrame = null;
  } catch (err) {
    console.warn('[nook] character:', err.message);
    if (turn === heroTurn && !hero) hero = await loadCharacter({ kind: 'neko' }); // a broken picture: still show somebody
  }
  if (S.sign.includes('{who}')) {
    buildShell();
    sync();
  }
  dirty = true;
}
// Pick the frame for this moment. While a mood is still being prepared, the last picture stays.
function stepHero() {
  if (!hero) return;
  const left = N.flip < 0,
    m = hero.mood(N.mood === 'walk' && left ? 'walk-left' : N.mood);
  if (!m.frames.length) return;
  let n = 0;
  if (!still) {
    let t = (N.t * 1000) % m.times.reduce((a, b) => a + b, 0);
    while (n < m.times.length - 1 && t >= m.times[n]) t -= m.times[n++];
  }
  if (m.frames[n] === shownFrame) return;
  const first = !shownFrame;
  shownFrame = m.frames[n];
  paintFrame(m, n, bitmapData);
  bitmapPen.putImageData(bitmapData, 0, 0);
  heroTex.needsUpdate = true;
  if (first) cull(); // from now on there is somebody to show
  dirty = true;
}
const N = { p: new THREE.Vector3(0.2, 0, 0.6), l: 0, go: null, then: null, mood: 'idle', flip: 1, t: 0, hop: null };
function setMood(m) {
  if (N.mood !== m) {
    N.mood = m;
    N.t = 0;
    dirty = true;
  }
}
// Now and then, while nothing happens, a mood your character has pictures for (like the buddy's idle moods).
const FIDGETS = ['yawn', 'grooming', 'lookaround', 'stare', 'plotting', 'tinkering', 'typing', 'reading', 'happy'];
const pause = () => 20 + Math.random() * 25; // seconds
let fidget = null; // { name, left }: left = seconds to go once it has started
let boredIn = pause();
function stepFidget(dt) {
  const quiet = hero && !still && !edit && dlg.hidden && !N.go && !N.hop && restMood() === 'idle';
  if (!quiet || (N.mood !== 'idle' && N.mood !== fidget?.name)) {
    if (fidget && N.mood === fidget.name) setMood(restMood());
    fidget = null;
    boredIn = pause();
    return;
  }
  if (!fidget) {
    if ((boredIn -= dt) > 0) return;
    const can = FIDGETS.filter((name) => hero.has(name));
    boredIn = pause();
    if (can.length) fidget = { name: can[Math.floor(Math.random() * can.length)], left: null };
  } else if (fidget.left === null) {
    const m = hero.mood(fidget.name); // get its pictures ready first, so it starts smoothly
    if (m.source) return;
    const once = m.times.reduce((a, b) => a + b, 0) / 1000;
    if (!once) return void (fidget = null);
    fidget.left = Math.min(12, once * Math.ceil(3 / once)); // whole rounds, at least 3 seconds
    setMood(fidget.name);
  } else if ((fidget.left -= dt) <= 0) {
    fidget = null;
    setMood(restMood());
  }
}
function walkTo(p, l, then) {
  if (still) {
    N.p.copy(p);
    N.l = l;
    N.p.y = l ? loftY() : 0;
    setMood('idle');
    then?.();
    dirty = true;
    return;
  }
  N.then = then;
  N.go = p.clone();
  if (l !== N.l) N.hop = { from: N.p.clone(), t: 0, l };
}
function visit(i) {
  if (i.e) return open(i);
  const o = node(i);
  if (!o) return;
  const f = turn(i.r),
    s = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), f),
    p = o.g.position.clone();
  p.addScaledVector(f, isWall(i) ? 0.75 : 0.8).addScaledVector(s, i.k === 'bed' ? 0 : dim.w > 3.3 ? 0.4 : 0.25);
  if (i.f === 'rest' && i.k !== 'chair') p.copy(o.g.position).addScaledVector(f, 0.05);
  fence(p, i.l);
  p.y = i.l ? loftY() : 0;
  say(null);
  walkTo(p, i.l, () => {
    setMood(FEATURES[i.f].mood);
    open(i);
  });
}
// The one word an object can say to the app. The app checks it against its own list.
async function open(i) {
  say(i);
  if (i.f === 'none') return;
  try {
    const r = await ask('open', { word: i.f });
    if (r.note) say(i, r.note);
  } catch (err) {
    say(i, 'That did not open: ' + err.message);
  }
}
function fence(p, l) {
  const Z = depthOf({ l }, 'z');
  p.x = Math.max(-dim.w / 2 + 0.3, Math.min(dim.w / 2 - 0.3, p.x));
  p.z = Math.max(Z.c - Z.h + 0.3, Math.min(Z.c + Z.h - 0.2, p.z));
}
function stepHeroWalk(dt) {
  const k = new THREE.Vector3((keys.right ? 1 : 0) - (keys.left ? 1 : 0), 0, (keys.down ? 1 : 0) - (keys.up ? 1 : 0));
  if (N.hop) {
    // jump between floors
    N.hop.t = Math.min(1, N.hop.t + dt * 1.6);
    const h = N.hop,
      y1 = h.l ? loftY() : 0;
    N.p.lerpVectors(h.from, N.go, h.t);
    N.p.y = h.from.y + (y1 - h.from.y) * h.t + Math.sin(h.t * Math.PI) * 0.9;
    if (h.t === 1) {
      N.l = h.l;
      N.p.y = y1;
      N.hop = null;
      near();
    }
    setMood('happy');
    dirty = true;
    return;
  }
  let dir = null;
  if (k.lengthSq()) {
    const a = controls.getAzimuthalAngle();
    dir = k.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    N.go = null;
    N.then = null;
    if (!dlg.hidden) say(null);
    N.p.addScaledVector(dir, dt * 2.6);
    fence(N.p, N.l);
  } else if (N.go) {
    dir = N.go.clone().sub(N.p);
    dir.y = 0;
    const far = dir.length(),
      s = dt * 2.6;
    if (far <= s) {
      N.p.copy(N.go);
      N.go = null;
      dir = null;
      setMood('idle');
      const t = N.then;
      N.then = null;
      t?.();
    } else N.p.addScaledVector(dir.normalize(), s);
  }
  if (dir) {
    setMood('walk');
    const side = dir.dot(new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion));
    if (Math.abs(side) > 0.1) N.flip = Math.sign(side);
    dirty = true;
    near();
  } else if (N.mood === 'walk') setMood(restMood());
}
// What the character does when nobody clicks: whatever the app is doing (window.nook.mood).
let doing = app.mood;
const restMood = () =>
  doing.state === 'thinking' || doing.state === 'talking' ? doing.state : doing.asleep ? 'sleep' : doing.music ? 'vibing' : 'idle';
window.nook = {
  character: () => loadHero(), // you changed the character, its colors or its pictures in the app
  mood(m) {
    doing = m;
    if (!edit && !N.go && !N.hop) setMood(restMood());
  },
};
let nearItem = null;
function near() {
  let best = null,
    bd = 1.35;
  for (const { i, g } of live)
    if (i.l === N.l && !CEIL.has(i.k)) {
      const d = Math.hypot(g.position.x - N.p.x, g.position.z - N.p.z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
  if (best !== nearItem) {
    nearItem = best;
    $('hint').textContent = best ? 'Press E: ' + label(best) : hintText();
  }
}
const nameOf = (i) => i.name || (i.e && EDGE_NAMES[i.k]) || NAMES[i.k];
const label = (i) => (i.f === 'none' ? nameOf(i) : FEATURES[i.f].n);

// ---------- Speech box and edit panel ----------
const dlg = $('say');
function iconCss(el, f) {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const x = c.getContext('2d');
  x.fillStyle = '#1e2f31';
  for (const [a, b] of bits(FEATURES[f].icon)) x.fillRect(a, b, 1, 1);
  el.replaceChildren(c);
}
let sayTimer = 0;
function say(i, note = '') {
  clearTimeout(sayTimer);
  dlg.hidden = !i || edit;
  if (dlg.hidden) return;
  $('sayName').textContent = label(i);
  $('sayText').textContent = NEKO[i.f];
  $('sayNote').textContent = note;
  iconCss($('sayIcon'), i.f);
  sayTimer = setTimeout(
    () => {
      say(null);
      if (!edit && !N.go && !N.hop) setMood(restMood());
    },
    note ? 12000 : 6000,
  );
}
let edit = false,
  sel = null,
  hover = null;
function select(i) {
  sel = i;
  blocked = false;
  $('pick').hidden = !!i;
  $('props').hidden = !i;
  if (i) {
    $('pName').textContent = nameOf(i) + (i.e ? ' (edge piece)' : '');
    $('pOpens').value = i.f;
    $('pSize').value = i.s;
    $('pLift').value = i.y || 0;
    $('pFloor').value = i.l;
    $('pHow').value = i.how || 'wall';
    document.querySelectorAll('#pColor button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.c === i.c));
    const file = i.k === 'import' || i.k === 'picture';
    $('pColorRow').hidden = file;
    $('pLiftRow').hidden = i.e;
    $('pFloorRow').hidden = i.e || CEIL.has(i.k);
    $('pHowRow').hidden = i.e || i.k !== 'picture';
    $('pInRow').hidden = !node(i)?.g.userData.screen;
    $('pAllRow').hidden = !i.e;
    $('pFlip').hidden = !i.e;
    $('pSwap').replaceChildren(
      new Option('Choose\u2026', ''),
      new Option('Upload an image or 3D model\u2026', 'up'),
      ...fileOptions(),
      ...Object.entries(i.e ? EDGE_NAMES : NAMES)
        .filter(([k]) => k !== 'picture' && k !== i.k)
        .map(([k, n]) => new Option(n, 'k:' + k)),
    );
    $('pIn').replaceChildren(
      new Option(i.img ? 'Change\u2026' : 'Choose\u2026', ''),
      new Option('Upload a picture, GIF or video\u2026', 'up'),
      ...fileOptions('img'),
      new Option('Back to the normal screen', 'none'),
    );
  }
  ring();
}
const fileOptions = (kind) => [
  ...Object.entries(SAMPLES).map(([id, [n]]) => new Option('Sample: ' + n, id)),
  ...[...library].filter(([, f]) => !kind || !f.type.startsWith('model/')).map(([id, f]) => new Option('Yours: ' + f.name, id)),
];
const hintText = () =>
  !edit
    ? 'Click an object to open it. Drag to move the nook.'
    : panning
      ? 'Drag to move the view. Scroll to zoom.'
      : view === 'front'
        ? 'Drag any object or edge piece. Right-drag moves the view.'
        : 'Drag objects to place them. Drag empty space to turn, right-drag to move the view.';
async function setEdit(on) {
  if (on === edit) return;
  if (!on) saveNow();
  const { side } = await ask('edit', { on }); // the app makes the window wider for the panel
  edit = on;
  sel = hover = null;
  panning = false;
  floors = 'both';
  view = 'front';
  document.body.classList.toggle('edit', on);
  document.body.classList.toggle('left', on && side === 'left');
  $('panel').hidden = !on;
  $('note').textContent = '';
  say(null);
  select(null);
  if (on) {
    N.go = N.then = null;
    if (!N.hop) setMood('idle');
  }
  setView('front');
}
function chips() {
  $('chips').replaceChildren(
    ...[...items(), ...edges()]
      .filter((i) => i.f !== 'none' && node(i))
      .map((i) => {
        const b = document.createElement('button'),
          t = document.createElement('small');
        t.textContent = FEATURES[i.f].n;
        b.append(nameOf(i), t);
        b.onclick = () => select(i);
        return b;
      }),
  );
}

// ---------- Views: front, isometric, top ----------
let view = 'front',
  floors = 'both',
  panning = false;
const grid = new THREE.Group();
scene.add(grid);
function cull() {
  // hide what is between you and the room
  const away = view !== 'front',
    p = camera.position;
  front.visible = rim.visible = !away;
  loft.visible = floors !== '0';
  const upOnly = floors === '1';
  for (const m of shell.children) {
    const n = m.userData.side;
    m.visible = !away || !((n === 'right' && p.x > dim.w / 2) || (n === 'left' && p.x < -dim.w / 2) || (n === 'back' && p.z < -dim.d / 2));
  }
  for (const { i, g } of live)
    g.visible = !(floors !== 'both' && !CEIL.has(i.k) && String(i.l) !== floors) && !(away && CEIL.has(i.k) && i !== sel && view === 'top');
  stage.classList.toggle('away', away);
  heroMesh.visible = !!shownFrame && (!away || (view !== 'top' && (floors === 'both' || String(N.l) === floors)));
  grid.visible = edit && away;
  grid.position.y = upOnly ? loftY() + 0.012 : 0.012;
}
function buildGrid() {
  grid.clear();
  const p = [],
    w = dim.w / 2,
    d = dim.d / 2;
  for (let x = -Math.floor(w * 4) / 4; x <= w; x += 0.25) p.push(x, 0, -d, x, 0, d);
  for (let z = -Math.floor(d * 4) / 4; z <= d; z += 0.25) p.push(-w, 0, z, w, 0, z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  grid.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#fff', transparent: true, opacity: 0.16 })));
}
function setView(v) {
  view = v;
  frame();
  buildGrid();
  cull();
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === v));
  $('floors').value = floors;
  $('panView').setAttribute('aria-pressed', panning);
  controls.mouseButtons.LEFT = panning ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  controls.touches.ONE = panning ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  $('hint').textContent = hintText();
  dirty = true;
}

// ---------- Mouse and touch ----------
const ray = new THREE.Raycaster(),
  ptr = new THREE.Vector2(),
  plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function aim(e) {
  const r = canvas.getBoundingClientRect();
  ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
  ray.setFromCamera(ptr, camera);
}
// In edit mode a click through a gap (between table legs, say) still finds the object around it.
function near3d(t) {
  if (!edit || t.i) return t;
  let best = null,
    bd = Infinity;
  const p = new THREE.Vector3(),
    b = new THREE.Box3();
  for (const { i, g } of live)
    if (g.visible && ray.ray.intersectBox(b.setFromObject(g), p)) {
      const d = p.distanceTo(ray.ray.origin);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
  return best ? { i: best, h: { point: ray.ray.intersectBox(b.setFromObject(node(best).g), p).clone() } } : t;
}
const shown = (o) => {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
};
function hit() {
  for (const h of ray.intersectObjects([stuff, shell, loft, front, rim], true)) {
    if (!shown(h.object)) continue;
    let o = h.object;
    while (o && !o.userData.item) o = o.parent;
    if (o) return { i: o.userData.item, h };
    if (h.object.userData.floor !== undefined) return { floor: h.object.userData.floor, h };
    if (view === 'front') return {};
  }
  return {};
}
let down = null,
  drag = null;
// Outside Decorate, dragging the nook moves its window. The app does the moving; we send how far.
let carry = null; // { x, y } where the press began, on the screen
const moves = [];
let sending = false;
async function sendMove(phase) {
  if (phase === 'drag' && moves.at(-1)?.phase === 'drag') moves.pop(); // only the newest place matters
  moves.push({ phase, dx: carry.dx, dy: carry.dy });
  if (sending) return;
  sending = true;
  while (moves.length) await ask('move', moves.shift()).catch(() => {});
  sending = false;
}
function carryFrom(el) {
  el.addEventListener(
    'pointerdown',
    (e) => {
      if (edit || e.button) return;
      carry = { x: e.screenX, y: e.screenY, dx: 0, dy: 0, on: false };
      el.setPointerCapture(e.pointerId);
    },
    true,
  );
  el.addEventListener('pointermove', (e) => {
    if (!carry) return;
    carry.dx = e.screenX - carry.x;
    carry.dy = e.screenY - carry.y;
    if (!carry.on) {
      if (Math.hypot(carry.dx, carry.dy) < 6) return;
      carry.on = true;
      sendMove('start');
    }
    sendMove('drag');
  });
  for (const t of ['pointerup', 'pointercancel'])
    el.addEventListener(t, () => {
      if (carry?.on) {
        moved = true;
        sendMove('end');
      }
      carry = null;
    });
}
let moved = false; // this press moved the window, so it isn't a click
carryFrom($('grab'));
carryFrom(canvas);
canvas.addEventListener(
  'pointerdown',
  (e) => {
    moved = false;
    aim(e);
    down = [e.clientX, e.clientY];
    const t = near3d(hit());
    if (edit && t.i && !panning && e.button === 0) {
      select(t.i);
      const g = node(t.i).g;
      drag = { i: t.i, before: JSON.stringify(S), moved: false, off: new THREE.Vector3() };
      if (t.i.e) plane.set(new THREE.Vector3(0, 0, 1), -g.position.z);
      else if (isWall(t.i)) {
        const n = turn(t.i.r);
        plane.setFromNormalAndCoplanarPoint(n, g.position);
      } else plane.set(new THREE.Vector3(0, 1, 0), -t.h.point.y);
      const p = new THREE.Vector3();
      if (ray.ray.intersectPlane(plane, p)) drag.off.copy(g.position).sub(p);
      startSolids();
      controls.enabled = false;
      canvas.setPointerCapture(e.pointerId);
    }
  },
  true,
);
canvas.addEventListener('pointermove', (e) => {
  aim(e);
  if (drag) {
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, p)) return;
    const i = drag.i;
    if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5 && !drag.moved) return;
    drag.moved = true;
    p.add(drag.off);
    if (i.e) {
      S.edgeOwn = true;
      i.x = clamp(p.x / (box.w / 2), -1.12, 1.12);
      i.y = clamp((p.y - box.y0) / (box.y1 - box.y0), -0.02, 1.05);
      seat(i, node(i).g);
    } else {
      const q = (v) => (S.snap ? Math.round(v * 4) / 4 : v);
      if (isWall(i)) {
        const base = (i.l ? loftY() : 0) + 1.75;
        i.y = clamp(q(p.y - base), -1.3, dim.h - base - 0.4);
        node(i).g.position.y = base + i.y;
        world
          .find((t) => t.i === i)
          ?.b.setFromObject(node(i).g)
          .expandByScalar(-0.015);
      }
      moveTo(i, q(p.x), q(p.z));
    }
    ring();
    return;
  }
  if (e.pointerType === 'mouse' && !e.buttons) {
    const t = hit().i || null,
      u = t && (edit || t.f !== 'none' || !t.e) ? t : null;
    if (u !== hover) {
      hover = u;
      canvas.style.cursor = panning ? 'move' : u ? 'pointer' : 'default';
      if (!nearItem) $('hint').textContent = u ? label(u) : hintText();
      ring();
    }
  }
});
canvas.addEventListener('pointerup', (e) => {
  controls.enabled = edit;
  if (drag) {
    blocked = false;
    if (drag.moved) {
      mark(drag.before);
      save();
    }
    drag = null;
    ring();
    return;
  }
  if (moved || !down || e.button || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  aim(e);
  const t = near3d(hit());
  if (edit) return panning || select(t.i || null);
  if (t.i) {
    if (!t.i.e || t.i.f !== 'none') visit(t.i);
  } else if (t.floor !== undefined) {
    const p = t.h.point.clone();
    fence(p, t.floor);
    p.y = t.floor ? loftY() : 0;
    say(null);
    walkTo(p, t.floor);
  }
});
canvas.addEventListener('pointercancel', () => {
  drag = down = null;
  controls.enabled = edit;
});
const keys = {},
  KEYS = { w: 'up', a: 'left', s: 'down', d: 'right', arrowup: 'up', arrowleft: 'left', arrowdown: 'down', arrowright: 'right' };
let onStage = true;
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase(),
    arrow = k.startsWith('arrow');
  if (KEYS[k] && !edit && onStage && (!arrow || document.activeElement === canvas)) {
    keys[KEYS[k]] = true;
    if (arrow) e.preventDefault();
  }
  if (edit && sel && arrow && onStage) {
    // nudge the selected object
    e.preventDefault();
    mark();
    const st = e.shiftKey ? 0.25 : 0.05,
      dx = k === 'arrowright' ? st : k === 'arrowleft' ? -st : 0,
      dy = k === 'arrowdown' ? st : k === 'arrowup' ? -st : 0,
      g = node(sel).g;
    if (sel.e) {
      S.edgeOwn = true;
      sel.x += dx / (box.w / 2);
      sel.y -= dy / (box.y1 - box.y0);
      seat(sel, g);
    } else {
      startSolids();
      moveTo(sel, g.position.x + dx, g.position.z + dy);
    }
    ring();
    save();
  }
  if (edit && sel && k === 'delete') change((i) => drop(i));
  if (k === 'e' && nearItem && !edit && onStage) visit(nearItem);
  if (k === 'escape') {
    if (sel) select(null);
    else say(null);
  }
});
addEventListener('keyup', (e) => {
  delete keys[KEYS[e.key.toLowerCase()]];
});
addEventListener('blur', () => {
  for (const k in keys) delete keys[k];
});

// ---------- Camera and size ----------
let homeView = true,
  base = 20;
const look = { x: 0, y: 0, tx: 0, ty: 0 },
  tanF = () => Math.tan((camera.fov * Math.PI) / 360);
const AIR = 1.14; // clear space around the nook, for the glow and pieces that hang past the frame
let asked = 0;
function fitWindow() {
  // tell the app how wide the window must be for this frame
  const H = box.y1 - box.y0,
    ratio = (box.w + H * (AIR - 1)) / (H * AIR);
  if (Math.abs(ratio - asked) < 0.001) return;
  asked = ratio;
  ask('fit', { ratio }).catch(() => {});
}
function frame() {
  const H = box.y1 - box.y0,
    away = view !== 'front';
  homeView = false;
  camera.clearViewOffset();
  camera.fov = away ? 9 : 32;
  camera.updateProjectionMatrix();
  controls.enabled = edit;
  Object.assign(controls, {
    minAzimuthAngle: -Infinity,
    maxAzimuthAngle: Infinity,
    minPolarAngle: 0.01,
    maxPolarAngle: 3,
    minDistance: 0,
    maxDistance: Infinity,
  });
  if (away) {
    const top = view === 'top',
      cy = floors === '1' ? loftY() + 0.9 : floors === '0' ? 1 : dim.h * 0.46,
      a = camera.aspect,
      wide = top ? dim.w : (dim.w + dim.d) * 0.707,
      tall = top ? dim.d : (dim.w + dim.d) * 0.41 + (floors === 'both' ? dim.h : 2.6) * 0.82,
      dist = (Math.max(tall / 2, wide / 2 / a) * 1.14) / tanF();
    controls.target.set(0, cy, 0);
    camera.position
      .copy(controls.target)
      .add(new THREE.Vector3(top ? 0 : 1, top ? 60 : 0.816, top ? 0.06 : 1).normalize().multiplyScalar(dist));
    Object.assign(controls, { maxPolarAngle: 1.5, minDistance: dist * 0.25, maxDistance: dist * 1.5 });
    controls.update();
  } else {
    base = Math.max((H * AIR) / 2, (box.w + H * (AIR - 1)) / 2 / camera.aspect) / tanF() + dim.d / 2 + 0.22;
    controls.target.set(0, (box.y0 + box.y1) / 2, 0);
    camera.position.copy(controls.target).add(new THREE.Vector3(0, 0, base));
    Object.assign(controls, {
      minAzimuthAngle: -0.6,
      maxAzimuthAngle: 0.6,
      minPolarAngle: 1.2,
      maxPolarAngle: 1.8,
      minDistance: base * 0.35,
      maxDistance: base,
    });
    controls.update();
    homeView = !edit;
  }
  const u = stage.clientHeight / 2 / tanF() / (base - dim.d / 2 - 0.22),
    o = $('slot').style;
  o.width = box.w * u + 'px';
  o.height = H * u + 'px';
  o.setProperty('--air', ((H * (AIR - 1)) / 2) * u - 4 + 'px');
  $('slot').hidden = away;
  $('center').hidden = true;
  look.x = look.y = 0;
  dirty = true;
}
// The window trick: your eye moves, the frame stays still, and the room behind it shifts.
function lookIn() {
  look.x += (look.tx - look.x) * 0.16;
  look.y += (look.ty - look.y) * 0.16;
  if (Math.abs(look.tx - look.x) + Math.abs(look.ty - look.y) < 0.004 && !dirty) return;
  const w = stage.clientWidth,
    h = stage.clientHeight,
    u = h / 2 / tanF() / (base - dim.d / 2 - 0.22);
  camera.position.set(look.x, controls.target.y + look.y, base);
  camera.quaternion.identity();
  camera.setViewOffset(w, h, -look.x * u, look.y * u, w, h);
  camera.updateMatrixWorld();
  dirty = true;
}
addEventListener('pointermove', (e) => {
  if (still || e.pointerType !== 'mouse') return;
  const r = stage.getBoundingClientRect();
  look.tx = clamp(((e.clientX - r.left - r.width / 2) / innerWidth) * 2, -1, 1) * 1.9;
  look.ty = -clamp(((e.clientY - r.top - r.height / 2) / innerHeight) * 2, -1, 1) * 1;
});
let lastA = 0;
function resize() {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(S.px ? 1 : Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h);
  canvas.style.imageRendering = S.px ? 'pixelated' : 'auto';
  frame();
  cull();
}
const sizer = new ResizeObserver(resize);
sizer.observe(stage);

// ---------- Controls around the stage ----------
const PICKS = {
  fShape: ['shape', SHAPES],
  fDeco: ['deco', DECOS],
  fBase: ['base', BASES],
  fInside: ['inside', Object.fromEntries(Object.entries(LOOKS).map(([k, v]) => [k, v.n]))],
};
const DOTS = { fColor: ['frame', FRAMES_C], fTrim: ['trim', TRIMS_C] };
function backdrop() {
  $('slot').style.background = S.see ? 'none' : '';
  $('slot').style.setProperty('--glow', LOOKS[S.inside].lamp);
}
function sync() {
  $('fPaperOn').value = S.paperOn;
  $('fPaperFit').value = S.paperFit;
  $('fSee').checked = S.see;
  $('touch').value = S.touch;
  $('snap').checked = S.snap;
  $('fSkin').options[0].textContent = S.skin ? 'Your frame picture' : 'Built by the settings above';
  $('fPaper').options[0].textContent = S.paper ? 'On: ' + (assets.get(S.paper)?.name || 'missing file') : 'None';
  $('paperMore').hidden = !S.paper;
  backdrop();
  document.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.preset === S.preset));
  for (const id in PICKS) $(id).value = S[PICKS[id][0]];
  for (const id in DOTS) {
    $(id)
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', b.dataset.c === S[DOTS[id][0]]));
    $(id + 'Any').value = S[DOTS[id][0]];
  }
  if (document.activeElement !== $('fSign')) $('fSign').value = signText();
  $('fWho').value = S.who;
  $('size').value = S.size;
  $('px').checked = S.px;
  $('fMotion').value = S.motion;
  $('motionNote').hidden = !(S.motion === 'windows' && calm.matches);
  $('undo').disabled = !undo.length;
}
function home() {
  N.go = N.then = N.hop = null;
  N.l = 0;
  N.p.set(0, 0, 0.9);
  setMood('idle');
  hover = nearItem = null;
  $('hint').textContent = hintText();
  say(null);
}
function rebuild(keepView) {
  buildShell();
  buildStuff();
  buildGrid();
  sync();
  fitWindow();
  fence(N.p, N.l);
  N.p.y = N.l ? loftY() : 0;
  if (!keepView) frame();
  dirty = true;
  save();
}
// Change the window edge. A new inside also sends the character back to the front.
function design(o, preset = '') {
  const inside = o.inside && o.inside !== S.inside;
  Object.assign(S, o, { preset });
  if (o.deco || o.inside) S.edgeOwn = false;
  if (sel?.e) select(null);
  if (inside) {
    sel = null;
    home();
    select(null);
  }
  rebuild(true);
  if (o.sign !== undefined || o.shape) {
    frame();
    cull();
  }
}
document.querySelectorAll('[data-preset]').forEach((b) =>
  b.addEventListener('click', () => {
    mark();
    design({ ...PRESETS[b.dataset.preset], skin: '', paper: '', see: false }, b.dataset.preset);
    wantAll().then(() => rebuild(true));
  }),
);
for (const id in PICKS) {
  const [k, o] = PICKS[id];
  $(id).append(...Object.entries(o).map(([v, n]) => new Option(n, v)));
  $(id).addEventListener('change', (e) => {
    mark();
    design({ [k]: e.target.value });
  });
}
for (const id in DOTS) {
  const [k, o] = DOTS[id];
  $(id).append(
    ...Object.entries(o).map(([c, n]) => {
      const b = document.createElement('button');
      b.dataset.c = c;
      b.style.background = c;
      b.setAttribute('aria-label', n);
      b.title = n;
      b.onclick = () => {
        mark();
        design({ [k]: c });
      };
      return b;
    }),
  );
  $(id + 'Any').addEventListener('change', (e) => {
    mark();
    design({ [k]: e.target.value });
  });
}
let typing = 0;
$('fSign').addEventListener('focus', () => {
  typing = 0;
});
$('fSign').addEventListener('input', (e) => {
  if (!typing++) mark();
  design({ sign: e.target.value.trim().slice(0, 22) });
});
$('fWho').addEventListener('change', (e) => {
  mark();
  S.who = e.target.value;
  save();
  loadHero();
});
$('size').addEventListener('pointerdown', () => mark());
$('size').addEventListener('input', (e) => {
  S.size = +e.target.value;
  rebuild();
});
// Build the room again, so pieces that moved go back to where they belong.
function motionChanged() {
  readMotion();
  controls.enableDamping = !still;
  buildShell();
  buildStuff();
  sync();
  dirty = true;
}
$('fMotion').addEventListener('change', (e) => {
  mark();
  S.motion = e.target.value;
  motionChanged();
  save();
});
calm.addEventListener('change', motionChanged);
$('px').addEventListener('change', (e) => {
  S.px = e.target.checked;
  resize();
  save();
});
$('decorate').addEventListener('click', () => setEdit(true));
$('done').addEventListener('click', () => setEdit(false));
$('hide').addEventListener('click', async () => {
  await saveNow();
  ask('hide');
});
$('openTemplates').addEventListener('click', () =>
  ask('templates').catch((err) => {
    $('note').textContent = 'Could not open the templates: ' + err.message;
  }),
);
$('openFolder').addEventListener('click', () => ask('folder').catch(() => {}));
Object.assign($('tall'), { min: app.limits.min, max: app.limits.max, value: app.height });
$('tall').addEventListener('change', (e) => ask('size', { height: +e.target.value }));
addEventListener(
  'wheel',
  (e) => {
    // Ctrl + wheel: bigger or smaller, like the floating buddy
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (edit) return;
    const t = $('tall');
    t.value = +t.value - Math.sign(e.deltaY) * 40;
    ask('size', { height: +t.value });
  },
  { passive: false },
);
$('undo').addEventListener('click', () => {
  const u = undo.pop();
  if (!u) return;
  const was = S.inside,
    lived = S.who;
  S = { ...JSON.parse(u), px: S.px };
  if (lived !== S.who) loadHero();
  sel = null;
  select(null);
  if (was !== S.inside) home();
  rebuild(true);
  wantAll().then(() => rebuild(true));
});
$('reset').addEventListener('click', () => {
  mark();
  S.rooms[roomKey()] = defaults();
  S.edgeOwn = false;
  select(null);
  rebuild(true);
});
$('pOpens').append(...Object.entries(FEATURES).map(([k, f]) => new Option(f.n, k)));
$('add').append(
  ...Object.entries(NAMES)
    .filter(([k]) => k !== 'picture')
    .map(([k, n]) => new Option(n, k)),
);
$('addEdge').append(...Object.entries(EDGE_NAMES).map(([k, n]) => new Option(n, k)));
$('pColor').append(
  ...SWATCHES.map((c, n) => {
    const b = document.createElement('button');
    b.dataset.c = c;
    b.style.background = c;
    b.setAttribute('aria-label', 'Color ' + ['red', 'amber', 'green', 'teal', 'blue', 'pink', 'cream', 'charcoal'][n]);
    b.onclick = () =>
      change((i) => {
        i.c = c;
      });
    return b;
  }),
);
function change(fn) {
  if (!sel) return;
  mark();
  const keep = sel;
  if (sel.e) S.edgeOwn = true;
  fn(sel);
  buildStuff();
  buildRim();
  select(items().includes(keep) || edges().includes(keep) ? keep : null);
  save();
}
const drop = (i) => {
  const l = i.e ? S.edge : items();
  l.splice(l.indexOf(i), 1);
};
$('pOpens').addEventListener('change', (e) =>
  change((i) => {
    i.f = e.target.value;
  }),
);
let sliding = 0;
for (const [id, k] of [
  ['pSize', 's'],
  ['pLift', 'y'],
]) {
  $(id).addEventListener('pointerdown', () => {
    sliding = 0;
  });
  $(id).addEventListener('input', (e) => {
    if (!sel) return;
    if (!sliding++) mark();
    sel[k] = +e.target.value;
    if (sel.e) {
      S.edgeOwn = true;
      seat(sel, node(sel).g);
    } else place(sel, node(sel).g);
    ring();
    save();
  });
  $(id).addEventListener('change', () => {
    sliding = 0;
  });
}
$('pFloor').addEventListener('change', (e) =>
  change((i) => {
    i.l = +e.target.value;
  }),
);
$('pHow').addEventListener('change', (e) =>
  change((i) => {
    i.how = e.target.value;
    i.y = 0;
    if (i.how === 'wall') i.r = 0;
  }),
);
$('pTurn').addEventListener('click', () =>
  change((i) => {
    if (i.e) i.r = (i.r - 15) % 360;
    else i.r = isWall(i) ? ({ 0: 1, 1: 3, 3: 0 }[i.r] ?? 0) : (i.r + 0.5) % 4;
  }),
);
$('pFlip').addEventListener('click', () =>
  change((i) => {
    i.flip = i.flip ? 0 : 1;
  }),
);
$('pDel').addEventListener('click', () => change(drop));
$('pCopy').addEventListener('click', () => {
  if (!sel) return;
  mark();
  const n = structuredClone(sel);
  if (n.e) {
    S.edgeOwn = true;
    n.y = clamp(n.y - 0.06, 0, 1);
    S.edge.push(n);
  } else {
    n.u = clamp(n.u + (n.u > 0 ? -0.3 : 0.3), -1, 1);
    items().push(n);
  }
  buildStuff();
  buildRim();
  select(n);
  save();
});
function addItem(i) {
  mark();
  const n = { u: 0, v: 0.6, r: 0, l: 0, s: 1, ...i };
  items().push(n);
  buildStuff();
  select(n);
  save();
}
function addEdge(i) {
  mark();
  S.edgeOwn = true;
  const n = { e: 1, x: 0, y: 0.97, r: 0, s: 1, f: 'none', ...i };
  S.edge.push(n);
  if (view !== 'front') setView('front');
  buildRim();
  select(n);
  save();
}
$('add').addEventListener('change', (e) => {
  const k = e.target.value;
  e.target.value = '';
  if (k) addItem({ k, f: 'none' });
});
$('addEdge').addEventListener('change', (e) => {
  const k = e.target.value;
  e.target.value = '';
  if (k) addEdge({ k });
});

// One file button serves every place a file can go
let goesTo = 'add';
const kindOf = (id) => (assets.get(id).kind === 'glb' ? 'import' : 'picture');
function useFile(to, id) {
  const a = assets.get(id),
    name = a.name.replace(/\.[^.]+$/, '').slice(0, 32),
    k = kindOf(id);
  if (to === 'add') return addItem({ k, id, f: 'none', name, ...(k === 'picture' ? { how: 'wall', u: 0, v: -1, l: 0 } : {}) });
  if (to === 'edge') return addEdge({ k, id, name });
  if (to === 'swap')
    return change((i) => {
      const was = i.k,
        all = i.e && $('pAll').checked ? S.edge.filter((q) => q.k === was) : [i];
      for (const q of all) {
        Object.assign(q, { k, id, name });
        delete q.img;
        if (!q.e && k === 'picture') q.how = isWall({ k: was }) ? 'wall' : 'stand';
      }
    });
  if (a.kind === 'glb') throw new Error('this spot needs a picture, GIF or video');
  if (to === 'in')
    return change((i) => {
      i.img = id;
    });
  mark();
  if (to === 'paper') design({ paper: id }, S.preset);
  if (to === 'skin') design({ skin: id }, S.preset);
}
async function pickFile(to, v) {
  if (v === 'up') {
    goesTo = to;
    $('file').accept =
      to === 'in' || to === 'paper'
        ? 'image/*,video/webm,video/mp4'
        : to === 'skin'
          ? 'image/*'
          : 'image/*,video/webm,video/mp4,.glb,.gltf';
    $('file').click();
    return;
  }
  try {
    await want(v);
    useFile(to, v);
    $('note').textContent = '';
  } catch (err) {
    $('note').textContent = 'Could not use that file: ' + err.message;
  }
}
$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  $('note').textContent = 'Opening ' + f.name + '\u2026';
  try {
    if (f.size > 64e6) throw new Error('it is bigger than 64 MB');
    const test = 'new';
    await addAsset(f, f.name, test); // can it be shown? only then save it
    const { id } = await ask('file?name=' + encodeURIComponent(f.name), await f.arrayBuffer());
    assets.set(id, assets.get(test));
    assets.delete(test);
    library.set(id, { name: f.name, type: f.type || 'model/' });
    useFile(goesTo, id);
    menus();
    $('note').textContent = 'Added ' + f.name + '.';
  } catch (err) {
    $('note').textContent = 'Could not open that file: ' + err.message;
  }
});
function menus() {
  const up = (t) => new Option(t, 'up');
  $('addFile').replaceChildren(new Option('Add your file\u2026', ''), up('Upload an image, GIF, video or .glb\u2026'), ...fileOptions());
  $('addEdgeFile').replaceChildren(
    new Option('Add your file to the edge\u2026', ''),
    up('Upload an image, GIF, video or .glb\u2026'),
    ...fileOptions(),
  );
  $('fPaper').replaceChildren(
    new Option('None', ''),
    up('Upload a picture, GIF or video\u2026'),
    ...fileOptions('img'),
    new Option('Remove wallpaper', 'none'),
  );
  $('fSkin').replaceChildren(new Option('', ''), up('Upload your own frame picture\u2026'), new Option('Remove it', 'none'));
}
for (const [id, to] of [
  ['addFile', 'add'],
  ['addEdgeFile', 'edge'],
  ['fPaper', 'paper'],
  ['fSkin', 'skin'],
  ['pSwap', 'swap'],
  ['pIn', 'in'],
])
  $(id).addEventListener('change', (e) => {
    const v = e.target.value;
    e.target.value = '';
    if (!v) return;
    if (v === 'none') {
      if (to === 'in')
        return change((i) => {
          delete i.img;
        });
      mark();
      return design({ [to]: '' }, S.preset);
    }
    if (v.startsWith('k:'))
      return change((i) => {
        const was = i.k,
          k = v.slice(2);
        for (const q of i.e && $('pAll').checked ? S.edge.filter((q) => q.k === was) : [i]) {
          q.k = k;
          delete q.id;
          delete q.name;
          delete q.c;
          delete q.img;
          if (!q.e && WALL.has(k) && q.r % 1) q.r = 0;
          if (!q.e && WALL.has(k) && q.r === 2) q.r = 0;
        }
      });
    pickFile(to, v);
  });
for (const [id, k] of [
  ['fPaperOn', 'paperOn'],
  ['fPaperFit', 'paperFit'],
])
  $(id).addEventListener('change', (e) => {
    mark();
    design({ [k]: e.target.value }, S.preset);
  });
$('fSee').addEventListener('change', (e) => {
  mark();
  design({ see: e.target.checked }, S.preset);
});
$('touch').addEventListener('change', (e) => {
  S.touch = e.target.value;
  save();
});
$('snap').addEventListener('change', (e) => {
  S.snap = e.target.checked;
  save();
});
$('apart').addEventListener('click', () => {
  mark();
  const n = untangle();
  save();
  buildStuff();
  $('note').textContent = n ? 'Moved what I could. ' + n + ' still touch, so the room is too full.' : 'Nothing overlaps now.';
});
document.querySelectorAll('[data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.view !== 'front' && sel?.e) select(null);
    setView(b.dataset.view);
  }),
);
$('panView').addEventListener('click', () => {
  panning = !panning;
  const c = camera.position.clone(),
    t = controls.target.clone(),
    v = view;
  $('panView').setAttribute('aria-pressed', panning);
  controls.mouseButtons.LEFT = panning ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  controls.touches.ONE = panning ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  $('hint').textContent = hintText();
});
$('floors').addEventListener('change', (e) => {
  floors = e.target.value;
  if (floors !== 'both' && view === 'front') view = 'iso';
  setView(view);
});
$('center').addEventListener('click', () => {
  frame();
  cull();
});

// ---------- Draw loop: 30 frames a second, and only while the room is on screen ----------
let dirty = true,
  last = 0,
  acc = 0;
const seen = new IntersectionObserver(([e]) => {
  onStage = e.isIntersecting;
  if (!onStage) for (const k in keys) delete keys[k];
});
seen.observe(stage);
controls.addEventListener('change', () => {
  dirty = true;
  if (homeView) {
    homeView = false;
    camera.clearViewOffset();
  }
  $('center').hidden = false;
  $('slot').hidden = true;
  if (view !== 'front') cull();
});
function draw() {
  if (hero) {
    const walking = N.mood === 'walk',
      k = hero.scale,
      flip = hero.mirror(walking && N.flip < 0 ? 'walk-left' : N.mood, N.flip < 0) ? -1 : 1,
      hop = walking && !still && !hero.walks('walk') ? Math.abs(Math.sin(N.t * 9)) * 0.12 : 0; // no walk pictures: little hops
    heroMesh.scale.set(k * flip, k, 1);
    heroMesh.rotation.y = homeView ? 0 : controls.getAzimuthalAngle();
    heroMesh.position.set(N.p.x, N.p.y - hero.foot * k + hop, N.p.z);
    heroMesh.translateX(hero.middle * k * flip);
  }
  renderer.render(scene, camera);
}
let usedNow = new Set();
setInterval(() => {
  usedNow = usedFiles();
}, 700);
let roomMoved = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  acc += dt;
  if (acc < 1 / 32 || !onStage) return;
  const t = acc;
  acc = 0;
  N.t += t;
  stepHeroWalk(t);
  for (const id of usedNow) assets.get(id)?.step?.(now);
  if (homeView) lookIn();
  else controls.update();
  if (!still)
    for (const { g } of live)
      if (g.userData.spin && (g.userData.spinY || doing.music)) {
        g.userData.spin.rotation.y += t * (g.userData.spinY ? 1 : 3);
        dirty = true;
      }
  stepFidget(t);
  stepHero();
  // The room's own movement: 12 pictures a second are enough, and easy on the graphics chip.
  if (lively && now - roomMoved > 80) {
    roomMoved = now;
    for (const { userData } of [loft, ...live.map((e) => e.g)])
      if (userData.moves) {
        for (const move of userData.moves) move(now / 1000);
        dirty = true;
      }
  }
  if (dirty) {
    dirty = false;
    draw();
  }
}
menus();
home();
setMood(restMood());
buildShell();
buildStuff();
buildGrid();
sync();
fitWindow();
resize();
$('load').remove();
$('center').hidden = true;
wantAll().then(() => {
  menus();
  rebuild(true);
});
document.fonts?.load('64px "Jersey 10"').then(() => {
  front.traverse((o) => {
    if (o.userData.own) o.geometry.dispose();
  });
  front.clear();
  buildFront();
  dirty = true;
});
loadHero();
requestAnimationFrame(tick);
Object.assign(window.nook, {
  walker: N,
  who: () => who,
  picture: () => (shownFrame ? bitmap : null),
  items,
  visit,
  select,
  setView,
  setEdit,
  live: () => live,
  bored: () => (boredIn = 0),
}); // for the tests
