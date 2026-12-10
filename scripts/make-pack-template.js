// scripts/make-pack-template.js
// Makes the placeholder pictures in assets/templates/character-pack/
// (one small looping GIF per mood, with its name written on it), so you can
// see which file shows when. Run:  node scripts/make-pack-template.js
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const OUT = path.join(__dirname, '..', 'assets', 'templates', 'character-pack');
const SIZE = 256;
const FRAMES = 8;

// name: [color, emoji-free label, motion]   motion = how the placeholder moves
const STATES = {
  idle: ['#7c5cff', 'idle', 'bob'], thinking: ['#5c8dff', 'thinking...', 'dots'], talking: ['#3fbf7f', 'talking', 'mouth'],
  walk: ['#7c5cff', 'walk ->', 'hop'], sleep: ['#4a4a7a', 'sleep zZ', 'breathe'], waking: ['#9c7cff', 'waking', 'stretch'],
  yawn: ['#6a5ccc', 'yawn', 'mouth'], grabbed: ['#ff9f43', '>.< grabbed', 'shake'], angry: ['#ff4d4d', 'ANGRY', 'shake'],
  dizzy: ['#c08cff', 'dizzy @@', 'spin'], happy: ['#ffc94d', 'happy ^^', 'hop'], love: ['#ff6fae', 'love <3', 'bob'],
  purr: ['#ff8fb8', 'purr ~', 'breathe'], startled: ['#ffe14d', 'startled !', 'jump'], reading: ['#4dc3ff', 'reading', 'bob'],
  detective: ['#4d9fff', 'detective', 'sway'], typing: ['#4dffb8', 'typing', 'mouth'], tinkering: ['#ffb84d', 'tinkering', 'sway'],
  vibing: ['#b84dff', 'vibing', 'sway'], painting: ['#ff7f4d', 'painting', 'sway'], noted: ['#fff04d', 'noted!', 'jump'],
  plotting: ['#8f4dff', 'plotting', 'sway'], stare: ['#7c5cff', 'stare', 'sway'], lookaround: ['#7c5cff', 'look around', 'sway'],
  grooming: ['#ff8fb8', 'grooming', 'bob'], focus: ['#5a5a6a', 'focus', 'none']
};

function frame(color, label, motion, i) {
  const t = (i / FRAMES) * Math.PI * 2;
  let dy = 0; let dx = 0; let sx = 1; let sy = 1; let rot = 0; let mouth = 4;
  if (motion === 'bob') dy = Math.sin(t) * 6;
  if (motion === 'hop') dy = -Math.abs(Math.sin(t)) * 18;
  if (motion === 'jump') dy = i < 2 ? -24 : 0;
  if (motion === 'shake') dx = (i % 2 ? 6 : -6);
  if (motion === 'sway') rot = Math.sin(t) * 8;
  if (motion === 'spin') rot = (i / FRAMES) * 360;
  if (motion === 'breathe') { sx = 1 + Math.sin(t) * 0.04; sy = 1 - Math.sin(t) * 0.04; }
  if (motion === 'stretch') { sy = 1 + Math.abs(Math.sin(t)) * 0.12; sx = 1 - Math.abs(Math.sin(t)) * 0.06; }
  if (motion === 'mouth') mouth = 4 + Math.abs(Math.sin(t * 2)) * 10;
  const dots = motion === 'dots' ? [0, 1, 2].map((d) => `<circle cx="${100 + d * 28}" cy="40" r="7" fill="#fff" opacity="${(i + d) % 3 === 0 ? 1 : 0.35}"/>`).join('') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">
    ${dots}
    <g transform="translate(${128 + dx} ${150 + dy}) rotate(${rot}) scale(${sx} ${sy})">
      <ellipse rx="78" ry="62" fill="${color}"/>
      <circle cx="-26" cy="-10" r="8" fill="#15151c"/><circle cx="26" cy="-10" r="8" fill="#15151c"/>
      <ellipse cx="0" cy="18" rx="12" ry="${mouth / 2}" fill="#15151c"/>
    </g>
    <text x="128" y="240" font-family="Arial, sans-serif" font-size="24" font-weight="bold" text-anchor="middle" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${label.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text>
  </svg>`;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, [color, label, motion]] of Object.entries(STATES)) {
    const raws = [];
    for (let i = 0; i < FRAMES; i++) raws.push(await sharp(Buffer.from(frame(color, label, motion, i))).ensureAlpha().raw().toBuffer());
    await sharp(Buffer.concat(raws), { raw: { width: SIZE, height: SIZE * FRAMES, channels: 4, pageHeight: SIZE } })
      .gif({ loop: 0, delay: Array(FRAMES).fill(110) })
      .toFile(path.join(OUT, `${name}.gif`));
  }
  // The small still picture next to each chat message.
  await sharp(Buffer.from(frame('#7c5cff', 'avatar', 'none', 0))).png().toFile(path.join(OUT, 'avatar.png'));
  console.log('Made', Object.keys(STATES).length + 1, 'placeholders in', OUT);
})();
