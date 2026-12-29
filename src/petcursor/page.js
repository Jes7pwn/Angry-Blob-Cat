// page.js: the cat's window. src/petcursor.js calls window.pet.<name>(…) from outside; this page never asks for anything.
//
//   go({ move, rate, face, x, y })   what to do now, how fast, which way, where to look
//   appear() / vanish()              the puff of smoke (answers when the smoke is thickest)
//   become('skunk')                  another animal, with a puff in between
//   think(true)                      the thought bubble

import { createPet } from './pet.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fx = $('fx');
let canvas = $('pet');
let pet = null, now = { move: 'stand', rate: 1, face: 0.5, x: 0, y: 0 }, shown = 0, wanted = 0, last = 0, held = '';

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
  fx.querySelectorAll('.zed, .orbit, .stink').forEach((e) => e.remove());
  if (move === 'sleep') for (let i = 0; i < 3; i++) add('zed', i === 2 ? 'Z' : 'z', { '--late': `${i * 1.2}s` });
  if (move === 'dizzy') for (let i = 0; i < 4; i++) add('star orbit', '★', { '--late': `${-i * 0.325}s` });
  if (move === 'stink') for (let i = 0; i < 7; i++) {
    const side = now.face < 0 ? 1 : -1; // the way the tail points
    add('stink', '', { left: `${50 + side * 16}%`, top: '38%', '--late': `${0.35 + i * 0.09}s`, '--dx': u(side * (18 + 9 * (i % 4))), '--dy': u(-34 + 13 * i) });
  }
}

const EYES = { sleep: 'sleep', dizzy: 'dizzy', hop: 'happy', roll: 'happy' };
function frame(time) {
  requestAnimationFrame(frame);
  if (!pet) return;
  // Fewer pictures when little happens: 60 a second on the move, 24 at rest, 10 asleep.
  const settling = Math.abs(shown - wanted) > 0.01;
  const every = settling || !['sit', 'stand', 'sleep'].includes(now.move) ? 15 : now.move === 'sleep' ? 100 : 41;
  if (time - last < every) return;
  const dt = Math.min(0.12, (time - last) / 1000);
  last = time;
  shown += (wanted - shown) * (1 - Math.exp(-dt * 12));
  pet.scale(shown);
  pet.update(dt, now.rate);
  pet.draw();
}

async function load(animal) {
  const next = document.createElement('canvas'); // a fresh canvas for each animal
  next.id = 'pet';
  const made = await createPet(next, `${animal}.glb`);
  made.resize(fx.clientWidth, devicePixelRatio);
  canvas.replaceWith(next);
  pet?.free();
  canvas = next; pet = made;
  window.pet.go(now);
}

window.pet = {
  go(next) {
    now = next;
    if (!pet) return;
    pet.move(next.move);
    pet.face(next.face, next.move === 'swat' ? 24 : 9);
    pet.lookAt(next.x, next.y);
    pet.eyes(EYES[next.move] || 'open');
    pet.mouth(next.move === 'hop');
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
