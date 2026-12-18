// test/piper.test.js
// 🎙️ Custom voice (src/local/piper.js + the sentence cutter in voice.js).
//
// The real-engine test runs only when PIPER_TEST_DIR points at a folder with
//   piper/piper(.exe)   test_voice.onnx   test_voice.onnx.json
// (Piper's release archive + the test voice from the rhasspy/piper repo).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const piper = require('../src/local/piper');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'piper-test-'));
piper.configure(tmp);

test('a voice needs both name.onnx and name.onnx.json', () => {
  assert.match(piper.checkModel('').error, /No voice picked/);
  assert.match(piper.checkModel(path.join(tmp, 'x.wav')).error, /\.onnx/);
  const onnx = path.join(tmp, 'neko.onnx');
  fs.writeFileSync(onnx, 'fake');
  assert.match(piper.checkModel(onnx).error, /Missing neko\.onnx\.json/);
  fs.writeFileSync(`${onnx}.json`, JSON.stringify({ audio: { sample_rate: 22050 }, num_speakers: 1 }));
  assert.deepStrictEqual(piper.checkModel(onnx), { ok: true, sampleRate: 22050, speakers: 1 });
});

test('voices from the newer trainer get a cleaned .json the old engine can read', () => {
  const onnx = path.join(tmp, 'newvoice.onnx');
  fs.writeFileSync(onnx, 'fake');
  const cfg = { audio: { sample_rate: 22050 }, phoneme_id_map: { _: [0], a: [14], 'aɪ': [161], 'oʊ': [165] } };
  fs.writeFileSync(`${onnx}.json`, JSON.stringify(cfg));
  const out = piper.engineConfig(onnx);
  assert.notStrictEqual(out, `${onnx}.json`);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(out, 'utf8')).phoneme_id_map), ['_', 'a']);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${onnx}.json`, 'utf8')), cfg); // yours is untouched
  // An old-style voice is used as it is.
  assert.strictEqual(piper.engineConfig(path.join(tmp, 'neko.onnx')), path.join(tmp, 'neko.onnx.json'));
});

test('the Speed slider turns into Piper length_scale (faster = smaller)', () => {
  assert.strictEqual(piper.lengthScale(1), '1');
  assert.strictEqual(piper.lengthScale(2), '0.5');
  assert.strictEqual(piper.lengthScale(0.8), '1.25');
  assert.strictEqual(piper.lengthScale(undefined), '1');
});

test('no engine yet: say() explains what to do', async () => {
  const r = await piper.say('Hello', { piperModel: path.join(tmp, 'neko.onnx') });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Get Piper engine/);
  assert.strictEqual(piper.status({}).engine, false);
});

test('answers are cut into sentences so the voice starts early', () => {
  global.window = {};
  require('../src/renderer/voice.js');
  const parts = window.voice.sentences('Hi! I am Neko. That is a very nice question you asked me today, friend. Here is a second full sentence for you to hear.');
  assert.deepStrictEqual(parts, [
    'Hi! I am Neko. That is a very nice question you asked me today, friend.',
    'Here is a second full sentence for you to hear.'
  ]);
  assert.ok(window.voice.sentences('x'.repeat(900)).every((p) => p.length <= 400));
});

const dir = process.env.PIPER_TEST_DIR;
test('real piper engine speaks sentence after sentence', { skip: !dir && 'set PIPER_TEST_DIR to run' }, async () => {
  const voice = {
    piperExe: path.join(dir, 'piper', process.platform === 'win32' ? 'piper.exe' : 'piper'),
    piperModel: path.join(dir, 'test_voice.onnx'),
    rate: 1
  };
  const a = await piper.say('Hello, I am Neko.', voice);
  assert.ok(a.ok, a.error);
  assert.match(a.audio, /^data:audio\/wav;base64,UklGR/); // "RIFF" = a .wav file
  const [b, c] = await Promise.all([piper.say('Second sentence.', voice), piper.say('Third one.', voice)]);
  assert.ok(b.ok && c.ok);
  assert.notStrictEqual(b.audio, c.audio);
  piper.stop();
});
