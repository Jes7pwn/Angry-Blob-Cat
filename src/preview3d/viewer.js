// preview3d/viewer.js
// ------------------------------------------------------------
// 🧊 The inside of a 3D preview window (runs in a sandboxed page,
// no Node.js, no internet). src/preview3d.js opens the window and calls:
//
//   window.preview.runScene({ code, title, background })   model-written three.js
//   window.preview.openUrl({ url, name, title, saveUrl })  a 3D file you allowed
//                                    (saveUrl: 💾 sends moved objects back, e.g. to Blender)
//   window.preview.errors()                                errors thrown since
//
// Scene code is the BODY of an async function. It gets these ready-made:
//
//   THREE      the whole three.js library
//   scene      add your meshes here (lights + floor grid are already there)
//   camera     a PerspectiveCamera (auto-fitted if you don't move it)
//   renderer   the WebGLRenderer (don't make another one)
//   controls   OrbitControls (mouse spin / pan / zoom)
//   addons     { OrbitControls, GLTFLoader, RoundedBoxGeometry, ConvexGeometry,
//                ParametricGeometry, TeapotGeometry, SimplexNoise, ImprovedNoise,
//                BufferGeometryUtils, RoomEnvironment }
//   onFrame    onFrame((time, delta) => { ... })  runs every frame (animation)
//   fit        fit()  points the camera at everything again
// ------------------------------------------------------------

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { ParametricGeometry } from 'three/addons/geometries/ParametricGeometry.js';
import { TeapotGeometry } from 'three/addons/geometries/TeapotGeometry.js';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

const addons = {
  OrbitControls, GLTFLoader, RoundedBoxGeometry, ConvexGeometry, ParametricGeometry,
  TeapotGeometry, SimplexNoise, ImprovedNoise, BufferGeometryUtils, RoomEnvironment
};

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const DARK = new THREE.Color('#15161c');
const LIGHT = new THREE.Color('#e9eaf0');

// ---------- Renderer, camera, controls, default lights ----------
let renderer;
try {
  // Ask for the built-in graphics unless you picked NVIDIA in Settings (?gpu=nvidia).
  const gpu = new URLSearchParams(location.search).get('gpu');
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true, // keep pixels for 📷 Save
    powerPreference: gpu === 'nvidia' ? 'high-performance' : 'low-power'
  });
} catch (err) {
  // No 3D graphics (graphics driver crashed or turned off): say so clearly, then stop here.
  const why = `This PC could not start 3D graphics (WebGL) for the preview window (${err?.message || err})`;
  $('error').textContent = '⚠️ ' + why;
  $('error').hidden = false;
  const fail = async () => ({ ok: false, error: why });
  window.preview = { ready: true, runScene: fail, openUrl: fail, errors: () => [why], code: () => '' };
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
stage.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 2000);
const START = new THREE.Vector3(4, 3, 6);
camera.position.copy(START);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

// Soft "studio" reflections, so shiny/metal materials don't look black.
const pmrem = new THREE.PMREMGenerator(renderer);
const studio = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// Everything we add ourselves; the rest of the scene is "content".
const builtins = new Set();
const hemi = new THREE.HemisphereLight(0xffffff, 0x444455, 1.2);
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(5, 10, 7);
const grid = new THREE.GridHelper(10, 20, 0x666a80, 0x33354a);
grid.material.transparent = true;
grid.material.opacity = 0.6;

let dark = true;
let customBackground = false;
let mixers = [];
let frameFns = [];
let errors = [];
let lastCode = '';

function resetScene() {
  for (const child of [...scene.children]) scene.remove(child);
  for (const o of [hemi, sun, grid]) { scene.add(o); builtins.add(o); }
  scene.environment = studio;
  scene.background = dark ? DARK : LIGHT;
  scene.fog = null;
  customBackground = false;
  grid.visible = $('btnGrid').classList.contains('on');
  grid.scale.setScalar(1);
  grid.position.set(0, 0, 0);
  camera.position.copy(START);
  camera.near = 0.01; camera.far = 2000; camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0);
  controls.autoRotate = $('btnSpin').classList.contains('on');
  mixers = [];
  frameFns = [];
  errors = [];
  hideError();
  select(null);
  undoStack.length = 0;
  changed.clear();
  setDirty(false);
}

// ---------- Errors (shown in the window AND sent back to the model) ----------
function errorText(err) {
  const msg = err?.message || String(err);
  // new Function adds 2 lines before the code, so line N in the stack is line N-2 of the scene code.
  const m = String(err?.stack || '').match(/<anonymous>:(\d+):(\d+)/);
  return m ? `${msg} (scene code line ${Math.max(1, Number(m[1]) - 2)})` : msg;
}
function addError(err) {
  const text = errorText(err);
  if (!errors.includes(text)) errors.push(text);
  $('error').textContent = '⚠️ ' + errors.join('\n');
  $('error').hidden = false;
  return text;
}
function hideError() { $('error').hidden = true; $('error').textContent = ''; }
window.addEventListener('error', (e) => addError(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => addError(e.reason));

// ---------- Camera fitting and stats ----------
function contentBox() {
  const box = new THREE.Box3();
  for (const child of scene.children) {
    if (builtins.has(child) || child.isLight || child.isCamera) continue;
    box.expandByObject(child);
  }
  return box;
}

// Visit only the content (not the grid, lights or the move arrows).
function contentTraverse(fn) {
  for (const child of scene.children) if (!builtins.has(child)) child.traverse(fn);
}

function fit() {
  const box = contentBox();
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1e-3);
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  camera.position.copy(center).add(new THREE.Vector3(1, 0.7, 1.2).normalize().multiplyScalar(dist));
  camera.near = dist / 1000; camera.far = dist * 100; camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
  const span = Math.max(size.x, size.z, size.y * 0.5, 1e-3) * 2;
  grid.scale.setScalar(span / 10);
  grid.position.set(center.x, box.min.y, center.z);
}

function stats() {
  let meshes = 0; let tris = 0; let points = 0;
  contentTraverse((o) => {
    if (o.isMesh && o.geometry) {
      meshes++;
      const g = o.geometry;
      tris += (g.index ? g.index.count : g.attributes.position?.count || 0) / 3 * (o.isInstancedMesh ? o.count : 1);
    } else if (o.isPoints && o.geometry) points += o.geometry.attributes.position?.count || 0;
  });
  const parts = [`${meshes} mesh${meshes === 1 ? '' : 'es'}`, `${Math.round(tris).toLocaleString()} triangles`];
  if (points) parts.push(`${points.toLocaleString()} points`);
  const text = parts.join(', ');
  $('stats').textContent = text;
  return text;
}

// Which chip is really drawing ("AMD Radeon(TM) Graphics", "NVIDIA GeForce...", "SwiftShader" = CPU).
function gpuName() {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    // "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "AMD Radeon(TM) Graphics"
    const parts = raw.replace(/^ANGLE \(/, '').replace(/\)$/, '').split(', ');
    const name = (parts[1] || parts[0]).replace(/ \(0x[0-9a-f]+\)/i, '').replace(/ (Direct3D|D3D|OpenGL|Vulkan).*$/i, '').trim();
    return /swiftshader/i.test(raw) ? 'CPU (SwiftShader)' : name;
  } catch { return ''; }
}
const GPU_NAME = gpuName();
$('gpu').textContent = GPU_NAME ? `🎮 ${GPU_NAME}` : '';

function setTitle(t) { $('title').textContent = t; document.title = t; }

// ---------- 1. Model-written scene code ----------
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runScene({ code, title, background }) {
  resetScene();
  setTitle(title || '3D preview');
  lastCode = code;
  $('code').textContent = code;
  if (background) { try { scene.background = new THREE.Color(background); customBackground = true; } catch { /* keep default */ } }
  const before = camera.position.clone();
  try {
    const fn = new AsyncFunction('THREE', 'scene', 'camera', 'renderer', 'controls', 'addons', 'onFrame', 'fit', code);
    await fn(THREE, scene, camera, renderer, controls, addons, (f) => { if (typeof f === 'function') frameFns.push(f); }, fit);
  } catch (err) {
    return { ok: false, error: addError(err) };
  }
  if (scene.background !== DARK && scene.background !== LIGHT) customBackground = true;
  if (camera.position.equals(before)) fit();   // the code didn't place the camera: we do
  return { ok: true, info: stats(), gpu: GPU_NAME };
}

// ---------- 2. 3D files ----------
const extOf = (name) => (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';

function playAnimations(root, clips) {
  if (!clips?.length) return '';
  const mixer = new THREE.AnimationMixer(root);
  for (const clip of clips) mixer.clipAction(clip).play();
  mixers.push(mixer);
  return `, ${clips.length} animation${clips.length === 1 ? '' : 's'} playing`;
}

function meshFromGeometry(geometry, asPoints) {
  if (!geometry.attributes.normal && !asPoints) geometry.computeVertexNormals();
  const colors = !!geometry.attributes.color;
  if (asPoints) return new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.01, vertexColors: colors, sizeAttenuation: true }));
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colors ? 0xffffff : 0xb8bccc, vertexColors: colors, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide }));
}

// `base` is the folder URL, so a .gltf/.obj can find textures next to it.
async function loadBuffer(buffer, name, base = '') {
  const ext = extOf(name);
  let root; let extra = '';
  if (ext === 'glb' || ext === 'gltf') {
    const gltf = await new GLTFLoader().parseAsync(buffer, base);
    root = gltf.scene;
    extra = playAnimations(root, gltf.animations);
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const loader = new OBJLoader();
    const mtl = text.match(/^mtllib\s+(.+)$/m);
    if (mtl && base) {
      try {
        const materials = await new MTLLoader().setResourcePath(base).loadAsync(base + encodeURIComponent(mtl[1].trim()));
        materials.preload();
        loader.setMaterials(materials);
      } catch { /* no .mtl next to it: plain grey */ }
    }
    root = loader.parse(text);
  } else if (ext === 'stl') {
    root = meshFromGeometry(new STLLoader().parse(buffer));
    root.rotation.x = -Math.PI / 2; // STL files are usually "Z up"
  } else if (ext === 'ply') {
    const g = new PLYLoader().parse(buffer);
    root = meshFromGeometry(g, !g.index);
  } else if (ext === 'fbx') {
    root = new FBXLoader().parse(buffer, base);
    extra = playAnimations(root, root.animations);
  } else if (ext === '3mf') {
    root = new ThreeMFLoader().parse(buffer);
    root.rotation.x = -Math.PI / 2; // 3MF is "Z up" too
  } else {
    throw new Error(`can't open .${ext || '?'} files (try .glb .gltf .obj .stl .ply .fbx .3mf)`);
  }
  resetScene();
  scene.add(root);
  fit();
  return stats() + extra;
}

async function openUrl({ url, name, title, saveUrl }) {
  setTitle(title || name);
  saveTarget = saveUrl || null;
  $('btnSave').hidden = !saveTarget;
  $('code').textContent = `(opened a file: ${name})`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`could not read the file (${res.status})`);
    const base = url.slice(0, url.lastIndexOf('/') + 1);
    return { ok: true, info: await loadBuffer(await res.arrayBuffer(), name, base), gpu: GPU_NAME };
  } catch (err) {
    return { ok: false, error: addError(err) };
  }
}

// Drop your own file onto the window.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('drop').hidden = false; });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0; $('drop').hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  setTitle(file.name);
  saveTarget = null;
  $('btnSave').hidden = true;
  $('code').textContent = `(dropped file: ${file.name})`;
  try { await loadBuffer(await file.arrayBuffer(), file.name); } catch (err) {
    addError(extOf(file.name) === 'gltf' ? new Error(`${err.message}. A .gltf that uses separate files can't be dropped; use a .glb or ask the cat to open it.`) : err);
  }
});

// ---------- ✥ Move, turn, resize (TransformControls) ----------
//
//   ✥ Edit on ─► click an object ─► arrows appear on it
//        drag an arrow  = move along it      1 ↔ Move · 2 ⟳ Turn · 3 ⤢ Size
//        Ctrl+Z = undo · Esc = let go · 💾 Save to Blender (Blender windows only)
//
// Each object remembers its Blender name in userData.abc_name (the exporter
// adds it), so Blender can find the same object when you save.
let saveTarget = null;      // abc3d://app/edits/<token>, or null (nothing to save to)
let editing = false;
let picked = null;
let dirty = false;
const undoStack = [];       // [{ object, matrix }] before each drag
const changed = new Set();  // objects you moved (only these are sent to Blender)
const gizmo = new TransformControls(camera, renderer.domElement);
const gizmoHelper = gizmo.getHelper();
builtins.add(gizmoHelper);
gizmo.addEventListener('dragging-changed', (e) => {
  controls.enabled = !e.value;                     // don't spin the camera while dragging
  if (e.value && picked) undoStack.push({ object: picked, matrix: picked.matrix.clone() });
  if (!e.value && undoStack.length) {
    const last = undoStack[undoStack.length - 1];
    last.object.updateMatrix();
    if (last.object.matrix.equals(last.matrix)) undoStack.pop(); // a click on the arrows, nothing moved
    else { changed.add(last.object); setDirty(true); }
  }
});

function setDirty(v) {
  dirty = v;
  $('btnSave').classList.toggle('dirty', v);
}

// The thing to move when you click a mesh: the nearest parent that has a
// Blender name, else the top object of the file (so a whole model moves).
function movable(o) {
  let top = o;
  for (let x = o; x && x !== scene; x = x.parent) {
    if (x.userData?.abc_name) return x;
    top = x;
  }
  return builtins.has(top) ? null : top;
}

function select(o) {
  picked = o;
  if (o) { gizmo.attach(o); if (!gizmoHelper.parent) scene.add(gizmoHelper); }
  else { gizmo.detach(); }
  $('editName').textContent = o ? (o.userData?.abc_name || o.name || 'object') : 'Click an object';
}

function setMode(mode) {
  gizmo.setMode(mode);
  for (const [id, m] of [['modeMove', 'translate'], ['modeTurn', 'rotate'], ['modeSize', 'scale']]) $(id).classList.toggle('on', m === mode);
}

function setEditing(on) {
  editing = on;
  toggle('btnEdit', on);
  $('editBar').hidden = !on;
  if (on) { controls.autoRotate = toggle('btnSpin', false); }
  else select(null);
}

// Click (not drag) on an object picks it.
const ray = new THREE.Raycaster();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!editing || !downAt || gizmo.dragging) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved > 4) return; // that was a camera drag
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const targets = scene.children.filter((c) => !builtins.has(c) && !c.isLight && !c.isCamera);
  const hit = ray.intersectObjects(targets, true).find((h) => h.object.visible && (h.object.isMesh || h.object.isPoints));
  select(hit ? movable(hit.object) : null);
});

function undo() {
  const last = undoStack.pop();
  if (!last) return;
  last.object.matrix.copy(last.matrix);
  last.object.matrix.decompose(last.object.position, last.object.quaternion, last.object.scale);
  setDirty(undoStack.length > 0);
}

function toast(text, bad = false) {
  const t = $('toast');
  t.textContent = text;
  t.className = bad ? 'bad' : '';
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 5000);
}

// What you moved, with its new place in the world (16 numbers), parents first.
function editsForSave() {
  const out = [];
  scene.updateMatrixWorld(true);
  contentTraverse((o) => {
    if (changed.has(o) && o.userData?.abc_name && !o.isLight && !o.isCamera) out.push({ name: o.userData.abc_name, matrix: o.matrixWorld.toArray() });
  });
  return out;
}

async function save() {
  if (!saveTarget) return;
  const edits = editsForSave();
  if (!edits.length) { toast(changed.size ? 'What you moved has no Blender name, so it can\'t be saved.' : 'Move something first.', true); return; }
  $('btnSave').disabled = true;
  toast('Saving to Blender…');
  try {
    const res = await fetch(saveTarget, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ edits }) });
    const out = await res.json();
    toast(out.message || (out.ok ? 'Saved.' : 'Could not save.'), !out.ok);
    if (out.ok) { setDirty(false); undoStack.length = 0; changed.clear(); }
  } catch (err) {
    toast(`Could not save: ${err.message}`, true);
  } finally {
    $('btnSave').disabled = false;
  }
}

$('btnEdit').onclick = () => setEditing(!editing);
$('modeMove').onclick = () => setMode('translate');
$('modeTurn').onclick = () => setMode('rotate');
$('modeSize').onclick = () => setMode('scale');
$('btnUndo').onclick = undo;
$('btnSave').onclick = save;

// ---------- Toolbar ----------
function toggle(id, on) { const b = $(id); const v = on ?? !b.classList.contains('on'); b.classList.toggle('on', v); return v; }
$('btnReset').onclick = () => fit();
$('btnSpin').onclick = () => { controls.autoRotate = toggle('btnSpin'); };
$('btnWire').onclick = () => {
  const on = toggle('btnWire');
  contentTraverse((o) => {
    if (!o.material) return;
    for (const m of [].concat(o.material)) if ('wireframe' in m) m.wireframe = on;
  });
};
$('btnGrid').onclick = () => { grid.visible = toggle('btnGrid'); };
$('btnBg').onclick = () => {
  dark = !dark;
  document.documentElement.style.setProperty('--bg', dark ? '#15161c' : '#e9eaf0');
  if (!customBackground) scene.background = dark ? DARK : LIGHT;
};
$('btnShot').onclick = () => {
  renderer.domElement.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${($('title').textContent || '3d-preview').replace(/[^\w .-]+/g, '_')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
};
$('btnCode').onclick = () => { $('codePanel').hidden = !toggle('btnCode'); };
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && saveTarget) { e.preventDefault(); save(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (editing) {
    const modes = { 1: 'translate', 2: 'rotate', 3: 'scale' };
    if (modes[e.key]) { setMode(modes[e.key]); return; }
    if (e.key === 'Escape') { select(null); return; }
  }
  const map = { m: 'btnEdit', f: 'btnReset', s: 'btnSpin', w: 'btnWire', g: 'btnGrid', b: 'btnBg', p: 'btnShot', c: 'btnCode' };
  const id = map[e.key.toLowerCase()];
  if (id) $(id).click();
});
toggle('btnGrid', true);

// ---------- Draw loop ----------
function resize() {
  const w = stage.clientWidth || 1; const h = stage.clientHeight || 1;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();

const timer = new THREE.Timer();
renderer.setAnimationLoop((now) => {
  timer.update(now);
  const delta = timer.getDelta();
  const time = timer.getElapsed();
  for (const m of mixers) m.update(delta);
  for (const f of [...frameFns]) {
    try { f(time, delta); } catch (err) { frameFns.splice(frameFns.indexOf(f), 1); addError(err); }
  }
  controls.update();
  renderer.render(scene, camera);
});
setTimeout(() => { $('hint').style.opacity = '0'; }, 8000);

resetScene();
window.preview = { ready: true, runScene, openUrl, errors: () => [...errors], code: () => lastCode,
  picked: () => (picked ? { name: picked.userData?.abc_name || picked.name, position: picked.position.toArray() } : null),
  nudge: (x, y, z) => { if (picked) { picked.position.add(new THREE.Vector3(x, y, z)); changed.add(picked); setDirty(true); } } };
