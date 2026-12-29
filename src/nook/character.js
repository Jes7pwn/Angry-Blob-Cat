// character.js: turns the character you use in the app into a 256-pixel dithered sprite.
//
//   what the app shows now (src/nook.js: who)
//     pack     your idle.webp, thinking.gif ...  ─► every frame of the picture
//     picture  your own avatar picture           ─► its frames (one, if it's still)
//     drawn    cat, skunk or your own SVG        ─► buddy.js + buddy.css, photographed frame by frame
//     neko     the ready-made sheet neko256.png  ─► cut into frames
//          │
//          ▼
//   256 x 256 pixels ─► up to 40 colors picked from the character ─► ordered dithering (a 4 x 4 pattern)
//
// load(who) gives { mood(name), scale, foot, ... }. A mood is { frames, times, palette }; a frame is one
// byte per pixel (a palette number), so even a long animation stays small in memory.

export const SIZE = 256;
const COLORS = 40;
const CLEAR = 255; // the palette number that means "see-through"
const KEEP = 5; // moods kept ready; the oldest is dropped
const LONGEST = 120; // frames per mood
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const SPREAD = 34; // how far apart two mixed colors may be: more = stronger pattern

const canvas = new OffscreenCanvas(SIZE, SIZE);
const pen = canvas.getContext('2d', { willReadFrequently: true });
pen.imageSmoothingQuality = 'high';

// Draw a picture as large as fits, feet at the bottom, and read its pixels.
function pixelsOf(image, w, h) {
  const k = Math.min(SIZE / w, SIZE / h);
  pen.clearRect(0, 0, SIZE, SIZE);
  pen.drawImage(image, (SIZE - w * k) / 2, SIZE - h * k, w * k, h * k);
  return pen.getImageData(0, 0, SIZE, SIZE).data;
}

// The drawn characters are flat, so they get a little light from above before dithering.
function shade(px) {
  const b = box(px);
  if (!b) return px;
  for (let i = 0; i < px.length; i += 4) {
    const down = ((i >> 2) / SIZE - b.top) / (b.bottom - b.top);
    const k = 1.14 - 0.42 * down * down;
    for (let c = 0; c < 3; c++) px[i + c] = px[i + c] * k;
  }
  return px;
}

function box(px) {
  let left = SIZE,
    right = -1,
    top = SIZE,
    bottom = -1;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++)
      if (px[(y * SIZE + x) * 4 + 3] > 127) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
  return right < 0 ? null : { left, right: right + 1, top, bottom: bottom + 1 };
}

// ---------- Colors ----------

// Median cut: keep splitting the group of colors that varies most, then take each group's average.
function pickColors(...pictures) {
  const all = [];
  for (const px of pictures) for (let i = 0; i < px.length; i += 12) if (px[i + 3] > 127) all.push([px[i], px[i + 1], px[i + 2]]);
  if (!all.length) return [[0, 0, 0]];
  const measure = (list) => {
    let best = { list, range: -1, axis: 0 };
    for (let axis = 0; axis < 3; axis++) {
      let lo = 255,
        hi = 0;
      for (const c of list) {
        if (c[axis] < lo) lo = c[axis];
        if (c[axis] > hi) hi = c[axis];
      }
      if (hi - lo > best.range) best = { list, range: hi - lo, axis };
    }
    return best;
  };
  const groups = [measure(all)];
  while (groups.length < COLORS) {
    groups.sort((a, b) => b.range * Math.sqrt(b.list.length) - a.range * Math.sqrt(a.list.length));
    if (groups[0].range < 6) break;
    const { list, axis, range } = groups.shift();
    list.sort((a, b) => a[axis] - b[axis]);
    let cut = list.length >> 1;
    while (cut < list.length && list[cut][axis] === list[0][axis]) cut++; // never split one color in two
    if (cut === list.length) {
      groups.push({ list, axis, range: 0 });
      continue;
    }
    groups.push(measure(list.slice(0, cut)), measure(list.slice(cut)));
  }
  return groups.map(({ list }) => [0, 1, 2].map((a) => Math.round(list.reduce((sum, c) => sum + c[a], 0) / list.length)));
}

// Nudge each pixel lighter or darker by the pattern, then take the closest color.
function makeDither(palette) {
  const known = new Uint8Array(32 * 32 * 32 * 16).fill(CLEAR);
  return (px) => {
    const out = new Uint8Array(SIZE * SIZE).fill(CLEAR);
    for (let n = 0, i = 0; n < out.length; n++, i += 4) {
      if (px[i + 3] < 128) continue;
      const spot = (((n >> 8) & 3) << 2) | (n & 3);
      const key = ((px[i] >> 3) << 14) | ((px[i + 1] >> 3) << 9) | ((px[i + 2] >> 3) << 4) | spot;
      if (known[key] === CLEAR) {
        const push = ((BAYER[spot] + 0.5) / 16 - 0.5) * SPREAD;
        let best = 0,
          far = Infinity;
        for (let c = 0; c < palette.length; c++) {
          const r = palette[c][0] - px[i] - push,
            g = palette[c][1] - px[i + 1] - push,
            b = palette[c][2] - px[i + 2] - push;
          const d = r * r * 0.3 + g * g * 0.59 + b * b * 0.11;
          if (d < far) [far, best] = [d, c];
        }
        known[key] = best;
      }
      out[n] = known[key];
    }
    return out;
  };
}

// ---------- Frames: each source yields { px, ms } ----------

async function* pictureFrames(address) {
  const blob = await (await fetch(address)).blob();
  if ('ImageDecoder' in window && (await ImageDecoder.isTypeSupported(blob.type))) {
    const dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
    await dec.tracks.ready;
    await dec.completed;
    const count = dec.tracks.selectedTrack?.frameCount || 1;
    let wait = 0;
    try {
      for (let n = 0; n < count; n++) {
        const { image } = await dec.decode({ frameIndex: n });
        const ms = Math.max(20, (image.duration || 100000) / 1000);
        // 12 frames a second are enough here: skipped frames give their time to the next one.
        wait += ms;
        const px = n === 0 || wait >= 80 || n === count - 1 ? pixelsOf(image, image.displayWidth, image.displayHeight) : null;
        image.close();
        if (!px) continue;
        yield { px, ms: wait };
        wait = 0;
      }
    } finally {
      dec.close();
    }
    return;
  }
  const image = new Image();
  const url = URL.createObjectURL(blob);
  image.src = url;
  await image.decode();
  yield { px: pixelsOf(image, image.naturalWidth || SIZE, image.naturalHeight || SIZE), ms: 1000 };
  URL.revokeObjectURL(url);
}

async function* sheetFrames([first, count, speed]) {
  const sheet = new Image();
  sheet.src = 'neko256.png';
  await sheet.decode();
  for (let f = first; f < first + count; f++) {
    pen.clearRect(0, 0, SIZE, SIZE);
    pen.drawImage(sheet, (f % 8) * SIZE, (f >> 3) * SIZE, SIZE, SIZE, 0, 0, SIZE, SIZE);
    yield { px: pen.getImageData(0, 0, SIZE, SIZE).data, ms: 1000 / speed };
  }
}

// The drawn buddy lives off screen as a normal page element. For each frame its CSS animations are
// stopped at one moment, the resulting colors and positions are written into a copy, and that is drawn.
const LOOK = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'transform',
  'transform-box',
  'transform-origin',
  'font',
  'filter',
];

function photograph(svg) {
  const copy = svg.cloneNode(true);
  const from = [svg, ...svg.querySelectorAll('*')],
    to = [copy, ...copy.querySelectorAll('*')];
  const hidden = [];
  from.forEach((el, n) => {
    const css = getComputedStyle(el);
    if (css.display === 'none' || el.classList.contains('shadow')) return void hidden.push(to[n]);
    if (n) for (const p of LOOK) to[n].style.setProperty(p, css.getPropertyValue(p));
    to[n].removeAttribute('class');
  });
  for (const el of hidden) el.remove();
  // A tenth more room on every side: thought dots, Zzz and hearts float outside the drawing's own box.
  const [x, y, bw, bh] = (svg.getAttribute('viewBox') || '0 -6 140 136').split(/[\s,]+/).map(Number);
  const w = bw * 1.2,
    h = bh * 1.2;
  copy.setAttribute('viewBox', `${x - bw / 10} ${y - bh / 10} ${w} ${h}`);
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', w * 3);
  copy.setAttribute('height', h * 3);
  return { text: new XMLSerializer().serializeToString(copy), w: w * 3, h: h * 3 };
}

function pose(room, name) {
  room.className = room.className.replace(/\b(idle|thinking|talking|mood-\S+)\b/g, '');
  room.classList.add(...(name === 'thinking' || name === 'talking' ? [name] : name === 'idle' ? ['idle'] : ['idle', `mood-${name}`]));
}

async function* drawnFrames(room, name) {
  const calm = name === 'idle' || name === 'sleep'; // slow moods: 12 seconds fit their blinks and breaths exactly
  const count = calm ? 96 : 60,
    ms = calm ? 125 : 100;
  const svg = room.querySelector('svg');
  for (let n = 0; n < count; n++) {
    pose(room, name); // another mood may have been drawn in between
    for (const a of room.getAnimations({ subtree: true })) {
      const { duration, iterations } = a.effect.getTiming();
      a.pause();
      a.currentTime = iterations === Infinity ? 12000 + n * ms : (n * ms) % duration;
    }
    const shot = photograph(svg);
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(shot.text)}`;
    await image.decode();
    yield { px: shade(pixelsOf(image, shot.w, shot.h)), ms };
  }
}

const script = (src) =>
  new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: no })));
let buddyJs = null, // each file is loaded once
  tools = null;
const loadBuddy = () => (buddyJs ||= script('app/buddy.js'));
async function drawnRoom(who) {
  tools ||= (async () => {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'app/buddy.css' });
    const styled = new Promise((ok) => (css.onload = css.onerror = ok));
    document.head.append(css);
    await Promise.all([script('app/purify.min.js'), script('app/theme.js'), loadBuddy()]);
    await styled;
  })();
  await tools;
  document.getElementById('drawn')?.remove();
  const room = Object.assign(document.createElement('div'), { id: 'drawn' });
  room.setAttribute('aria-hidden', 'true');
  const theme = completeTheme(who.theme); // from the app's theme.js; set here only, so the nook keeps its own colors
  for (const [key, cssVar] of THEME_KEYS) room.style.setProperty(cssVar, theme[key]);
  document.body.append(room);
  window.setCharacterPack(null);
  window.setCustomDesign(who.design);
  window.createBuddy(room, null, who.drawn);
  return room;
}

// ---------- One character ----------

const NEKO = {
  idle: [0, 8, 3],
  walk: [8, 14, 14],
  happy: [22, 6, 8],
  sleep: [28, 4, 1.5],
  typing: [32, 4, 8],
  thinking: [36, 4, 2],
  reading: [40, 4, 2],
  vibing: [44, 8, 8],
  painting: [52, 4, 4],
  tinkering: [56, 4, 6],
  talking: [60, 4, 6],
};

export async function load(who) {
  const room = who.kind === 'drawn' ? await drawnRoom(who) : null;
  if (who.kind === 'pack') await loadBuddy(); // resolvePack: which picture stands in for a missing one
  const pack = { files: Object.fromEntries((who.files || []).map((k) => [k, k])) };

  // The name of the pictures to show for a mood (several moods can share one).
  const sourceOf = (name) => {
    if (who.kind === 'neko') return NEKO[name] ? name : 'idle';
    if (who.kind === 'pack') return window.resolvePack(name, 'idle', pack).key;
    if (who.kind === 'picture' || name.startsWith('walk')) return 'idle';
    return name;
  };
  const framesOf = (key) => (who.kind === 'neko' ? sheetFrames(NEKO[key]) : room ? drawnFrames(room, key) : pictureFrames(`who/${key}`));

  let idle = null; // the first idle picture: sets the size, and the colors every mood shares
  for await (const f of framesOf('idle')) {
    idle = f.px;
    break;
  }
  const b = box(idle) || { left: 0, right: SIZE, top: 0, bottom: SIZE };

  let gone = false;
  const ready = new Map();
  let wanted = null,
    busy = false;
  // Prepare one frame at a time, always for the mood on screen first, so a new mood never waits for an old one.
  async function work() {
    if (busy) return;
    busy = true;
    let m;
    while (!gone && (m = wanted?.source ? wanted : [...ready.values()].find((x) => x.source))) {
      try {
        const { value, done } = await m.source.next();
        if (value) {
          if (!m.dither && who.kind !== 'neko') {
            m.palette = pickColors(idle, value.px);
            m.dither = makeDither(m.palette);
          }
          m.frames.push(m.dither ? m.dither(value.px) : new Uint8ClampedArray(value.px)); // Neko's sheet is dithered already
          m.times.push(value.ms);
        }
        if (done || m.frames.length >= LONGEST) finish(m);
      } catch (err) {
        console.warn('[nook] character picture:', err.message);
        finish(m);
      }
      await new Promise((r) => setTimeout(r)); // let the room keep drawing
    }
    busy = false;
  }
  function finish(m) {
    m.source?.return().catch(() => {});
    m.source = m.dither = null; // the color table is only needed while preparing
  }
  return {
    // Units in the room: about as tall as Neko, but never wider than the walkway.
    scale: Math.min(1.8 / (b.bottom - b.top), 1.35 / (b.right - b.left)) * SIZE,
    foot: 0.5 - b.bottom / SIZE,
    middle: 0.5 - (b.left + b.right) / 2 / SIZE,
    // Does it have pictures of its own for this mood?
    has: (name) => who.kind === 'drawn' || (who.kind === 'neko' ? !!NEKO[name] : who.kind === 'pack' && who.files.includes(name)),
    // Which way to face. Only Neko's sheet stays turned after a walk.
    walks: (name) => who.kind === 'neko' || (who.kind === 'pack' && sourceOf(name).startsWith('walk')),
    mirror: (name, left) =>
      left && (who.kind === 'neko' || (name.startsWith('walk') && who.flip !== false && sourceOf(name) !== 'walk-left')),
    mood(name) {
      const key = sourceOf(name);
      let m = ready.get(key);
      if (!m) {
        m = { frames: [], times: [], palette: null, dither: null, source: framesOf(key) };
      }
      ready.delete(key);
      ready.set(key, m);
      if (ready.size > KEEP) {
        const [oldest, old] = ready.entries().next().value;
        ready.delete(oldest);
        finish(old);
      }
      wanted = m;
      if (m.source) work();
      return m;
    },
    drop() {
      gone = true;
      for (const m of ready.values()) finish(m);
      room?.remove();
    },
  };
}

// Write one frame into the picture the 3D sprite shows.
export function paint(m, n, image) {
  const f = m.frames[n];
  if (!m.palette) return void image.data.set(f);
  for (let i = 0, p = 0; i < f.length; i++, p += 4) {
    const c = m.palette[f[i]];
    image.data[p + 3] = c ? 255 : 0;
    for (let k = 0; k < 3; k++) image.data[p + k] = c ? c[k] : 0;
  }
}
