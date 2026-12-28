// The nook's lists: what objects can open, what your character says, looks, frames and starting rooms.
// room.js builds the 3D room from these.

// ---------- What an object can open ----------
// The words here (chat, music, ...) are the only ones src/nook.js answers to.
// icon: 8 rows of 8 pixels, written as hex. mood: what the character acts out.
export const FEATURES = {
  chat: { n: 'Chat', icon: '7e81a5818199427e', mood: 'talking' },
  models: { n: 'Models', icon: '3c7edbffffdb7e3c', mood: 'thinking' },
  music: { n: 'YouTube Music', icon: '1f11111111377362', mood: 'vibing' },
  mymusic: { n: 'My music', icon: '0c0e0b0878f87000', mood: 'vibing' },
  memory: { n: 'Memory and Obsidian', icon: 'eeaaaaaaaaaaeeff', mood: 'reading' },
  files: { n: 'PC files', icon: '70ff8181818181ff', mood: 'reading' },
  images: { n: 'Pictures and videos', icon: 'ff8185858999bdff', mood: 'painting' },
  three: { n: '3D, Blender and Meshy', icon: '3c66c3a599a5663c', mood: 'tinkering' },
  google: { n: 'Google', icon: '66ff81ada581b5ff', mood: 'reading' },
  web: { n: 'Web search', icon: '3c4299a1a19a4c03', mood: 'thinking' },
  learn: { n: 'Learn', icon: 'ff8191b9918199ff', mood: 'reading' },
  actions: { n: 'Actions', icon: '0c1c387efe387060', mood: 'tinkering' },
  agents: { n: 'Helpers', icon: '005a7edb7e3c2466', mood: 'happy' },
  rest: { n: 'Unload the model', icon: '1c38707070713f1e', mood: 'sleep' },
  code: { n: 'Code and Python', icon: '0024428181422400', mood: 'typing' },
  github: { n: 'GitHub', icon: '427effdbff7e3c66', mood: 'typing' },
  system: { n: 'System info', icon: 'ff81a5bd8181ff3c', mood: 'thinking' },
  settings: { n: 'Settings', icon: '183c7ee7e77e3c18', mood: 'thinking' },
  none: { n: 'Nothing, just decoration', icon: '0066ffff7e3c1800', mood: 'happy' },
};
export const NEKO = {
  chat: 'Finally. Sit down, tell me things.',
  models: 'This is my brain. Don\u2019t lick it.',
  music: 'I pick the next song. Hmph.',
  mymusic: 'You own a lot of the same album.',
  memory: 'I wrote it all down. Mostly.',
  files: 'Only the drawers you unlocked.',
  images: 'I paint. You say \u201cwow\u201d.',
  three: 'Careful, that one is still warm.',
  google: 'You have a thing. At a time.',
  web: 'I can see everyone\u2019s homepage from here.',
  learn: 'Same formula again. That\u2019s how it sticks.',
  actions: 'Big lever. Obviously I pull it.',
  agents: 'My staff. They work for treats.',
  rest: 'Wake me when you need me. Mrrp.',
  code: 'It\u2019s a missing comma.',
  github: 'Not related to me. I checked.',
  system: 'It\u2019s warm in there. I like it.',
  settings: 'Don\u2019t touch the walking speed.',
  none: 'It just sits there. Respect.',
};

// ---------- Looks ----------
export const LOOKS = {
  alley: {
    n: 'Brick alley',
    wall: '#9a5546',
    wall2: '#80443b',
    wk: 'brick',
    floor: '#6d7480',
    floor2: '#5d6470',
    fk: 'cobble',
    trim: '#4a3127',
    sun: '#fff0dc',
    sunI: 1.8,
    sky: '#dfe6f0',
    amb: 1.6,
    lamp: '#ffcf96',
    li: 4,
  },
  library: {
    n: 'Old library',
    wall: '#7a4c2c',
    wall2: '#643c22',
    wk: 'panel',
    floor: '#8f5a35',
    floor2: '#7a4a2a',
    fk: 'wood',
    trim: '#4b2c1a',
    sun: '#ffeed6',
    sunI: 1.7,
    sky: '#fff0dc',
    amb: 1.3,
    lamp: '#ffc584',
    li: 7,
  },
  cozy: {
    n: 'Cozy bedroom',
    wall: '#5f9c94',
    wall2: '#4d847e',
    wk: 'stripe',
    floor: '#b67c4e',
    floor2: '#a56d42',
    fk: 'wood',
    trim: '#f1dfb9',
    sun: '#ffe2b8',
    sunI: 2.2,
    sky: '#cfeee9',
    amb: 1.5,
    lamp: '#ffcf96',
    li: 3,
  },
  arcade: {
    n: 'Retro arcade',
    wall: '#23405c',
    wall2: '#1c354e',
    wk: 'panel',
    floor: '#8a2f45',
    floor2: '#7a263c',
    fk: 'carpet',
    trim: '#ffb52e',
    sun: '#ffe9d0',
    sunI: 1.7,
    sky: '#a8d8ea',
    amb: 1.5,
    lamp: '#8fe9e4',
    li: 5,
  },
};

// ---------- The window edge ----------
export const SHAPES = { gothic: 'Pointed arch', round: 'Round arch', shop: 'Shopfront with door', plain: 'Plain rectangle' };
export const DECOS = {
  scrolls: 'Glowing scrolls',
  roses: 'Climbing roses',
  ivy: 'Ivy',
  paws: 'Cat paws',
  lanterns: 'Lanterns',
  none: 'None',
};
export const BASES = { swirl: 'Swirls and a button', lattice: 'Iron lattice', panels: 'Wood panels', plain: 'Plain' };
export const PRESETS = {
  alley: { inside: 'alley', shape: 'round', frame: '#4a3127', trim: '#d9a94e', deco: 'lanterns', base: 'panels', sign: '{who} Alley' },
  library: { inside: 'library', shape: 'gothic', frame: '#46301f', trim: '#d9a94e', deco: 'scrolls', base: 'swirl', sign: '' },
  shop: { inside: 'library', shape: 'shop', frame: '#1f4a40', trim: '#d9a94e', deco: 'roses', base: 'lattice', sign: '{who} Bookstore' },
};
export const FRAMES_C = {
  '#4a3127': 'brown',
  '#46301f': 'dark walnut',
  '#1f4a40': 'bottle green',
  '#2b3f66': 'navy',
  '#7a2b33': 'wine red',
  '#ece0c6': 'cream',
  '#25262e': 'black',
};
export const TRIMS_C = {
  '#d9a94e': 'gold',
  '#c7ccd4': 'silver',
  '#c47a4c': 'copper',
  '#4f88b3': 'Neko blue',
  '#f4efe2': 'white',
  '#25262e': 'black',
};

// ---------- Default layouts: kind, feature, u, v (-1..1 across the room), turn, floor ----------
export const L = (...rows) => rows.map(([k, f, u, v, r = 0, l = 0, c]) => ({ k, f, u, v, r, l, c, s: 1 }));
export const LAYOUTS = {
  alley: () =>
    L(
      ['desk', 'chat', 0, -1],
      ['jukebox', 'music', -1, -0.2, 1],
      ['shelf', 'memory', 1, -0.3, 3],
      ['cabinet', 'files', 1, 0.32, 3],
      ['easel', 'images', -1, 0.4, 1],
      ['bench', 'three', 1, 1, 3],
      ['calendar', 'google', -1.2, 0.85, 1],
      ['core', 'models', -1, -1, 0, 1],
      ['bed', 'rest', 1, -0.5, 3, 1],
      ['scope', 'web', -1, 0.5, 1, 1],
      ['board', 'learn', 0.6, -1.2, 0, 1],
      ['minicats', 'agents', -0.05, -0.9, 0, 1],
      ['lever', 'actions', 1.2, 0.2, 3, 1],
      ['window', 'none', -0.56, -1.2, 0, 1],
      ['lights', 'none', 0, 0.75],
    ),
  library: () =>
    L(
      ['desk', 'chat', -0.62, -0.95],
      ['fire', 'none', 0.5, -1.05],
      ['shelf', 'memory', -1, 0.1, 1],
      ['jukebox', 'music', 1, 0.0, 3],
      ['scope', 'web', -0.95, 0.85, 1],
      ['cabinet', 'files', 1, 0.55, 3],
      ['easel', 'images', 1, 1, 3],
      ['calendar', 'google', -1.2, 0.72, 1],
      ['core', 'models', -1, -1, 0, 1],
      ['shelf', 'learn', -0.12, -1, 0, 1, '#6f4226'],
      ['bench', 'three', 0.85, -0.95, 0, 1],
      ['bed', 'rest', 1, 0.5, 3, 1],
      ['minicats', 'agents', -0.1, 0.6, 0, 1],
      ['lever', 'actions', 1.2, -0.2, 3, 1],
      ['chandelier', 'none', 0, 0.43],
    ),
  arcade: () =>
    L(
      ['arcade', 'chat', -0.75, -1, 0, 0, '#e2503f'],
      ['arcade', 'memory', 0.1, -1, 0, 0, '#ffb52e'],
      ['jukebox', 'music', -1, -0.1, 1],
      ['arcade', 'files', 0.95, -1, 0, 0, '#4f7fd1'],
      ['arcade', 'images', 1, -0.15, 3, 0, '#6bbf59'],
      ['bench', 'three', 1, 0.75, 3],
      ['easel', 'none', -1, 0.55, 1],
      ['calendar', 'google', -1.2, 0.95, 1],
      ['arcade', 'models', -0.75, -1, 0, 1, '#2ea8a3'],
      ['arcade', 'web', 0.05, -1, 0, 1, '#e58bb0'],
      ['bed', 'rest', 1, -0.5, 3, 1],
      ['minicats', 'agents', -0.4, 0.5, 0, 1],
      ['board', 'learn', 0.6, -1.2, 0, 1],
      ['lever', 'actions', 1.2, 0.3, 3, 1],
    ),
};
LAYOUTS.cozy = LAYOUTS.alley;
export const withRain = (list) => {
  const w = list.find((i) => i.k === 'window');
  if (w) w.img = 'sample-rain';
  return list;
};
export const NAMES = {
  desk: 'Desk',
  shelf: 'Bookshelf',
  core: 'Power core',
  bed: 'Cat bed',
  jukebox: 'Jukebox',
  cabinet: 'Filing cabinet',
  easel: 'Easel',
  bench: 'Maker bench',
  scope: 'Telescope',
  minicats: 'Little cats',
  board: 'Chalkboard',
  calendar: 'Wall calendar',
  lever: 'Big lever',
  arcade: 'Arcade machine',
  plant: 'Plant',
  lamp: 'Lamp',
  rug: 'Round rug',
  window: 'Window',
  chandelier: 'Chandelier',
  lights: 'String lights',
  picture: 'Picture',
  fire: 'Fireplace',
  crate: 'Crate',
};
export const WALL = new Set(['board', 'calendar', 'lever', 'window']),
  CEIL = new Set(['chandelier', 'lights']);
export const isWall = (i) => WALL.has(i.k) || (i.k === 'picture' && i.how !== 'stand');
export const COLORS = {
  desk: '#a8683c',
  shelf: '#8b5232',
  core: '#2ea8a3',
  bed: '#e58b6a',
  jukebox: '#d8503f',
  cabinet: '#5b7fa6',
  easel: '#c79255',
  bench: '#7b8794',
  scope: '#e0b04a',
  minicats: '#e8e2d4',
  board: '#2f5d4a',
  calendar: '#f4efe2',
  lever: '#c9463d',
  arcade: '#e2503f',
  plant: '#4f9a58',
  lamp: '#ffcf7a',
  rug: '#e9b44c',
  window: '#4a3127',
  chandelier: '#c98f3f',
  lights: '#ff9d5c',
  picture: '#ffffff',
  fire: '#8c5a3a',
  crate: '#b98552',
};
export const SWATCHES = ['#e2503f', '#ffb52e', '#6bbf59', '#2ea8a3', '#4f7fd1', '#e58bb0', '#f4efe2', '#3a3f4c'];

// ---------- Edge pieces ----------
export const EDGE_NAMES = {
  vine: 'Rose vine',
  ivy: 'Ivy',
  rose: 'Rose',
  scroll: 'Glowing scroll',
  paw: 'Cat paw',
  lantern: 'Lantern',
  star: 'Star',
  minicats: 'Little cats',
};
export const EDGE_COLORS = {
  vine: '#cf6f8c',
  ivy: '#3f7a45',
  rose: '#cf6f8c',
  scroll: '#ffb648',
  paw: '',
  lantern: '#ffc766',
  star: '#ffd98a',
  minicats: '#e8e2d4',
};
