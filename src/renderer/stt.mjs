// stt.mjs
// ------------------------------------------------------------
// Speech-to-text (voice input), 100% on your PC, using OpenAI's
// open "Whisper" model through Transformers.js.
//
//   🎤 your voice -> recorded audio (16,000 samples per second)
//        -> Whisper model (runs in this window with WebAssembly)
//        -> text -> put in the chat box
//
// The first time you use it, the model (about 80 MB) downloads from
// Hugging Face and is saved in %APPDATA%\desktop-assistant\models,
// so after that it works offline.
// ------------------------------------------------------------

import { pipeline, env } from '../../node_modules/@huggingface/transformers/dist/transformers.min.js';

// Where the onnxruntime "engine" files are (shipped with the app).
const ortDir = new URL('../../node_modules/onnxruntime-web/dist/', import.meta.url).href;

env.allowLocalModels = false;
env.useBrowserCache = false;
// We hand over the engine files ourselves (loadModel below). Without this line,
// Transformers.js copies the engine into a blob: address first, and our
// Content-Security-Policy blocks code from blob: ("no available backend found").
env.useWasmCache = false;
env.backends.onnx.wasm.numThreads = 1; // simpler and reliable inside Electron
env.backends.onnx.wasm.proxy = false;

// Save downloaded model files on disk through main.js (a "custom cache").
env.useCustomCache = true;
env.customCache = {
  async match(url) {
    const buf = await window.assistant.cacheMatch(String(url));
    return buf ? new Response(buf) : undefined;
  },
  async put(url, response) {
    const buf = await response.arrayBuffer();
    await window.assistant.cachePut(String(url), buf);
  }
};

let ready = null; // the loaded model (a promise, so we only load it once)

async function loadModel(model, onProgress) {
  if (!env.backends.onnx.wasm.wasmBinary) {
    // Hand the engine to onnxruntime directly (Electron can't "fetch" local files).
    env.backends.onnx.wasm.wasmBinary = await window.assistant.ortWasm();
    env.backends.onnx.wasm.wasmPaths = {
      mjs: `${ortDir}ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${ortDir}ort-wasm-simd-threaded.asyncify.wasm`
    };
  }
  return pipeline('automatic-speech-recognition', model, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (p) => {
      if (p.status === 'progress' && p.total) onProgress?.(Math.round((p.loaded / p.total) * 100), p.file);
    }
  });
}

function getModel(model, onProgress) {
  if (!ready) ready = loadModel(model || 'onnx-community/whisper-base', onProgress).catch((err) => { ready = null; throw err; });
  return ready;
}

// audio: Float32Array of mono samples at 16 kHz
async function transcribe(audio, { model, onProgress } = {}) {
  const asr = await getModel(model, onProgress);
  const out = await asr(audio, { language: 'english', task: 'transcribe', chunk_length_s: 30 });
  return (out.text || '').trim();
}

// Load (and the first time download) the model ahead of time.
async function load({ model, onProgress } = {}) { await getModel(model, onProgress); }

window.stt = { transcribe, load };
