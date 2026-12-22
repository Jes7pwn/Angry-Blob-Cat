// local/wakeword-worker.js
// ------------------------------------------------------------
// The worker thread behind wakeword.js. It loads the wake word model
// (sherpa-onnx, WebAssembly) and checks every bit of sound it gets:
//
//   { id, bytes } ─► the model reads it ─► { id, heard: true / false }
//
// The model reads sound in blocks of about a third of a second. "Hey cat" is so
// short that a cut in the wrong place can hide it. So two listeners run side by
// side, the second one 0.16 s shifted: what one cuts in half, the other hears whole.
//
//   listener 1   |  He|y cat |     |      ← cut in half
//   listener 2  |  Hey c|at   |     |     ← hears it
// ------------------------------------------------------------

const path = require('path');
const { parentPort, workerData } = require('worker_threads');

const { dir, engine, keywords, score, threshold } = workerData;
const file = (name) => path.join(dir, name).replace(/\\/g, '/');

try {
  const sherpa = require(engine);
  const lines = keywords.map((k) => `${k} @wake`).join('\n') + '\n';
  const spotter = sherpa.createKws({
    featConfig: { samplingRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: file('encoder.onnx'), decoder: file('decoder.onnx'), joiner: file('joiner.onnx') },
      tokens: file('tokens.txt'), provider: 'cpu', numThreads: 1, debug: 0, modelType: '', modelingUnit: '', bpeVocab: ''
    },
    maxActivePaths: 4,
    numTrailingBlanks: 1,
    keywordsScore: score,
    keywordsThreshold: threshold,
    keywords: '',
    keywordsBuf: lines,
    keywordsBufSize: Buffer.byteLength(lines)
  });
  const SHIFT = 2560; // 0.16 s at 16,000 samples per second
  const listeners = [0, SHIFT].map((shift) => {
    const stream = spotter.createStream();
    if (shift) stream.acceptWaveform(16000, new Float32Array(shift));
    return stream;
  });
  let quietUntil = 0; // both can hear the same "Hey cat": count it once
  let now = 0;        // samples read so far

  parentPort.on('message', ({ id, bytes }) => {
    const pcm = new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1);
    const sound = Float32Array.from(pcm, (v) => v / 32768);
    now += pcm.length;
    let heard = false;
    for (const stream of listeners) {
      stream.acceptWaveform(16000, sound);
      while (spotter.isReady(stream)) {
        spotter.decode(stream);
        if (spotter.getResult(stream).keyword) { heard = true; spotter.reset(stream); }
      }
    }
    if (heard && now < quietUntil) heard = false;
    if (heard) quietUntil = now + 16000;
    parentPort.postMessage({ id, heard });
  });
  parentPort.postMessage({ ready: true });
} catch (err) {
  parentPort.postMessage({ error: String(err?.message || err).split('\n')[0] });
}
