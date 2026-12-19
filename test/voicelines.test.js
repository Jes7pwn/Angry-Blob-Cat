// test/voicelines.test.js
// 🐱 Voice lines: your own clips in voice-lines\<cue>\ (src/local/voicelines.js),
// and how a spoken answer is cut around *mrrp* tags (voice.js splitCues).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const voicelines = require('../src/local/voicelines');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-vl-'));
voicelines.configure(home);
const dir = voicelines.dir();

test('opening the folder makes one folder per mood and a README', () => {
  voicelines.ensureFolders();
  for (const m of voicelines.MOODS) assert.ok(fs.statSync(path.join(dir, m)).isDirectory(), m);
  assert.ok(fs.existsSync(path.join(dir, 'README.txt')));
  assert.deepStrictEqual(voicelines.list(), {}, 'empty folders are not cues');
});

test('folders with clips become cues; other files are ignored', () => {
  fs.writeFileSync(path.join(dir, 'purr', 'a.wav'), 'RIFFa');
  fs.writeFileSync(path.join(dir, 'purr', 'b.OGG'), 'OggSb');
  fs.writeFileSync(path.join(dir, 'purr', 'notes.txt'), 'x');
  fs.mkdirSync(path.join(dir, 'Mrrp'));
  fs.writeFileSync(path.join(dir, 'Mrrp', 'm.mp3'), 'ID3m');
  fs.mkdirSync(path.join(dir, 'bad name!'));
  fs.writeFileSync(path.join(dir, 'bad name!', 'x.wav'), 'x');
  assert.deepStrictEqual(voicelines.list(), { mrrp: ['m.mp3'], purr: ['a.wav', 'b.OGG'] });
});

test('clip() picks a file at random and returns a playable data URL', () => {
  const first = voicelines.clip('purr', () => 0);
  const second = voicelines.clip('PURR', () => 0.99);
  assert.strictEqual(first.file, 'a.wav');
  assert.strictEqual(second.file, 'b.OGG');
  assert.strictEqual(first.url, `data:audio/wav;base64,${Buffer.from('RIFFa').toString('base64')}`);
  assert.match(second.url, /^data:audio\/ogg;base64,/);
  assert.match(voicelines.clip('mrrp').url, /^data:audio\/mpeg;base64,/);
});

test('clip() never leaves the voice-lines folder and skips empty or huge files', () => {
  fs.writeFileSync(path.join(home, 'secret.wav'), 'nope');
  for (const bad of ['..', '../', '..\\secret', 'purr/../..', '', null, 'a'.repeat(40)]) assert.strictEqual(voicelines.clip(bad), null, String(bad));
  assert.strictEqual(voicelines.clip('hiss'), null);
  fs.mkdirSync(path.join(dir, 'big'));
  fs.writeFileSync(path.join(dir, 'big', 'empty.wav'), '');
  fs.writeFileSync(path.join(dir, 'big', 'huge.wav'), Buffer.alloc(6 * 1024 * 1024));
  assert.strictEqual(voicelines.clip('big'), null);
});

test('the system prompt lists the clips only when answers are read aloud', () => {
  const settings = require('../src/settings');
  require('../src/memory').configure({ settings, userData: fs.mkdtempSync(path.join(os.tmpdir(), 'abc-vlp-')) });
  const prompt = require('../src/prompt');
  const s = JSON.parse(JSON.stringify(settings.DEFAULTS));
  assert.doesNotMatch(prompt.buildSystemPrompt(s, {}), /\*mrrp\*/);
  s.voice.speak = true;
  assert.match(prompt.buildSystemPrompt(s, {}), /\*mrrp\*/);
  s.voiceLines.enabled = false;
  assert.doesNotMatch(prompt.buildSystemPrompt(s, {}), /\*mrrp\*/);
});

test('a spoken answer is cut around known *cue* tags only', () => {
  global.window = global.window || {};
  require('../src/renderer/voice.js');
  const split = window.voice.splitCues;
  const known = { mrrp: ['m.wav'], purr: ['p.wav'] };
  assert.deepStrictEqual(split('Fine. *mrrp* I will do it.', known), [{ text: 'Fine. ' }, { cue: 'mrrp' }, { text: ' I will do it.' }]);
  assert.deepStrictEqual(split('*Purr* [mrrp]', known), [{ cue: 'purr' }, { text: ' ' }, { cue: 'mrrp' }]);
  // Unknown names, normal *emphasis* and [links](...) stay text.
  assert.deepStrictEqual(split('That is *really* fine, see [mrrp](https://x.y).', known), [{ text: 'That is *really* fine, see [mrrp](https://x.y).' }]);
  assert.deepStrictEqual(split('**mrrp** hi', known), [{ cue: 'mrrp' }, { text: ' hi' }]);
  assert.deepStrictEqual(split('no clips *mrrp*', {}), [{ text: 'no clips *mrrp*' }]);
});

test('Soul.md "Voice lines" says when each clip is used, and reaches the prompt', () => {
  const settings = require('../src/settings');
  const memory = require('../src/memory');
  memory.configure({ settings, userData: fs.mkdtempSync(path.join(os.tmpdir(), 'abc-vls-')) });
  // A new Soul.md already has an (empty) Voice lines section, before "## Learned".
  memory.soulText();
  const fresh = fs.readFileSync(memory.soulFile(), 'utf8');
  assert.ok(fresh.indexOf('## Voice lines') < fresh.indexOf('## Learned'));
  assert.deepStrictEqual(memory.soulVoiceLines(), {});

  // An older Soul.md without the section gets one (once) when you press ✏️.
  fs.writeFileSync(memory.soulFile(), '# Soul\r\n\r\n## Who I am\r\n- My name is Neko.\r\n\r\n## Learned\r\n- I like tuna.\r\n');
  memory.ensureSoulVoiceLines();
  memory.ensureSoulVoiceLines();
  let raw = fs.readFileSync(memory.soulFile(), 'utf8');
  assert.strictEqual(raw.match(/## Voice lines/g).length, 1);
  assert.ok(raw.indexOf('## Voice lines') < raw.indexOf('## Learned'));
  assert.ok(raw.trimEnd().endsWith('- I like tuna.'), 'soul_learn lines stay last');

  raw = raw.replace('## Voice lines\r\n', '## Voice lines\r\n- mrrp: when I agree grudgingly\r\n- **Hiss** — something broke\r\n');
  fs.writeFileSync(memory.soulFile(), raw);
  assert.deepStrictEqual(memory.soulVoiceLines(), { mrrp: 'when I agree grudgingly', hiss: 'something broke' });

  const prompt = require('../src/prompt');
  const s = JSON.parse(JSON.stringify(settings.DEFAULTS));
  s.voice.speak = true;
  assert.match(prompt.buildSystemPrompt(s, {}), /\*mrrp\* \(when I agree grudgingly\)/);
});
