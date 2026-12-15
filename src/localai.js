// localai.js
// ------------------------------------------------------------
// 🧠 "Local AI" = the program on this PC that runs the models.
// You pick one in Settings → Services → Local AI:
//
//   llama.cpp (default) ─► llama-server router at :8080, started by the app
//   Ollama               ─► Ollama at :11434 (its own tray app)
//
// The rest of the app asks THIS file, so it doesn't care which one is on:
//
//   listModels()   is it up, and which models are there?
//   warmUp()       load the chat model before the first question
//   unloadAll()    free the graphics card for ComfyUI
//   embed()        memory search
//   describe()     the vision model looks at a picture (pickVision() says which)
//   restart()      after a graphics driver reset
//   online()       a quick "is it answering?" for the dashboard
// ------------------------------------------------------------

const ollama = require('./ollama');
const llamacpp = require('./llamacpp');
const llamaServer = require('./local/llama-server');
const providers = require('./providers');

let settings = null;
function configure(opts) { settings = opts.settings; }
const load = () => settings.load();
const backend = (s = load()) => providers.localBackend(s);
const name = (s = load()) => (backend(s) === 'ollama' ? 'Ollama' : 'llama.cpp');

async function listModels(s = load()) {
  return backend(s) === 'ollama' ? ollama.listModels(s.ollamaUrl) : llamacpp.listModels(providers.llamaUrl(s));
}

async function online(s = load()) {
  try {
    if (backend(s) === 'ollama') return (await fetch(`${s.ollamaUrl}/api/version`, { signal: AbortSignal.timeout(2000) })).ok;
    return await llamacpp.health(providers.llamaUrl(s));
  } catch { return false; }
}

// options: Ollama's { num_gpu: 0 } for RAM mode. llama.cpp gets RAM mode at server start instead.
function warmUp(spec, options, s = load()) {
  const { provider, name: model } = providers.parseSpec(spec, s);
  if (!model) return;
  if (provider === 'ollama') return ollama.warmUp(s.ollamaUrl, model, s.speed.keepAlive, options);
  if (provider === 'llamacpp') return llamacpp.load(providers.llamaUrl(s), model);
}

// Free the graphics card (before ComfyUI draws). Ollama: keep_alive 0 for each model on the GPU.
async function unloadAll(s = load()) {
  if (s.speed.device === 'ram') return; // the models aren't on the graphics card anyway
  if (backend(s) === 'llamacpp') return llamacpp.unloadAll(providers.llamaUrl(s));
  const base = s.ollamaUrl;
  const { models = [] } = await (await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(4000) })).json();
  await Promise.all(models.filter((m) => (m.size_vram ?? 1) > 0).map((m) => fetch(`${base}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: m.name, keep_alive: 0 }),
    signal: AbortSignal.timeout(15000)
  }).catch(() => {})));
}

// 🧠 Memory search vectors. Settings may hold an Ollama name ("embeddinggemma");
// for llama.cpp we find the closest model name in the folder.
//
//   llama.cpp has an embedding model? ─ yes ─► use it
//                     │ no
//                     ▼
//   Ollama is running? ─ yes ─► Ollama makes the vectors (both apps work side by side)
//                     │ no
//                     ▼
//   "No embedding model…" (memory search is skipped, chat still works)
async function embedOllama(s, model, texts) {
  const res = await fetch(`${s.ollamaUrl}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts, keep_alive: '30m' }),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) {
    const t = await res.text();
    if (/not found/i.test(t)) throw Object.assign(new Error(`The embedding model isn't installed. Run:  ollama pull ${model}`), { missing: true });
    throw new Error(`Ollama answered ${res.status}: ${t.slice(0, 200)}`);
  }
  return (await res.json()).embeddings;
}
const ollamaUp = async (s) => !!s.ollamaUrl && (await fetch(`${s.ollamaUrl}/api/version`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false));

async function embed(model, texts, s = load()) {
  if (backend(s) === 'ollama') return embedOllama(s, model, texts);
  const url = providers.llamaUrl(s);
  const real = await llamacpp.resolveModel(url, model, 'embedding');
  if (real) return llamacpp.embed(url, real, texts);
  if (await ollamaUp(s)) return embedOllama(s, model, texts);
  throw Object.assign(new Error('No embedding model in your llama.cpp models folder (and Ollama is not running). Add one, for example embeddinggemma-300M-Q8_0.gguf, or start Ollama.'), { missing: true });
}

// 👀 Which model looks at pictures? Settings → Services → 👀 Vision:
//   ''        off
//   'auto'    the chat model if it can see (no second model to load), else any model that can
//   a name    that model (llama.cpp: the closest name; Ollama names work too if Ollama runs)
// Returns { spec, why } ('' = nobody can see).
async function pickVision(s = load()) {
  const want = String(s.vision?.model || '').trim();
  if (!want) return { spec: '', why: 'off' };
  const chatSees = s.model && await providers.canSee(s, s.model);
  if (want === 'auto' && chatSees) return { spec: s.model, why: 'chat' };
  const where = want === 'auto' ? backend(s) : providers.parseSpec(want, s).provider;
  if (where !== 'llamacpp') {
    if (want === 'auto') return { spec: '', why: 'none' };
    return { spec: await providers.routeSpec(s, want), why: 'named' };
  }
  const url = providers.llamaUrl(s);
  let models = [];
  try { models = await llamacpp.listModelInfo(url); } catch { /* llama.cpp off */ }
  const name = want === 'auto' ? '' : providers.parseSpec(want, s).name;
  const prefer = chatSees ? providers.parseSpec(s.model, s).name : '';
  const real = llamacpp.pickModel(models, name, 'vision', prefer);
  if (real) return { spec: `llamacpp:${real}`, why: real === prefer ? 'chat' : 'named' };
  // Nothing on llama.cpp can see: an Ollama vision model still can, if Ollama runs.
  if (name && /^[^:]+(:[^:]+)?$/.test(name)) {
    const routed = await providers.routeSpec(s, name);
    if (routed.startsWith('ollama:')) return { spec: routed, why: 'ollama' };
  }
  return { spec: '', why: 'none' };
}

// For Settings: { model, why } so the 👀 Vision badge can say what will look.
async function visionStatus(s = load()) {
  const { spec, why } = await pickVision(s);
  return { model: spec ? providers.parseSpec(spec, s).name : '', spec, why };
}

// 👀 Ask the vision model about one picture (base64). Returns its answer text.
async function describe({ model, prompt, imageB64, keepAlive, options }, s = load()) {
  const { spec } = await pickVision(model === undefined ? s : { ...s, vision: { ...s.vision, model } });
  if (!spec) throw new Error('not found: no model that can see pictures');
  const local = providers.parseSpec(spec, s).provider;
  const reply = await providers.chat({
    s, spec, keepAlive, options, think: local === 'ollama' ? undefined : 'off', onToken: () => {},
    messages: [{ role: 'user', content: prompt, images: [imageB64] }]
  });
  return reply.content;
}

// After an NVIDIA driver reset: restart whichever Local AI is on. Returns one sentence.
async function restart(s = load()) {
  if (backend(s) === 'ollama') {
    const gpuReset = require('./local/gpu-reset');
    return (await gpuReset.restartOllama(s.ollamaUrl))
      ? 'Ollama restarted. Models will load on the GPU the next time they are used.'
      : 'Ollama did not come back within 30 seconds. Start it from the Start menu.';
  }
  if (s.llamacpp?.manage === false) return 'Restart your llama-server now, so it uses the graphics card again.';
  const r = await llamaServer.restart(s);
  return r.ok ? 'llama.cpp restarted. Models will load on the GPU the next time they are used.'
    : `llama.cpp did not come back: ${r.message}`;
}

module.exports = { configure, backend, name, listModels, online, warmUp, unloadAll, embed, pickVision, visionStatus, describe, restart };
