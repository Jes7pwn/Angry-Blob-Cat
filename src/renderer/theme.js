// theme.js
// ------------------------------------------------------------
// The theme editor. A theme is just a list of colors:
//
//   { bg: '#15151c', accent: '#7c5cff', buddyBody: '#7c5cff', ... }
//
// applyTheme() copies each color into a CSS variable on the page
// (bg -> --bg, buddyBody -> --buddy-body). Every color in style.css
// and buddy.css reads those variables, so changing one variable
// recolors everything that uses it, instantly.
//
//   theme object --> CSS variables --> app + buddy colors
// ------------------------------------------------------------

// Each editable color: its key, the CSS variable it sets, and a friendly label.
const THEME_KEYS = [
  ['bg', '--bg', 'Background'],
  ['panel', '--panel', 'Panels'],
  ['text', '--text', 'Text'],
  ['muted', '--muted', 'Soft text'],
  ['accent', '--accent', 'Accent (buttons)'],
  ['you', '--you', 'Your messages'],
  ['buddyBody', '--buddy-body', 'Body'],
  ['buddyInner', '--buddy-inner', 'Inner ears / stripe'],
  ['buddyCheek', '--buddy-cheek', 'Cheeks'],
  ['buddyEye', '--buddy-eye', 'Eyes and mouth']
];

const THEME_PRESETS = {
  'Midnight Blob': {
    bg: '#15151c', panel: '#1f1f29', text: '#ececf1', muted: '#9a9ab0', accent: '#7c5cff', you: '#2c2a45',
    buddyBody: '#7c5cff', buddyInner: '#ff8fb8', buddyCheek: '#ff8fb8', buddyEye: '#15151c'
  },
  'Angry Red': {
    bg: '#1a1212', panel: '#261a1a', text: '#f3e9e9', muted: '#b09a9a', accent: '#ff5a4e', you: '#3d2323',
    buddyBody: '#ff6b5e', buddyInner: '#ffd0c9', buddyCheek: '#ffb3a8', buddyEye: '#1a1212'
  },
  'Sakura (light)': {
    bg: '#fff5f8', panel: '#ffe4ec', text: '#3a2a30', muted: '#8a6f78', accent: '#ff6fa3', you: '#ffd0e0',
    buddyBody: '#ffb3cf', buddyInner: '#ff6fa3', buddyCheek: '#ff8fb8', buddyEye: '#3a2a30'
  },
  'Mint Matcha': {
    bg: '#101a17', panel: '#17251f', text: '#e6f5ef', muted: '#8fb3a5', accent: '#3ddc97', you: '#1f3a2f',
    buddyBody: '#5be3a6', buddyInner: '#ffd166', buddyCheek: '#ff9f9f', buddyEye: '#101a17'
  },
  'Stinky Night': {
    bg: '#1b1a22', panel: '#25242e', text: '#f2f2f7', muted: '#a3a1b5', accent: '#b8f27c', you: '#33323f',
    buddyBody: '#34343f', buddyInner: '#f2f2f7', buddyCheek: '#ff9fb8', buddyEye: '#15151c'
  },
  'Lavender Skunk': {
    bg: '#f6f3ff', panel: '#ebe5ff', text: '#2e2a3d', muted: '#7a7393', accent: '#8b6cf0', you: '#ddd3ff',
    buddyBody: '#6b5a8e', buddyInner: '#fff8e7', buddyCheek: '#ffadc6', buddyEye: '#1e1a2a'
  },
  'Ocean Glass': {
    bg: '#0e1a24', panel: '#13263a', text: '#e7f3ff', muted: '#8fb0c9', accent: '#4cc3ff', you: '#1b3b58',
    buddyBody: '#57c7ff', buddyInner: '#ffe08a', buddyCheek: '#ff9fb8', buddyEye: '#0e1a24'
  },
  'Sunset Peach': {
    bg: '#fff6ef', panel: '#ffe9da', text: '#3d2a22', muted: '#93705f', accent: '#ff8a5b', you: '#ffd7c2',
    buddyBody: '#ffb38a', buddyInner: '#ff7a9a', buddyCheek: '#ff7a9a', buddyEye: '#3d2a22'
  },
  'Cyber Neon': {
    bg: '#0b0a14', panel: '#151327', text: '#f1edff', muted: '#9b93c9', accent: '#ff3df2', you: '#2a1f4d',
    buddyBody: '#20e3ff', buddyInner: '#ff3df2', buddyCheek: '#ff3df2', buddyEye: '#0b0a14'
  },
  'Coffee Cat': {
    bg: '#1c1612', panel: '#2a211b', text: '#f5ebe0', muted: '#b39d88', accent: '#d9a066', you: '#3d2f25',
    buddyBody: '#c08a5b', buddyInner: '#f5d0a9', buddyCheek: '#f0a28a', buddyEye: '#1c1612'
  },
  'Shadow Cat': {
    bg: '#0d0d10', panel: '#18181d', text: '#e8e8ee', muted: '#8a8a99', accent: '#f5c542', you: '#2a2a33',
    buddyBody: '#2b2b33', buddyInner: '#f5c542', buddyCheek: '#ff7a90', buddyEye: '#f5c542'
  }
};

const DEFAULT_PRESET = 'Midnight Blob';

// The preset each character starts with when you switch to it.
const CHARACTER_PRESETS = { cat: 'Midnight Blob', skunk: 'Stinky Night' };

// Fill any missing colors from the default preset, so old saved themes still work.
function completeTheme(theme) {
  return { ...THEME_PRESETS[DEFAULT_PRESET], ...(theme || {}) };
}

// Copy the colors into CSS variables on <html>.
function applyTheme(theme) {
  const t = completeTheme(theme);
  for (const [key, cssVar] of THEME_KEYS) {
    document.documentElement.style.setProperty(cssVar, t[key]);
  }
}

// Build the color pickers inside the Settings -> Theme tab.
// onChange(theme) is called every time you move a picker (for a live preview).
function buildThemeEditor({ grid, presetSelect, resetButton, theme, presetName, onChange }) {
  let current = completeTheme(theme);
  let preset = presetName || DEFAULT_PRESET;

  presetSelect.replaceChildren(
    ...Object.keys(THEME_PRESETS).map((name) => new Option(name, name)),
    new Option('Custom', 'Custom')
  );
  presetSelect.value = THEME_PRESETS[preset] ? preset : 'Custom';

  grid.replaceChildren();
  const inputs = {};
  for (const [key, , label] of THEME_KEYS) {
    const wrap = document.createElement('label');
    wrap.className = 'color';
    const input = document.createElement('input');
    input.type = 'color'; // Windows' own color picker
    input.value = current[key];
    input.addEventListener('input', () => {
      current = { ...current, [key]: input.value };
      presetSelect.value = 'Custom';
      onChange(current, 'Custom');
    });
    inputs[key] = input;
    wrap.append(input, document.createTextNode(label));
    grid.appendChild(wrap);
  }

  function usePreset(name) {
    if (!THEME_PRESETS[name]) return;
    preset = name;
    current = { ...THEME_PRESETS[name] };
    for (const [key] of THEME_KEYS) inputs[key].value = current[key];
    onChange(current, name);
  }

  presetSelect.onchange = () => usePreset(presetSelect.value);
  resetButton.onclick = () => usePreset(THEME_PRESETS[preset] ? preset : DEFAULT_PRESET);
  return {
    usePreset: (name) => { presetSelect.value = name; usePreset(name); },
    isCustom: () => presetSelect.value === 'Custom'
  };
}

window.applyTheme = applyTheme;
window.CHARACTER_PRESETS = CHARACTER_PRESETS;
window.THEME_PRESETS = THEME_PRESETS;
window.buildThemeEditor = buildThemeEditor;
