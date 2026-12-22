// local/wakeword.js
// ------------------------------------------------------------
// 👂 Listens for "Hey cat", 100% on your PC (processor only, no VRAM, no internet).
//
//   renderer/wake.js: microphone ─► 0.1 s of sound ─► feed()
//        ─► worker thread (wakeword-worker.js) runs a tiny 5 MB model
//        ─► true when it heard the phrase, false when not
//
// Why a worker thread? The model needs a few milliseconds for every bit of
// sound. In its own thread it can never make the windows stutter.
//
// Why no training? The model knows small pieces of English words. We only tell
// it which pieces in a row make our phrase:  "Hey cat" = ▁HE  Y  ▁CA  T
// (▁ marks the start of a word).
// ------------------------------------------------------------

const path = require('path');
const { Worker } = require('worker_threads');

// Each phrase and how it can sound. "Neko" isn't an English word, so it gets several spellings.
const PHRASES = {
  cat: { label: 'Hey cat', pieces: ['▁HE Y ▁CA T'] },
  neko: {
    label: 'Hey Neko',
    pieces: ['▁HE Y ▁NE K O', '▁HE Y ▁NE CK O', '▁HE Y ▁NE CO', '▁HE Y ▁NE E K O', '▁HE Y ▁NE E CO', '▁HE Y ▁ N IC O', '▁HE Y ▁ N I K O']
  },
  kitty: { label: 'Hey kitty', pieces: ['▁HE Y ▁K IT TY'] }
};

// score: a push for our phrase. threshold: how sure the model must be (lower = wakes more easily).
const SENSITIVITY = {
  low: { score: 1, threshold: 0.25 },
  normal: { score: 1.5, threshold: 0.1 },
  high: { score: 2, threshold: 0.05 }
};

// Files inside the installer's app.asar are unpacked next to it (package.json → asarUnpack).
const unpacked = (p) => p.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked');
const modelDir = () => unpacked(path.join(__dirname, '..', '..', 'assets', 'wakeword'));

let worker = null;
let nextId = 0;
const waiting = new Map(); // id → resolve, one per bit of sound on its way

function stop() {
  const w = worker;
  worker = null;
  for (const done of waiting.values()) done(false);
  waiting.clear();
  return w ? w.terminate() : undefined;
}

// Starts listening for a phrase. Resolves { ok, label } once the model is loaded, or { ok: false, error }.
async function start({ phrase = 'cat', sensitivity = 'normal' } = {}) {
  await stop();
  const p = PHRASES[phrase] || PHRASES.cat;
  const w = new Worker(unpacked(path.join(__dirname, 'wakeword-worker.js')), {
    workerData: { dir: modelDir(), engine: unpacked(require.resolve('sherpa-onnx')), keywords: p.pieces, ...(SENSITIVITY[sensitivity] || SENSITIVITY.normal) }
  });
  worker = w;
  return new Promise((resolve) => {
    const fail = (error) => {
      if (worker === w) stop();
      resolve({ ok: false, error });
    };
    w.on('message', (m) => {
      if (m.ready) return resolve({ ok: true, label: p.label });
      if (m.error) return fail(m.error);
      waiting.get(m.id)?.(m.heard);
      waiting.delete(m.id);
    });
    w.on('error', (err) => fail(err.message));
    w.on('exit', () => fail('The listener stopped.'));
  });
}

// samples: 16-bit sound at 16,000 samples per second, as bytes. → true = the phrase was just said.
function feed(samples) {
  // The Tauri preview sends bytes as { __abcBytes: base64 }.
  if (typeof samples?.__abcBytes === 'string') samples = Buffer.from(samples.__abcBytes, 'base64');
  if (!worker || !samples?.byteLength) return Promise.resolve(false);
  const bytes = Uint8Array.from(ArrayBuffer.isView(samples)
    ? new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
    : new Uint8Array(samples));
  return new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    worker.postMessage({ id, bytes }, [bytes.buffer]);
  });
}

module.exports = { PHRASES, SENSITIVITY, start, feed, stop, running: () => !!worker };
