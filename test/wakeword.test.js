// test/wakeword.test.js
// 👂 The wake word model on real sound files (made with a Piper voice), fed in 0.1 s
// bits like the microphone does. Runs the same engine and model the app ships.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const wakeword = require('../src/local/wakeword');

// How many times the phrase was heard in a file (with a second of silence around it).
async function count(name) {
  const wav = fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.wav`));
  const at = wav.indexOf('data') + 8;
  const sound = Buffer.concat([Buffer.alloc(16000), wav.subarray(at), Buffer.alloc(32000)]);
  let heard = 0;
  for (let i = 0; i < sound.length; i += 3200) if (await wakeword.feed(sound.subarray(i, i + 3200))) heard++;
  return heard;
}

test.after(() => wakeword.stop());

test('"Hey cat" wakes it once, with or without a question behind it; "Hey Kate" does not', async () => {
  assert.deepStrictEqual(await wakeword.start({ phrase: 'cat' }), { ok: true, label: 'Hey cat' });
  assert.strictEqual(await count('hey-cat'), 1);
  assert.strictEqual(await count('hey-cat-weather'), 1);
  assert.strictEqual(await count('hey-kate'), 0);
  assert.strictEqual(await count('hey-kitty'), 0);
});

test('the other phrases work too', async () => {
  for (const phrase of ['neko', 'kitty']) {
    assert.strictEqual((await wakeword.start({ phrase })).ok, true);
    assert.strictEqual(await count(`hey-${phrase}`), 1, phrase);
    assert.strictEqual(await count('hey-cat'), 0, phrase);
  }
});

test('stopped = deaf: sound is ignored and nothing hangs', async () => {
  await wakeword.start({ phrase: 'cat' });
  const last = wakeword.feed(Buffer.alloc(3200));
  await wakeword.stop();
  assert.strictEqual(await last, false);
  assert.strictEqual(await wakeword.feed(Buffer.alloc(3200)), false);
  assert.strictEqual(wakeword.running(), false);
});

// ---------- wake.js: when are you done talking, and what did you ask? ----------
const { endDetector, stripWake, loudness } = require('../src/renderer/wake');

// levels: one loudness per 0.1 s. → how it ended, and after how many bits.
function listen(levels, room) {
  const end = endDetector(room);
  for (let i = 0; i < levels.length; i++) {
    const s = end.next(levels[i]);
    if (s !== 'wait') return [s, i + 1];
  }
  return ['wait', levels.length];
}
const bits = (n, level) => Array(n).fill(level);

test('it stops 1.2 s after your last word, and lets you pause for breath', () => {
  const speech = [...bits(10, 0.1), ...bits(8, 0.001), ...bits(10, 0.1), ...bits(30, 0.001)];
  assert.deepStrictEqual(listen(speech, bits(15, 0.001)), ['done', 40]);
});

test('no question = nothing after 5 s; endless noise = done after 25 s', () => {
  assert.deepStrictEqual(listen(bits(100, 0.001), bits(15, 0.001)), ['nothing', 50]);
  assert.deepStrictEqual(listen(bits(400, 0.2), bits(15, 0.001)), ['done', 250]);
});

test('a noisy room (fan at 0.02) counts as quiet', () => {
  const speech = [...bits(10, 0.15), ...bits(30, 0.02)];
  assert.deepStrictEqual(listen(speech, bits(15, 0.02)), ['done', 22]);
  assert.strictEqual(loudness(new Float32Array(1600).fill(0.5)), 0.5);
});

test('the wake word is cut off your question, however Whisper spells it', () => {
  for (const said of ['Hey cat, what is the weather?', 'Hey, Kat. what is the weather?', 'Uh, hey cat what is the weather?', '[MUSIC] Hay cat! what is the weather?']) {
    assert.strictEqual(stripWake(said, 'cat'), 'what is the weather?');
  }
  assert.strictEqual(stripWake('Hey Necko, open my notes.', 'neko'), 'open my notes.');
  assert.strictEqual(stripWake('Hey, kiddy, play music', 'kitty'), 'play music');
  assert.strictEqual(stripWake('Show me a cat picture', 'cat'), 'Show me a cat picture');
  assert.strictEqual(stripWake('Hey cat.', 'cat'), '');
  assert.strictEqual(stripWake('[BLANK_AUDIO]', 'cat'), '');
});

test('the speech engine is not loaded from a blob: address, which our pages block', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', f), 'utf8');
  for (const page of ['index.html', 'mini.html']) {
    assert.doesNotMatch(/script-src([^;]*)/.exec(read(page))[1], /blob:/, page);
  }
  assert.match(read('stt.mjs'), /^env\.useWasmCache = false;/m);
});
