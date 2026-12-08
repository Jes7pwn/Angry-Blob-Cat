// look.js
// ------------------------------------------------------------
// "Look" settings: everything about the style that isn't a color.
// (Colors are in theme.js.)
//
//   look object ──► CSS variables + classes on <body> ──► style.css does the rest
//
//   font        --font            "Nunito Variable", "Segoe UI"...
//   fontSize    --font-size       14px
//   radius      --radius          bubble corner roundness
//   density     body.density-compact / -cozy / -roomy   (spacing)
//   bubble      body.bubble-rounded / -speech / -square / -minimal
//   glass       body.glass        see-through window (Windows 11 Mica/Acrylic)
//   background  --bg-image        your own picture behind the chat
//   buddySize   --buddy-size      the character at the top
//   animations  body.no-anim      turn motion off
// ------------------------------------------------------------

const LOOK_DEFAULTS = {
  font: 'Nunito Variable',
  fontSize: 14,
  radius: 16,
  density: 'cozy',
  bubble: 'rounded',
  glass: 'none',          // 'none' | 'mica' | 'acrylic'
  background: false,      // true = use the picture you chose
  backgroundDim: 0.55,    // how much the theme color covers the picture (0 = picture only)
  buddySize: 64,
  buddyBar: true,
  animations: true,
  avatars: true           // little face next to each answer
};

// Fonts: two cute rounded ones that ship with the app, plus fonts every Windows PC has.
const FONTS = [
  ['Nunito Variable', 'Nunito (rounded, comes with the app)'],
  ['Quicksand Variable', 'Quicksand (soft, comes with the app)'],
  ['Segoe UI Variable Text', 'Segoe UI Variable (Windows 11)'],
  ['Segoe UI', 'Segoe UI (Windows)'],
  ['Bahnschrift', 'Bahnschrift (clean, narrow)'],
  ['Trebuchet MS', 'Trebuchet MS'],
  ['Comic Sans MS', 'Comic Sans MS (silly)'],
  ['Cascadia Code', 'Cascadia Code (coder)'],
  ['Georgia', 'Georgia (serif)']
];

const completeLook = (look) => ({ ...LOOK_DEFAULTS, ...(look || {}) });

// backgroundUrl: data URL of your picture ('' if none)
function applyLook(look, backgroundUrl = '') {
  const l = completeLook(look);
  const root = document.documentElement.style;
  root.setProperty('--font', `"${l.font}", "Segoe UI", system-ui, sans-serif`);
  root.setProperty('--font-size', `${l.fontSize}px`);
  root.setProperty('--radius', `${l.radius}px`);
  root.setProperty('--buddy-size', `${l.buddySize}px`);
  root.setProperty('--bg-dim', `${Math.round(l.backgroundDim * 100)}%`);
  root.setProperty('--bg-image', l.background && backgroundUrl ? `url("${backgroundUrl}")` : 'none');

  const body = document.body.classList;
  // Remove the old choice of each kind, then add the new one.
  for (const c of [...body]) if (/^(density|bubble)-/.test(c)) body.remove(c);
  body.add(`density-${l.density}`, `bubble-${l.bubble}`);
  body.toggle('glass', l.glass !== 'none');
  body.toggle('has-bg', !!(l.background && backgroundUrl));
  body.toggle('no-anim', !l.animations);
  body.toggle('no-buddy-bar', !l.buddyBar);
  body.toggle('no-avatars', !l.avatars);
}

window.LOOK_DEFAULTS = LOOK_DEFAULTS;
window.LOOK_FONTS = FONTS;
window.completeLook = completeLook;
window.applyLook = applyLook;
