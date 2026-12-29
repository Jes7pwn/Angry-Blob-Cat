// pet.js: draws one animal as a little sticker: flat shading, a white border and a soft shadow.
//
//   cat.glb / skunk.glb ─► skeleton + fur + eyes
//   move('walk')        ─► the old move fades out while the new one fades in (pose.js does the math)
//   update(dt)          ─► one step in time      draw() ─► one picture
//
// The white border is the same model drawn first in plain white, pushed out a few pixels.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CLIPS, SEATED, poseAt, blend, applyPose, restOf } from './pose.js';

export const VIEW = 3; // how many units fit in the window, top to bottom
const TILT = 0.36; // the camera looks down a little
const BORDER = 0.034;

const skinned = `
  #include <common>
  #include <color_pars_vertex>
  #include <skinning_pars_vertex>
  uniform float border;
  varying vec3 vN;
  void main() {
    #include <color_vertex>
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vN = normalize(transformedNormal);
    if (border > 0.0) {
      vec2 out2 = vN.xy;
      float l = length(out2);
      mvPosition.xy += (l > 0.0001 ? out2 / l : vec2(0.0)) * border;
      gl_Position = projectionMatrix * mvPosition;
    }
  }`;
const flat = `
  #include <common>
  #include <color_pars_fragment>
  uniform vec3 tint;
  uniform float border;
  varying vec3 vN;
  void main() {
    if (border > 0.0) { gl_FragColor = vec4(1.0); return; }
    vec3 n = normalize(vN);
    vec3 c = tint;
    #ifdef USE_COLOR
      c *= vColor.rgb;
    #endif
    float light = dot(n, normalize(vec3(-0.45, 0.75, 0.55)));
    float dark = 1.0 - smoothstep(0.02, 0.35, dot(c, vec3(0.33)));
    c *= mix(0.62, 1.0, smoothstep(-0.32, 0.02, light));
    c += dark * (0.030 * smoothstep(0.35, 0.75, light) + 0.075 * pow(1.0 - abs(n.z), 3.0)) * vec3(0.8, 0.85, 1.15); // so black fur keeps its shape
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }`;
const material = (color, vertexColors, border = 0) => new THREE.ShaderMaterial({
  vertexShader: skinned, fragmentShader: flat, vertexColors, side: border ? THREE.DoubleSide : THREE.FrontSide,
  depthWrite: !border, depthTest: !border, uniforms: { tint: { value: new THREE.Color(color) }, border: { value: border } }
});

function shadowPicture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  r.addColorStop(0, 'rgba(0,0,0,.34)'); r.addColorStop(0.55, 'rgba(0,0,0,.2)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// Seconds to melt into a move. Snappy moves start almost at once.
const QUICK = { swat: 0.03, swatR: 0.03, pounce: 0.03, roll: 0.09, meow: 0.07, hop: 0.05, drag: 0.1, dizzy: 0.08, sleep: 0.9, sit: 0.3, load: 0.3, lie: 0.2, wake: 0.1, stretch: 0.2, groom: 0.2 };

export async function createPet(canvas, url) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-VIEW / 2, VIEW / 2, VIEW / 2, -VIEW / 2, 0.1, 20);
  camera.position.set(0, 0.86 + Math.sin(TILT) * 8, Math.cos(TILT) * 8);
  camera.lookAt(0, 0.86, 0);

  const { scene: model } = await new GLTFLoader().loadAsync(url);
  const turn = new THREE.Group(); // which way the whole animal faces
  turn.add(model);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.7), new THREE.MeshBasicMaterial({ map: shadowPicture(), transparent: true, depthWrite: false, depthTest: false }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = 0.005; ground.renderOrder = -2;
  turn.add(ground);
  scene.add(turn);

  const rig = {}, parts = [];
  model.traverse((o) => { if (o.isBone) rig[o.name] = o; if (o.isMesh) parts.push(o); });
  for (const m of parts) {
    const fur = m.isSkinnedMesh;
    m.material = material(fur ? '#ffffff' : m.material.color, fur);
    m.frustumCulled = false;
    if (!fur) continue;
    const edge = m.clone(); // shares the skeleton
    edge.bind(m.skeleton, m.bindMatrix);
    edge.material = material('#ffffff', false, BORDER);
    edge.renderOrder = -1;
    m.parent.add(edge);
  }
  const eyes = ['eyeL', 'eyeR'].map((n) => { const g = model.getObjectByName(n); return Object.fromEntries([...g.children, ...g.children.flatMap((c) => c.children)].map((c) => [c.name.replace(/_\d+$/, ''), c])); }); // the loader adds _1, _2 to repeated names
  const mouth = model.getObjectByName('mouth'), smile = model.getObjectByName('smile');
  const rest = restOf(rig), who = model.name === 'skunk' || model.getObjectByName('skunk') ? 'skunk' : 'cat';

  let playing = [{ name: 'stand', at: 0, weight: 1 }];
  let look = 'open', blinkIn = 2, size = 1, facing = 0.6, wanted = 0.6, spinRate = 10;
  const head = { x: 0, y: 0, wx: 0, wy: 0 };
  // Springs: the tail and ears are soft, so they arrive late and swing past. at = where, go = how fast.
  const soft = { swing: { at: 0, go: 0 }, lift: { at: 0, go: 0 } };
  const spring = (s, pull, dt) => { for (let left = dt; left > 0; left -= 0.01) { const h = Math.min(left, 0.01); s.go += (pull - 130 * s.at - 9 * s.go) * h; s.at += s.go * h; } };
  let lastUp = 0;

  const pet = {
    clips: CLIPS, rig,
    move(name, again = false) { // again: start it over, such as a second click
      const now = playing[playing.length - 1];
      if (now.name === name && !again) return;
      playing.push({ name, at: name === 'lie' && ['sit', 'load'].includes(now.name) ? SEATED : 0, weight: 0 });
    },
    get moving() { return playing[playing.length - 1].name; },
    get at() { return playing.at(-1)?.at || 0; }, // seconds into the move
    face(angle, rate = 10) { wanted = angle; spinRate = rate; },
    snap(angle) { facing = wanted = angle; },
    lookAt(x, y) { head.wx = Math.max(-1, Math.min(1, x)); head.wy = Math.max(-1, Math.min(1, y)); }, // -1…1, seen on screen
    eyes(name) { look = name; },
    mouth(open) { mouth.visible = open; smile.visible = !open; },
    scale(k) { size = k; },
    update(dt, speed = 1) {
      const top = playing[playing.length - 1];
      top.weight = Math.min(1, top.weight + dt / (QUICK[top.name] || 0.13));
      // Everything under it shares what is left.
      const under = playing.slice(0, -1), sum = under.reduce((s, m) => s + m.weight, 0);
      for (const m of under) m.weight = sum ? (m.weight / sum) * (1 - top.weight) : 0;
      if (top.weight >= 1) playing = [top];
      for (const m of playing) m.at += dt * speed;
      const from = facing;
      facing += Math.atan2(Math.sin(wanted - facing), Math.cos(wanted - facing)) * (1 - Math.exp(-dt * spinRate));
      turn.rotation.y = facing;

      const pose = blend(playing.map((m) => [poseAt(m.name, m.at, who), m.weight]));
      // How fast the body turns and bobs pushes the tail and ears the other way.
      const turned = Math.atan2(Math.sin(facing - from), Math.cos(facing - from)) / Math.max(dt, 0.001), up = (pose.root?.py || 0);
      spring(soft.swing, Math.max(-70, Math.min(70, -turned * 13)), dt);
      spring(soft.lift, Math.max(-60, Math.min(60, ((up - lastUp) / Math.max(dt, 0.001)) * -22)), dt);
      lastUp = up;
      for (let i = 1; i <= 5; i++) { const b = (pose[`tail${i}`] ||= {}); b.rz = (b.rz || 0) + soft.swing.at * 0.55; b.rx = (b.rx || 0) + soft.lift.at * 0.45; }
      for (const e of ['earL', 'earR']) { const b = (pose[e] ||= {}); b.rz = (b.rz || 0) + soft.swing.at * 0.5; b.rx = (b.rx || 0) + soft.lift.at * 0.7; }
      const lean = (pose.root ||= {}); // lean into the turn
      lean.rz = (lean.rz || 0) + Math.max(-0.16, Math.min(0.16, -turned * 0.02));
      head.x += (head.wx - head.x) * (1 - Math.exp(-dt * 7)); head.y += (head.wy - head.y) * (1 - Math.exp(-dt * 7));
      if (['stand', 'walk', 'sit', 'run', 'load'].includes(top.name)) {
        const side = Math.max(-0.95, Math.min(0.95, head.x * 1.2 - facing)); // turn the head from where the body faces
        const h = (pose.head ||= {});
        h.ry = (h.ry || 0) + side * 0.75; h.rx = (h.rx || 0) + head.y * 0.32;
      }
      applyPose(rig, rest, pose);

      blinkIn -= dt;
      if (blinkIn < -0.13) blinkIn = 1.8 + Math.random() * 4;
      for (const e of eyes) {
        e.open.visible = look === 'open'; e.shut.visible = look === 'happy' || look === 'sleep'; e.dizzy.visible = look === 'dizzy';
        e.open.scale.y = blinkIn < 0 ? 0.08 : 1;
        e.shut.scale.y = look === 'sleep' ? -1 : 1;
        e.dizzy.rotation.z -= dt * 5;
        e.pupil.position.set(head.x * 0.014, -head.y * 0.014, 0);
      }
      const high = Math.max(0, rig.root.position.y);
      ground.material.opacity = top.name === 'dizzy' ? 0.9 : Math.max(0.25, 1 - high * 1.6);
      turn.scale.setScalar(Math.max(0.001, size));
    },
    // One exact picture of a move, for a sheet of frames.
    freeze(name, at) { playing = [{ name, at, weight: 1 }]; facing = wanted; head.x = head.wx; head.y = head.wy; blinkIn = 2; pet.update(0, 0); },
    // Every joint and the one it hangs on, where they are in the picture (0…1). For showing the bones on a sheet of frames.
    joints() {
      turn.updateWorldMatrix(true, true);
      const spot = (b) => { const v = b.getWorldPosition(new THREE.Vector3()).project(camera); return [(v.x + 1) / 2, (1 - v.y) / 2]; };
      return Object.values(rig).filter((b) => b.name !== 'root').map((b) => ({ name: b.name, at: spot(b), from: b.name === 'hips' ? null : spot(b.parent) }));
    },
    // Where its forehead is in the window (0…1), how far it faces you (1 = straight), or null when you see the back of the head.
    brow() {
      turn.updateWorldMatrix(true, true);
      const [l, r] = ['eyeL', 'eyeR'].map((n) => model.getObjectByName(n).getWorldPosition(new THREE.Vector3()));
      const out = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.head.getWorldQuaternion(new THREE.Quaternion()));
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.head.getWorldQuaternion(new THREE.Quaternion()));
      const at = l.add(r).multiplyScalar(0.5).addScaledVector(up, 0.2 * size).project(camera);
      return out.z < 0.1 ? null : { x: (at.x + 1) / 2, y: (1 - at.y) / 2, front: out.z, lean: Math.atan2(l.y - r.y, 1) };
    },
    resize(px, dpr) { renderer.setPixelRatio(dpr); renderer.setSize(px, px, false); },
    draw() { renderer.render(scene, camera); },
    triangles: () => renderer.info.render.triangles,
    free() { renderer.dispose(); renderer.forceContextLoss(); }
  };
  pet.mouth(false);
  return pet;
}
