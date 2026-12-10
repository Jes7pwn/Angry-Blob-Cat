// pack-animate.js
// ------------------------------------------------------------
// 🎞️ Still pictures ─► animated character pack.
//
// You drew ONE still picture per mood (idle.png, angry.png, ...). This makes
// each one move with a small, fitting animation and saves it as a looping
// animated .webp (WebP keeps soft, see-through edges; GIF can't).
//
//   idle.png ──► gentle breathing        angry.png ──► shaking
//   happy.png ─► little hops             sleep.png ──► slow breathing + rising z z Z
//   talking.png + idle.png ──► mouth open / closed, like talking
//
// Every picture gets some empty space around it first, so a hop or a sway
// never gets cut off at the edge of the box.
//
// Used by Settings → Theme → "Animate my still pictures…" and by
//   node scripts/make-pack-from-stills.js <folder with pngs> <output folder>
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const FPS = 12;
const PAD = 0.12; // empty space added around the picture (12% each side)

// Which animation each mood gets. Tweak freely: [motion, seconds per loop]
const MOTIONS = {
  idle: ['breathe', 3], thinking: ['tilt', 2.5], talking: ['talk', 1], sleep: ['sleep', 4], waking: ['stretch', 1.5],
  yawn: ['stretch', 2], grabbed: ['shake', 0.5], angry: ['shake', 0.5], dizzy: ['wobble', 1.2], happy: ['hop', 0.8],
  love: ['bounce', 1.2], purr: ['sway', 1.6], startled: ['jump', 0.9], reading: ['breathe', 3], detective: ['peek', 2.4],
  typing: ['tap', 0.5], tinkering: ['tap', 0.7], vibing: ['sway', 1], painting: ['sway', 1.4], noted: ['jump', 1],
  plotting: ['lean', 2.4], stare: ['breathe', 3], lookaround: ['peek', 2.4], grooming: ['tilt', 1.6], focus: ['still', 1],
  walk: ['walk', 0.5], 'walk-left': ['walk', 0.5]
};

// Other names people use for the same thing.
const ALIASES = { scooting: 'walk-left', 'scoot-left': 'walk-left', 'scoot-right': 'walk', 'walk-right': 'walk', 'run-left': 'walk-left', run: 'walk' };

function normalName(file) {
  const base = path.basename(file).replace(/\.[^.]+$/, '').toLowerCase().trim().replace(/[\s_]+/g, '-').replace(/^\d+-/, '');
  return ALIASES[base] || base;
}

// One frame's position: { dx, dy (pixels), sx, sy (squash/stretch), rot (degrees) }
function pose(motion, t, size) {
  const s = Math.sin(t * Math.PI * 2);
  const u = size / 256; // movements are tuned for a 256 px picture
  switch (motion) {
    case 'breathe': return { sy: 1 + 0.012 * s, sx: 1 - 0.006 * s };
    case 'sleep': return { sy: 1 + 0.02 * s, sx: 1 - 0.01 * s };
    case 'tilt': return { rot: 2.2 * s };
    case 'lean': return { rot: 3 * s, dx: 2 * u * s };
    case 'peek': return { dx: 5 * u * Math.sin(t * Math.PI * 2), rot: -1.5 * s };
    case 'sway': return { rot: 4 * s };
    case 'shake': return { dx: 4 * u * Math.sign(Math.sin(t * Math.PI * 8)), rot: 0.8 * Math.sin(t * Math.PI * 8) };
    case 'wobble': return { rot: 7 * s, dx: 3 * u * s };
    case 'hop': { const h = Math.abs(Math.sin(t * Math.PI)); return { dy: -14 * u * h, sy: 1 + 0.04 * h, sx: 1 - 0.03 * h }; }
    case 'bounce': { const h = Math.abs(Math.sin(t * Math.PI * 2)); return { dy: -7 * u * h }; }
    case 'jump': { const h = t < 0.3 ? Math.sin((t / 0.3) * Math.PI) : 0; return { dy: -22 * u * h, sy: 1 + 0.05 * h }; }
    case 'tap': return { dy: 2 * u * Math.abs(s) };
    case 'stretch': { const h = Math.max(0, Math.sin(t * Math.PI)); return { sy: 1 + 0.06 * h, sx: 1 - 0.03 * h }; }
    case 'walk': { const h = Math.abs(Math.sin(t * Math.PI * 2)); return { dy: -8 * u * h, rot: 2.5 * Math.sin(t * Math.PI * 2) }; }
    case 'talk': return { sy: 1 + 0.008 * s };
    default: return {};
  }
}

// Put the picture on a bigger see-through canvas, moved/squashed/rotated around its feet.
async function drawFrame(sharp, srcPng, w, h, canvas, p) {
  const sx = p.sx || 1;
  const sy = p.sy || 1;
  const nw = Math.max(1, Math.round(w * sx));
  const nh = Math.max(1, Math.round(h * sy));
  let img = sharp(srcPng).resize(nw, nh, { fit: 'fill' });
  let bw = nw;
  let bh = nh;
  if (p.rot) {
    img = sharp(await img.png().toBuffer()).rotate(p.rot, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
    const meta = await sharp(await img.png().toBuffer()).metadata();
    bw = meta.width; bh = meta.height;
  }
  const buf = await img.png().toBuffer();
  // feet stay on the same line: bottom of the picture at the same height
  const left = Math.round((canvas - bw) / 2 + (p.dx || 0));
  const baseline = canvas - Math.round((canvas - h) / 2);          // where the feet are when standing still
  const top = Math.round(baseline - nh - (bh - nh) / 2 + (p.dy || 0));
  return sharp({ create: { width: canvas, height: canvas, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: buf, left: Math.max(0, left), top: Math.max(0, top) }])
    .raw().toBuffer();
}

// The floating "z z Z" for sleep, drawn on top.
function zzzOverlay(canvas, t) {
  const letters = [['z', 0, 16], ['z', 0.33, 20], ['Z', 0.66, 26]].map(([ch, off, fs]) => {
    const k = (t + off) % 1;
    const x = canvas * (0.66 + 0.12 * k);
    const y = canvas * (0.32 - 0.2 * k);
    return `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-weight="bold" font-size="${fs * canvas / 320}" fill="#9fb4ff" stroke="#1b2a5a" stroke-width="2" paint-order="stroke" opacity="${(1 - k).toFixed(2)}">${ch}</text>`;
  }).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}">${letters}</svg>`);
}

// Make one animated .webp. talkWith = the "mouth closed" picture for talking.
async function animateOne(sharp, file, motion, seconds, outFile, talkWith) {
  const meta = await sharp(file).metadata();
  const w = meta.width;
  const h = meta.height;
  const canvas = Math.round(Math.max(w, h) * (1 + PAD * 2));
  if (motion === 'still') {
    const one = await drawFrame(sharp, await sharp(file).png().toBuffer(), w, h, canvas, {});
    await sharp(one, { raw: { width: canvas, height: canvas, channels: 4 } }).webp({ quality: 92, alphaQuality: 100 }).toFile(outFile);
    return;
  }
  const n = Math.max(4, Math.round(seconds * FPS));
  const src = await sharp(file).ensureAlpha().png().toBuffer();
  const closed = talkWith ? await sharp(talkWith).ensureAlpha().resize(w, h, { fit: 'fill' }).png().toBuffer() : null;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    // talking: switch between mouth-open (talking.png) and mouth-closed (idle.png) pictures
    const pic = motion === 'talk' && closed && Math.floor(t * 6) % 2 === 1 ? closed : src;
    let frame = await drawFrame(sharp, pic, w, h, canvas, pose(motion, t, Math.max(w, h)));
    if (motion === 'sleep') {
      frame = await sharp(frame, { raw: { width: canvas, height: canvas, channels: 4 } })
        .composite([{ input: zzzOverlay(canvas, t) }]).raw().toBuffer();
    }
    frames.push(frame);
  }
  await sharp(Buffer.concat(frames), { raw: { width: canvas, height: canvas * n, channels: 4, pageHeight: canvas } })
    .webp({ loop: 0, delay: Array(n).fill(Math.round(1000 / FPS)), quality: 90, alphaQuality: 100, effort: 4 })
    .toFile(outFile);
}

// A head-and-shoulders crop of idle for the little avatar next to chat messages.
async function makeAvatar(sharp, idleFile, outFile) {
  const meta = await sharp(idleFile).metadata();
  const side = Math.round(Math.min(meta.width, meta.height) * 0.5); // head and shoulders
  const left = Math.round((meta.width - side) / 2);
  await sharp(idleFile).extract({ left, top: 0, width: side, height: side }).resize(160, 160).png().toFile(outFile);
}

// The whole folder. Returns { made: [names], skipped: [files], out }
async function animateFolder(inDir, outDir, { name = 'My character', onProgress = () => {} } = {}) {
  const sharp = require('sharp');
  const files = fs.readdirSync(inDir).filter((f) => /\.(png|webp|jpe?g)$/i.test(f));
  const byName = {};
  for (const f of files) {
    const key = normalName(f);
    if (!byName[key] || /\.png$/i.test(f)) byName[key] = path.join(inDir, f); // prefer .png if both
  }
  if (!byName.idle) throw new Error('No idle picture in that folder (idle.png). It is the one every other mood falls back to.');
  fs.mkdirSync(outDir, { recursive: true });
  const made = [];
  const skipped = files.filter((f) => !MOTIONS[normalName(f)] && normalName(f) !== 'avatar');
  const todo = Object.keys(byName).filter((k) => MOTIONS[k]);
  for (const [i, key] of todo.entries()) {
    onProgress(i + 1, todo.length, key);
    const [motion, seconds] = MOTIONS[key];
    await animateOne(sharp, byName[key], motion, seconds, path.join(outDir, `${key}.webp`), key === 'talking' ? byName.idle : null);
    made.push(key);
  }
  if (byName.avatar) fs.copyFileSync(byName.avatar, path.join(outDir, `avatar${path.extname(byName.avatar)}`));
  else await makeAvatar(sharp, byName.idle, path.join(outDir, 'avatar.png'));
  const hasLeft = !!byName['walk-left'];
  fs.writeFileSync(path.join(outDir, 'pack.json'), JSON.stringify({ name, flip: !hasLeft }, null, 2));
  return { made, skipped, out: outDir };
}

module.exports = { animateFolder, animateOne, normalName, MOTIONS, ALIASES };
