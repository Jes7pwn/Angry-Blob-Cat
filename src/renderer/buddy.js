// buddy.js
// ------------------------------------------------------------
// Angry Blob Cat: the buddy avatar. Used in TWO places:
//   1. the top of the chat window
//   2. the small floating buddy when you minimize
//
// Chibi style = big head, big shiny eyes, tiny features.
//
//        /\        /\        <- cat ears (twitch now and then)
//       /  \______/  \
//      |   \\    //   |      <- grumpy little eyebrows
//      |   (O)  (O)   |      <- big shiny eyes (blink)
//      |  ~~   w   ~~ |      <- blush, cat mouth, whiskers
//       \____________/
//
// States (set by what the assistant is doing):
//   idle     -> bobs, blinks, ears twitch
//   thinking -> eyes look up, dots float above
//   talking  -> mouth opens and closes
// Moods (sleeping, plotting, typing, angry...) are added on top by
// buddy-moods.js as "mood-..." classes; buddy.css shows the right parts.
//
// Colors come from the theme (⚙ Settings -> Theme), through CSS variables
// like --buddy-body. To use your own picture or GIF: Settings -> Theme ->
// "Choose avatar image". To draw your OWN buddy that still animates:
// Settings -> Theme -> "Your own design" (see docs/CUSTOM-DESIGN.md).
// ------------------------------------------------------------


// ---------- Extra faces and props for moods (see buddy-moods.js) ----------
//
// Each character's face sits in a slightly different spot, so the extras
// are drawn from a few measurements:
//   lx, rx = left/right eye centers   ey = eye height
//   mx, my = mouth center             cx = middle of the head   top = top of the head
// They're all hidden until a "mood-..." class on the buddy shows them (buddy.css).
function moodParts({ lx, rx, ey, mx, my, cx, top }) {
  const heart = (x, y, s) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 3 C0 -1 5 -2 6 2 C7 -2 12 -1 12 3 C12 7 6 10 6 12 C6 10 0 7 0 3 Z"/>`;
  const star = (x, y, r) => `<path transform="translate(${x} ${y})" d="M0 ${-r} L${r * 0.3} ${-r * 0.3} L${r} 0 L${r * 0.3} ${r * 0.3} L0 ${r} L${-r * 0.3} ${r * 0.3} L${-r} 0 L${-r * 0.3} ${-r * 0.3} Z"/>`;
  return `
  <g class="fx">
    <!-- eyes -->
    <g class="f-closed"><path d="M${lx - 9} ${ey} Q${lx} ${ey + 6} ${lx + 9} ${ey}"/><path d="M${rx - 9} ${ey} Q${rx} ${ey + 6} ${rx + 9} ${ey}"/></g>
    <g class="f-happy"><path d="M${lx - 9} ${ey + 3} Q${lx} ${ey - 8} ${lx + 9} ${ey + 3}"/><path d="M${rx - 9} ${ey + 3} Q${rx} ${ey - 8} ${rx + 9} ${ey + 3}"/></g>
    <g class="f-squeeze"><path d="M${lx - 8} ${ey - 7} L${lx + 6} ${ey} L${lx - 8} ${ey + 7}"/><path d="M${rx + 8} ${ey - 7} L${rx - 6} ${ey} L${rx + 8} ${ey + 7}"/></g>
    <g class="f-lids"><rect x="${lx - 12}" y="${ey - 12}" width="24" height="10" rx="3"/><rect x="${rx - 12}" y="${ey - 12}" width="24" height="10" rx="3"/></g>
    <g class="f-spiral">
      <circle cx="${lx}" cy="${ey}" r="12"/><circle cx="${rx}" cy="${ey}" r="12"/>
      <path class="spin" d="M${lx} ${ey} m0 -1 a1 1 0 1 1 -1 2 a3 3 0 1 1 4 -4 a5 5 0 1 1 -7 7 a8 8 0 1 1 11 -11"/>
      <path class="spin" d="M${rx} ${ey} m0 -1 a1 1 0 1 1 -1 2 a3 3 0 1 1 4 -4 a5 5 0 1 1 -7 7 a8 8 0 1 1 11 -11"/>
    </g>
    <g class="f-angry"><path d="M${lx - 13} ${ey - 24} L${lx + 9} ${ey - 13}"/><path d="M${rx + 13} ${ey - 24} L${rx - 9} ${ey - 13}"/></g>

    <!-- mouths -->
    <path class="m-smirk" d="M${mx - 8} ${my} Q${mx + 2} ${my + 5} ${mx + 9} ${my - 4}"/>
    <path class="m-frown" d="M${mx - 7} ${my + 4} Q${mx} ${my - 3} ${mx + 7} ${my + 4}"/>
    <path class="m-squiggle" d="M${mx - 8} ${my + 1} Q${mx - 4} ${my - 3} ${mx} ${my + 1} Q${mx + 4} ${my + 5} ${mx + 8} ${my + 1}"/>
    <ellipse class="m-yawn" cx="${mx}" cy="${my + 3}" rx="6" ry="8"/>
    <ellipse class="m-tongue" cx="${mx + 1}" cy="${my + 6}" rx="3.5" ry="4"/>

    <!-- props -->
    <g class="p-zzz"><text x="${cx + 28}" y="${top + 8}">z</text><text x="${cx + 38}" y="${top - 2}">z</text><text x="${cx + 50}" y="${top - 14}">Z</text></g>
    <g class="p-laptop">
      <path class="screen" d="M${cx - 24} ${my + 2} L${cx + 24} ${my + 2} L${cx + 20} ${my + 22} L${cx - 20} ${my + 22} Z"/>
      <rect class="glow" x="${cx - 19}" y="${my + 5}" width="38" height="13" rx="2"/>
      <rect class="base" x="${cx - 30}" y="${my + 21}" width="60" height="5" rx="2"/>
      <ellipse class="paw paw-l" cx="${cx - 13}" cy="${my + 21}" rx="6" ry="4"/>
      <ellipse class="paw paw-r" cx="${cx + 13}" cy="${my + 21}" rx="6" ry="4"/>
    </g>
    <g class="p-wrench">
      <path class="tool" d="M${cx + 44} ${my + 18} L${cx + 58} ${my - 2} m-4 -6 a6 6 0 1 0 8 6 l-4 -1 z"/>
      <g class="spark">${star(cx + 60, my - 14, 4)}${star(cx + 50, my - 20, 3)}</g>
    </g>
    <g class="p-magnifier"><circle cx="${rx + 6}" cy="${ey + 2}" r="13"/><path d="M${rx + 15} ${ey + 12} L${rx + 26} ${ey + 24}"/></g>
    <g class="p-glasses"><rect x="${lx - 12}" y="${ey - 9}" width="24" height="18" rx="6"/><rect x="${rx - 12}" y="${ey - 9}" width="24" height="18" rx="6"/><path d="M${lx + 12} ${ey} L${rx - 12} ${ey}"/></g>
    <g class="p-headphones">
      <path class="band" d="M${lx - 20} ${ey - 4} C${lx - 22} ${top - 22} ${rx + 22} ${top - 22} ${rx + 20} ${ey - 4}"/>
      <rect x="${lx - 27}" y="${ey - 10}" width="11" height="20" rx="5"/><rect x="${rx + 16}" y="${ey - 10}" width="11" height="20" rx="5"/>
      <g class="notes"><text x="${cx + 40}" y="${top + 4}">♪</text><text x="${cx - 52}" y="${top + 10}">♫</text></g>
    </g>
    <g class="p-hearts">${heart(cx - 34, top - 6, 1.1)}${heart(cx + 18, top - 14, 1.4)}${heart(cx + 40, top + 2, 0.9)}</g>
    <g class="p-anger"><path d="M${cx + 30} ${top + 10} q4 -2 4 -8 M${cx + 40} ${top + 10} q-4 -2 -4 -8 M${cx + 30} ${top + 14} q4 2 4 8 M${cx + 40} ${top + 14} q-4 2 -4 8"/></g>
    <g class="p-sparkles">${star(cx - 46, top + 6, 6)}${star(cx + 48, top - 4, 7)}${star(cx + 30, top - 16, 4)}</g>
    <text class="p-bang" x="${cx + 30}" y="${top - 2}">!</text>
    <g class="p-brush"><path class="handle" d="M${cx + 40} ${my + 20} L${cx + 58} ${my - 8}"/><ellipse class="tip" cx="${cx + 59}" cy="${my - 10}" rx="3" ry="6" transform="rotate(32 ${cx + 59} ${my - 10})"/>
      <g class="paint"><circle cx="${cx - 46}" cy="${my - 6}" r="3"/><circle cx="${cx - 40}" cy="${my + 4}" r="2.5"/><circle cx="${cx - 52}" cy="${my + 4}" r="2"/></g></g>
    <g class="p-bulb"><circle cx="${cx}" cy="${top - 12}" r="8"/><rect x="${cx - 4}" y="${top - 5}" width="8" height="5" rx="1"/></g>
    <path class="p-sweat" d="M${rx + 18} ${ey - 16} q4 7 0 10 q-4 -3 0 -10 z"/>
    <g class="p-headband"><rect x="${lx - 22}" y="${ey - 30}" width="${rx - lx + 44}" height="7" rx="3"/><path d="M${rx + 20} ${ey - 27} l12 -6 M${rx + 20} ${ey - 25} l13 3"/></g>
    <ellipse class="p-paw" cx="${mx + 14}" cy="${my + 4}" rx="8" ry="6"/>
    <text class="p-purr" x="${cx + 32}" y="${top + 2}">♪</text>
    <text class="p-hehe" x="${cx + 26}" y="${top + 4}">heh</text>
  </g>`;
}

const BUDDY_SVG = `
<svg viewBox="0 -6 140 136" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="dots">
    <circle cx="104" cy="8" r="4"/><circle cx="116" cy="2" r="4"/><circle cx="128" cy="-2" r="4"/>
  </g>
  <g class="body">
    <ellipse class="shadow" cx="70" cy="124" rx="40" ry="5"/>

    <!-- ears: outer triangle + pink inside -->
    <g class="ear ear-left">
      <path class="ear-outer" d="M22 52 L26 10 L58 34 Z"/>
      <path class="ear-inner" d="M29 44 L31 20 L50 35 Z"/>
    </g>
    <g class="ear ear-right">
      <path class="ear-outer" d="M118 52 L114 10 L82 34 Z"/>
      <path class="ear-inner" d="M111 44 L109 20 L90 35 Z"/>
    </g>

    <!-- the squishy blob body (wide and short = chibi) -->
    <path class="blob" d="M70 28 C112 28 128 56 128 82 C128 110 106 120 70 120 C34 120 12 110 12 82 C12 56 28 28 70 28 Z"/>

    <!-- grumpy brows -->
    <g class="brows">
      <path class="brow" d="M38 56 L58 63"/>
      <path class="brow" d="M102 56 L82 63"/>
    </g>

    <!-- big chibi eyes with shine -->
    <g class="eyes">
      <ellipse class="eye" cx="49" cy="76" rx="10" ry="12"/>
      <ellipse class="eye" cx="91" cy="76" rx="10" ry="12"/>
      <circle class="shine" cx="53" cy="71" r="3.5"/>
      <circle class="shine" cx="95" cy="71" r="3.5"/>
      <circle class="shine" cx="46" cy="81" r="1.6"/>
      <circle class="shine" cx="88" cy="81" r="1.6"/>
    </g>

    <ellipse class="cheek" cx="30" cy="94" rx="9" ry="5"/>
    <ellipse class="cheek" cx="110" cy="94" rx="9" ry="5"/>

    <!-- whiskers -->
    <g class="whiskers">
      <path d="M22 88 L4 84"/><path d="M22 94 L4 96"/>
      <path d="M118 88 L136 84"/><path d="M118 94 L136 96"/>
    </g>

    <!-- cat mouth ("w" shape) and an open mouth used while talking -->
    <path class="mouth-w" d="M62 94 Q66 100 70 94 Q74 100 78 94"/>
    <ellipse class="mouth-open" cx="70" cy="98" rx="6" ry="5"/>
    ${moodParts({ lx: 49, rx: 91, ey: 76, mx: 70, my: 95, cx: 70, top: 28 })}
  </g>
</svg>`;

// Stinky Blob Skunk: round ears, a white stripe down its head, white
// rings around its eyes (so they show on a dark body), and a huge fluffy
// striped tail that sways behind it.
//
//                   ___
//     o    o       /   \    <- fluffy tail (sways)
//    ( |stripe| ) / /|\ |
//    ( (O)  (O) )/ / | /
//    (    v     )___/
//
const SKUNK_SVG = `
<svg viewBox="0 -6 140 136" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <g class="dots">
    <circle cx="20" cy="8" r="4"/><circle cx="10" cy="2" r="4"/><circle cx="0" cy="-2" r="4"/>
  </g>
  <g class="body">
    <ellipse class="shadow" cx="66" cy="124" rx="44" ry="5"/>

    <!-- big fluffy tail, behind the body -->
    <g class="tail">
      <path class="tail-outer" d="M92 112 C124 112 140 88 138 58 C136 28 116 6 96 10 C82 13 80 28 90 36 C104 44 112 58 108 76 C104 94 92 102 84 108 Z"/>
      <path class="tail-stripe" d="M100 100 C120 96 130 76 128 56 C126 34 112 18 99 19 C110 30 118 46 117 64 C116 82 108 94 100 100 Z"/>
    </g>

    <!-- round ears -->
    <g class="ear ear-left">
      <circle class="ear-outer" cx="34" cy="38" r="11"/>
      <circle class="ear-inner" cx="34" cy="38" r="5.5"/>
    </g>
    <g class="ear ear-right">
      <circle class="ear-outer" cx="94" cy="38" r="11"/>
      <circle class="ear-inner" cx="94" cy="38" r="5.5"/>
    </g>

    <path class="blob" d="M64 30 C100 30 116 56 116 82 C116 108 98 120 64 120 C30 120 12 108 12 82 C12 56 28 30 64 30 Z"/>

    <!-- white stripe from the top of the head down between the eyes -->
    <path class="stripe" d="M56 31 Q64 26 72 31 L68 66 Q64 70 60 66 Z"/>

    <!-- soft, sleepy-smug brows -->
    <g class="brows">
      <path class="brow" d="M34 58 Q42 54 50 58"/>
      <path class="brow" d="M78 58 Q86 54 94 58"/>
    </g>

    <!-- eye rings make the eyes pop on a dark body -->
    <ellipse class="eye-ring" cx="43" cy="76" rx="13" ry="15"/>
    <ellipse class="eye-ring" cx="85" cy="76" rx="13" ry="15"/>
    <g class="eyes">
      <ellipse class="eye" cx="43" cy="77" rx="9.5" ry="11.5"/>
      <ellipse class="eye" cx="85" cy="77" rx="9.5" ry="11.5"/>
      <circle class="shine" cx="47" cy="72" r="3.5"/>
      <circle class="shine" cx="89" cy="72" r="3.5"/>
      <circle class="shine" cx="40" cy="82" r="1.6"/>
      <circle class="shine" cx="82" cy="82" r="1.6"/>
    </g>

    <ellipse class="cheek" cx="24" cy="96" rx="8" ry="5"/>
    <ellipse class="cheek" cx="104" cy="96" rx="8" ry="5"/>

    <!-- little pink nose and a smug smile -->
    <ellipse class="nose" cx="64" cy="92" rx="4" ry="3"/>
    <path class="mouth-w" d="M57 98 Q64 104 71 98"/>
    <ellipse class="mouth-open" cx="64" cy="101" rx="6" ry="5"/>
    ${moodParts({ lx: 43, rx: 85, ey: 77, mx: 64, my: 99, cx: 64, top: 30 })}
  </g>
</svg>`;

// All the characters you can pick in Settings -> Theme.
// To add your own animal: draw an SVG that uses the same class names
// (blob, ear, eyes, eye, mouth-w, mouth-open, dots...) so the
// animations and theme colors work, then add it here.
const CHARACTERS = {
  cat: {
    name: 'Angry Blob Cat',
    svg: BUDDY_SVG,
    greeting: 'Hmph. What do you need?',
    persona: 'a grumpy-but-lovable chibi cat blob. Add a little cat attitude ("hmph", "mrrp") now and then.'
  },
  skunk: {
    name: 'Stinky Blob Skunk',
    svg: SKUNK_SVG,
    greeting: 'Sniff sniff. Smells like a task!',
    persona: 'a smug, laid-back chibi skunk blob who jokes about being "a little stinky" and fluffs its tail when proud. Keep the jokes light.'
  }
};

// ---------- Your own design (an SVG you drew) ----------
//
//   your-design.svg ──► clean it (no scripts, links or <style>)
//                   ──► find the parts by name (class or id: blob, eyes...)
//                   ──► add the mood faces/props at your eye & mouth spots
//                   ──► used instead of the built-in drawing
//
// The template is in assets/templates/ (Settings -> Theme -> Save template).

// Part names the animations and theme colors look for.
const PART_NAMES = ['dots', 'body', 'shadow', 'ear', 'ear-left', 'ear-right', 'ear-outer', 'ear-inner',
  'blob', 'brows', 'brow', 'eyes', 'eye', 'shine', 'cheek', 'whiskers', 'mouth-w', 'mouth-open',
  'tail', 'tail-outer', 'tail-stripe', 'stripe', 'eye-ring', 'nose'];
const NEEDED_PARTS = ['body', 'eyes', 'mouth-w'];

let customDesign = null; // the cleaned-up SVG text, or null for the built-in drawing

// Turns the SVG file text into a buddy drawing. Returns { svg, missing }
// (missing = important part names it couldn't find) or throws an Error.
function prepareDesign(text) {
  // 1. Clean it: SVG shapes only. No scripts, links, web content or <style>
  //    (a <style> inside would restyle the whole app).
  const clean = window.DOMPurify.sanitize(text, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['style', 'foreignObject', 'a', 'script'],
    ADD_ATTR: ['style', 'id', 'class'], // keep your own colors (style="fill:...") and part names
    RETURN_DOM: false
  });
  const doc = new DOMParser().parseFromString(clean, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    throw new Error('That file isn\'t a valid SVG drawing.');
  }

  //    Pictures inside must be embedded (data:...), never loaded from the web.
  for (const img of svg.querySelectorAll('image')) {
    const src = img.getAttribute('href') || img.getAttribute('xlink:href') || '';
    if (!/^data:image\//i.test(src)) img.remove();
  }

  // 2. Find parts by id too (Figma and Inkscape name layers with ids):
  //    id="blob", id="eye-1", id="Mouth W" all count.
  for (const el of svg.querySelectorAll('[id]')) {
    const name = el.id.toLowerCase().trim().replace(/[\s_]+/g, '-').replace(/-?(\d+|copy)$/, '');
    if (PART_NAMES.includes(name)) el.classList.add(name);
    if (name === 'ear-left' || name === 'ear-right') el.classList.add('ear');
  }

  //    The app's safety rules (CSP) ignore style="..." written in HTML, so we
  //    park your colors in data-own-style and apply them with code later.
  for (const el of svg.querySelectorAll('[style]')) {
    el.setAttribute('data-own-style', el.getAttribute('style'));
    el.removeAttribute('style');
  }

  // 3. Fit the app's box: keep the viewBox, drop fixed width/height.
  if (!svg.getAttribute('viewBox')) {
    const w = parseFloat(svg.getAttribute('width')) || 140;
    const h = parseFloat(svg.getAttribute('height')) || 136;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.setAttribute('aria-hidden', 'true');

  // 4. No "body" group? Put everything (except the thinking dots) in one,
  //    so the whole buddy still bobs.
  let body = svg.querySelector('.body');
  if (!body) {
    body = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    body.setAttribute('class', 'body');
    for (const child of [...svg.childNodes]) {
      if (child.nodeType === 1 && (child.classList.contains('dots') || /^(defs|title|desc|metadata)$/i.test(child.nodeName))) continue;
      body.appendChild(child);
    }
    svg.appendChild(body);
  }

  // 5. Add the mood faces and props (Zzz, >.<, laptop...) where you said
  //    the eyes and mouth are (data-left-eye="49 76" on the <svg> line).
  const point = (attr, fallback) => {
    const nums = (svg.getAttribute(attr) || '').split(/[\s,]+/).map(Number);
    return nums.length === 2 && nums.every(Number.isFinite) ? nums : fallback;
  };
  const [lx, ey] = point('data-left-eye', [49, 76]);
  const [rx] = point('data-right-eye', [91, 76]);
  const [mx, my] = point('data-mouth', [(lx + rx) / 2, ey + 19]);
  const [cx, top] = point('data-top', [(lx + rx) / 2, ey - 48]);
  const fx = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${moodParts({ lx, rx, ey, mx, my, cx, top })}</svg>`, 'image/svg+xml');
  body.appendChild(doc.importNode(fx.documentElement.firstElementChild, true));

  const missing = NEEDED_PARTS.filter((p) => !svg.querySelector(`.${p}`));
  return { svg: new XMLSerializer().serializeToString(svg), missing };
}

// Called by each window with the saved design text (or null to go back).
function setCustomDesign(text) {
  customDesign = null;
  if (!text) return null;
  try {
    const result = prepareDesign(text);
    customDesign = result.svg;
    return result;
  } catch (err) {
    console.warn('Custom design not used:', err.message);
    return { error: err.message };
  }
}

// ---------- 🎞️ Animated character pack (your own GIF / WebP / PNG per state) ----------
//
//   a folder:  idle.gif  thinking.webp  talking.gif  sleep.png  angry.gif  ...
//
// The buddy shows ONE picture at a time. Which one? The same rules as the
// built-in cat: buddy-moods.js puts one "mood-..." class on the buddy, and
// main.js sets idle / thinking / talking. We watch those classes and swap
// the picture. A missing file falls back to a close one:
//
//   love ─► happy ─► (the current state: idle / thinking / talking)
//
// Full list and guide: docs/CHARACTER-PACK.md
const PACK_STATES = ['idle', 'thinking', 'talking', 'walk', 'walk-left', 'sleep', 'waking', 'yawn',
  'grabbed', 'angry', 'dizzy', 'happy', 'love', 'purr', 'startled',
  'reading', 'detective', 'typing', 'tinkering', 'vibing', 'painting', 'noted', 'plotting',
  'stare', 'lookaround', 'grooming', 'focus', 'avatar'];
// Where each one falls back to. "base" = the current idle / thinking / talking picture.
const PACK_FALLBACK = {
  thinking: 'idle', talking: 'idle', walk: 'base', 'walk-left': 'walk', avatar: 'idle',
  sleep: 'base', waking: 'base', yawn: 'sleep',
  grabbed: 'startled', angry: 'base', dizzy: 'grabbed', happy: 'base', love: 'happy', purr: 'happy', startled: 'base',
  reading: 'base', detective: 'reading', typing: 'base', tinkering: 'typing', vibing: 'happy', painting: 'tinkering',
  noted: 'base', plotting: 'base', stare: 'base', lookaround: 'base', grooming: 'base', focus: 'base'
};
let characterPack = null; // { name, flip, files: { idle: dataUrl, ... } } or null

function setCharacterPack(pack) {
  characterPack = pack && pack.files && pack.files.idle ? pack : null;
  return characterPack;
}

// Which file shows for this state/mood? Returns { key, src } (key = the file actually used).
function resolvePack(want, base = 'idle', pack = characterPack) {
  if (!pack) return null;
  let key = want;
  for (let hops = 0; hops < 8 && key; hops++) {
    if (pack.files[key]) return { key, src: pack.files[key] };
    const next = PACK_FALLBACK[key];
    key = next === 'base' ? (base !== want ? base : 'idle') : next;
  }
  return { key: 'idle', src: pack.files.idle };
}

function packView(container, pack) {
  const img = document.createElement('img');
  img.className = 'pack-img';
  img.alt = pack.name || 'buddy';
  img.draggable = false;
  container.replaceChildren(img);
  container.classList.add('pack');
  container.classList.toggle('pack-walk', !!pack.files.walk);
  container.classList.toggle('pack-noflip', pack.flip === false);
  const update = () => {
    const cls = container.classList;
    const base = cls.contains('talking') ? 'talking' : cls.contains('thinking') ? 'thinking' : 'idle';
    const mood = [...cls].find((c) => c.startsWith('mood-'))?.slice(5);
    const walking = cls.contains('scooting') ? (cls.contains('left') ? 'walk-left' : 'walk') : '';
    const want = container.classList.contains('static') ? 'avatar' : mood || walking || base;
    const hit = resolvePack(want, base, pack);
    // Mirror only when walking left with the right-facing "walk" picture (not your own walk-left).
    container.classList.toggle('pack-mirror', want === 'walk-left' && hit.key === 'walk' && pack.flip !== false);
    if (img.dataset.key !== hit.key) { img.dataset.key = hit.key; img.src = hit.src; } // same file = keep its animation running
  };
  update();
  const watcher = new MutationObserver(update);
  watcher.observe(container, { attributes: true, attributeFilter: ['class'] });
  container._packWatcher = watcher;
}

// Put a buddy into `container`. `image` is an optional data URL of your own picture.
// Returns an object with setState('idle' | 'thinking' | 'talking').
function createBuddy(container, image, character = 'cat') {
  const ch = CHARACTERS[character] || CHARACTERS.cat;
  container.classList.remove(...Object.keys(CHARACTERS));
  container.classList.add('buddy', 'idle', character);
  container._packWatcher?.disconnect();
  container.classList.remove('pack', 'pack-walk', 'pack-noflip');
  if (characterPack) {
    // 🎞️ Your animated character pack wins over everything else.
    packView(container, characterPack);
  } else if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = ch.name;
    img.className = 'buddy-img';
    container.replaceChildren(img);
  } else {
    // Your own design (already cleaned by prepareDesign), or our built-in drawing.
    container.innerHTML = customDesign || ch.svg;
    // Your own colors (style="fill:...") go back on, through code.
    for (const el of container.querySelectorAll('[data-own-style]')) el.style.cssText = el.dataset.ownStyle;
  }
  return {
    setState(state) {
      container.classList.remove('idle', 'thinking', 'talking');
      container.classList.add(state);
    }
  };
}

window.createBuddy = createBuddy;
window.setCustomDesign = setCustomDesign;
window.setCharacterPack = setCharacterPack;
window.resolvePack = resolvePack;
window.PACK_STATES = PACK_STATES;
window.prepareDesign = prepareDesign;
window.CHARACTERS = CHARACTERS;
