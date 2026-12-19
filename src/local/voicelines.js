// local/voicelines.js
// ------------------------------------------------------------
// 🐱 Voice lines: your own short sound clips ("Mrrp", a purr, a hiss)
// that play when something happens to the cat.
//
//   %APPDATA%\desktop-assistant\voice-lines\
//     purr\      purr1.wav  purr2.ogg     <- folder name = when it plays
//     grabbed\   mrrp.wav                 <- 2+ files: one is picked at random
//     mrrp\      mrrp.mp3                 <- any other name: Neko can write *mrrp*
//                                            in an answer and the clip plays there
//
//   Moods that play their folder by themselves:
//     greet (app opens / you say hi), purr (petting), love, happy, grabbed,
//     angry, startled, dizzy, sleep, wake, done (a task finished), error
//
// No settings file: drop clips in, they're found the next time they're needed.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');

// Folders made for you the first time you open the voice-lines folder.
const MOODS = ['greet', 'purr', 'love', 'happy', 'grabbed', 'angry', 'startled', 'dizzy', 'sleep', 'wake', 'done', 'error'];
const TYPES = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', webm: 'audio/webm', flac: 'audio/flac' };
const MAX_BYTES = 5 * 1024 * 1024; // voice lines are short; anything bigger is a mistake
const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/; // folder names we accept (no "..", no slashes)

let baseDir = path.join(os.tmpdir(), 'abc-voice-lines');
let configured = false;
// main.js calls this with %APPDATA%\desktop-assistant.
function configure(userData) { baseDir = path.join(userData, 'voice-lines'); configured = true; }
const dir = () => baseDir;

const isClip = (f) => !!TYPES[path.extname(f).slice(1).toLowerCase()];

// { purr: ['purr1.wav', 'purr2.ogg'], mrrp: ['mrrp.mp3'] } - only folders with clips in them.
function list() {
  if (!configured || !fs.existsSync(baseDir)) return {};
  const out = {};
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    const cue = entry.name.toLowerCase();
    if (!entry.isDirectory() || !NAME.test(cue)) continue;
    const files = fs.readdirSync(path.join(baseDir, entry.name)).filter(isClip).sort();
    if (files.length) out[cue] = files;
  }
  return out;
}

// One random clip of a cue, as a data: URL the window can play. null if there is none.
function clip(cue, pick = Math.random) {
  const name = String(cue || '').toLowerCase();
  if (!NAME.test(name)) return null;
  const folder = fs.existsSync(baseDir) && fs.readdirSync(baseDir).find((d) => d.toLowerCase() === name);
  if (!folder) return null;
  const full = path.join(baseDir, folder);
  const files = fs.readdirSync(full).filter(isClip).filter((f) => {
    try { const st = fs.statSync(path.join(full, f)); return st.isFile() && st.size > 0 && st.size <= MAX_BYTES; } catch { return false; }
  });
  if (!files.length) return null;
  const file = files[Math.floor(pick() * files.length) % files.length];
  const ext = path.extname(file).slice(1).toLowerCase();
  return { cue: name, file, url: `data:${TYPES[ext]};base64,${fs.readFileSync(path.join(full, file)).toString('base64')}` };
}

// Makes the folder (and one empty folder per mood) so you can see where clips go.
function ensureFolders() {
  for (const m of MOODS) fs.mkdirSync(path.join(baseDir, m), { recursive: true });
  const readme = path.join(baseDir, 'README.txt');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(readme, [
      'Voice lines for your cat',
      '',
      'Put short clips (.wav .mp3 .ogg, 0.3-3 seconds) into a folder.',
      'The folder name says when it plays. 2 or more clips = one is picked at random.',
      '',
      '  greet    the app opens, or you say hi',
      '  purr     you pet the cat (move the mouse over it)',
      '  love / happy / angry / startled   what you say to it',
      '  grabbed  you pick the floating cat up',
      '  dizzy    you shake it around',
      '  sleep / wake   it falls asleep / wakes up',
      '  done     a task finished      error   something went wrong',
      '',
      'Any other folder name (for example "mrrp" or "hiss") can be used in answers:',
      'when talking is on, the cat writes *mrrp* and your clip plays right there.',
      ''
    ].join('\r\n'));
  }
  return baseDir;
}

module.exports = { configure, dir, list, clip, ensureFolders, MOODS, TYPES };
