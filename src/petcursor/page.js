// page.js: the cat's window. src/petcursor.js calls window.pet.<name>(…) from outside; this page never asks for anything.
//
//   go({ move, count, rate, face, x, y })   what to do now, how fast, which way, where to look
//   appear() / vanish()              the puff of smoke (answers when the smoke is thickest)
//   become('skunk')                  another animal, with a puff in between
//   think(true)                      the little loading wheel on its forehead

import { createPet } from './pet.js';
import { eyesAt } from './pose.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fx = $('fx');
let canvas = $('pet');
let pet = null, now = { move: 'stand', rate: 1, face: 0.5, x: 0, y: 0 }, shown = 0, wanted = 0, last = 0, held = '', yarn = null, turned = 0, due = null, was = '', animalNow = 'cat';

const add = (cls, text = '', style = {}) => { const e = document.createElement('div'); e.className = cls; e.textContent = text; for (const [k, v] of Object.entries(style)) e.style.setProperty(k, v); fx.append(e); return e; };
const u = (n) => `calc(${n.toFixed(1)} * var(--u))`;

function smoke() {
  const all = [];
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2, d = i % 2 ? 62 : 40;
    all.push(add('puff', '', { left: '50%', top: '58%', '--dx': u(Math.cos(a) * d), '--dy': u(Math.sin(a) * d * 0.85 - 8) }));
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    all.push(add('star pop', '★', { left: '46%', top: '50%', '--dx': u(Math.cos(a) * 88), '--dy': u(Math.sin(a) * 78), color: i % 2 ? '#22dfe0' : '#ffd257' }));
  }
  setTimeout(() => all.forEach((e) => e.remove()), 850);
}

// Zzz, stars and the cloud belong to one move and go away with it.
function extras(move) {
  if (held === move) return;
  held = move;
  fx.querySelectorAll('.zed, .orbit, .stink, .heart, .meow, .wiggle, .yarn').forEach((e) => e.remove());
  yarn = null;
  const side = now.face < 0 ? -1 : 1; // which way it looks
  if (move === 'sleep') for (let i = 0; i < 3; i++) add('zed', i === 2 ? 'Z' : 'z', { '--late': `${i * 1.2}s` });
  if (move === 'purr') {
    for (let i = 0; i < 6; i++) add('heart', '♥', { left: `${[24, 66, 44, 72, 30, 60][i]}%`, '--late': `${0.35 + i * 0.27}s`, '--dx': u([-10, 12, -4, 8, -8, 6][i]) });
    for (const s of [-1, 1]) add('wiggle', '', { left: `${50 + s * 25}%`, '--s': s });
  }
  if (move === 'drag') yarn = add('yarn', '', { left: `${50 + side * 21}%`, '--s': side });
  if (move === 'meow') add('meow', animalNow === 'skunk' ? 'CHIRP!' : 'MEOW!', { left: side > 0 ? '56%' : '4%' });
  if (move === 'stink') for (let i = 0; i < 7; i++) {
    add('stink', '', { left: `${50 - side * 16}%`, top: '38%', '--late': `${0.35 + i * 0.09}s`, '--dx': u(-side * (18 + 9 * (i % 4))), '--dy': u(-34 + 13 * i) });
  }
}

// A click: little lines where the paw lands, and a ring on the floor.
function slap() {
  const side = now.face < 0 ? -1 : 1, left = `${50 + side * 21}%`;
  const all = [-70, -35, 0, 35, 70].map((a) => add('line', '', { left, top: '75%', '--turn': `${side > 0 ? a : 180 - a}deg` }));
  all.push(add('ring', '', { left, top: '75%' }));
  setTimeout(() => all.forEach((e) => e.remove()), 420);
}
const stars = () => { for (let i = 0; i < 5; i++) add('star orbit', '★', { left: `${50 + (now.face < 0 ? -8 : 8)}%`, '--late': `${-i * 0.26}s` }); };
// Seconds into a move when its marks appear: the paw lands, the cat hits the floor.
const MARKS = { swat: [0.17, slap], swatR: [0.17, slap], pounce: [0.22, slap], dizzy: [1.65, stars] };

function frame(time) {
  requestAnimationFrame(frame);
  if (!pet) return;
  // Fewer pictures when little happens: 60 a second on the move, 24 at rest, 10 asleep.
  const settling = Math.abs(shown - wanted) > 0.01;
  const every = !['sit', 'stand', 'load', 'sleep'].includes(now.move) || settling ? 15 : now.move === 'sleep' ? 100 : 41;
  if (time - last < every) return;
  const dt = Math.min(0.25, (time - last) / 1000);
  last = time;
  shown += (wanted - shown) * (1 - Math.exp(-dt * 12));
  pet.scale(shown);
  pet.eyes(eyesAt(pet.moving, pet.at));
  pet.update(dt, now.rate);
  if (!$('think').hidden) wheel();
  if (due && pet.at >= due[0]) { due[1](); due = null; }
  if (yarn) { turned += dt * now.rate * 520 * (now.face < 0 ? -1 : 1); yarn.style.setProperty('--roll', `${turned}deg`); }
  pet.draw();
}

// The loading wheel sits on the forehead and goes where the head goes.
function wheel() {
  const b = pet.brow(), s = $('think').style;
  s.opacity = b ? 1 : 0;
  if (b) { s.left = `${b.x * 100}%`; s.top = `${b.y * 100}%`; s.transform = `scaleX(${b.front.toFixed(2)})`; }
}

async function load(animal) {
  const next = document.createElement('canvas'); // a fresh canvas for each animal
  next.id = 'pet';
  const made = await createPet(next, `${animal}.glb`);
  made.resize(fx.clientWidth, devicePixelRatio);
  canvas.replaceWith(next);
  pet?.free();
  animalNow = animal;
  canvas = next; pet = made;
  window.pet.go(now);
}

window.pet = {
  go(next) {
    now = next;
    if (!pet) return;
    const id = next.move + (next.count || 0), fresh = id !== was;
    was = id;
    pet.move(next.move, fresh && next.move in MARKS);
    if (fresh) due = MARKS[next.move];
    pet.face(next.face, ['swat', 'swatR', 'pounce'].includes(next.move) ? 26 : 16);
    pet.lookAt(next.x, next.y);
    pet.mouth(['hop', 'meow'].includes(next.move));
    extras(next.move);
  },
  async appear() { smoke(); await wait(240); shown = 0.2; wanted = 1; await wait(120); return true; },
  async vanish() { $('think').hidden = true; extras(''); smoke(); await wait(220); wanted = 0; return true; },
  async become(animal) { const loaded = load(animal); smoke(); await loaded; return true; },
  think(on) { $('think').hidden = !on; },
  // for the tests
  state: () => ({ move: pet?.moving, shown, triangles: pet?.triangles(), thinking: !$('think').hidden })
};
addEventListener('resize', () => pet?.resize(fx.clientWidth, devicePixelRatio));
window.petReady = load(new URLSearchParams(location.search).get('animal') === 'skunk' ? 'skunk' : 'cat')
  .then(() => { requestAnimationFrame(frame); return true; }, (e) => { console.error(e); return false; });
