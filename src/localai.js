// localai.js
// ------------------------------------------------------------
// 🧠 "Local AI" = the program on this PC that runs the models: 🦙 llama.cpp.
// (Ollama was removed in v0.38. llama.cpp is faster and downloads models itself.)
//
//   App ──► this file ──► llama-server (router mode, started by the app)
//
// The rest of the app asks THIS file:
//
//   listModels()   is it up, and which models are there?
//   warmUp()       load the chat model before the first question
//   unloadAll()    free the graphics card for ComfyUI
//   embed()        memory search
//   describe()     a model looks at a picture (pickVision() says which)
//   restart()      after a graphics driver reset
//   online()       a quick "is it answering?" for the dashboard
//   download() / removeModel() / modelList()   📥 Settings → 🦙 Models
// ------------------------------------------------------------

const llamacpp = require('./llamacpp');
const llamaServer = require('./local/llama-server');
const strata = require('./local/strata-server');
const modelLog = require('./local/model-log');
const providers = require('./providers');
const catalog = require('./local/model-catalog');

let settings = null;
function configure(opts) { settings = opts.settings; }
const load = () => settings.load();
const name = () => 'llama.cpp';
const url = (s) => providers.llamaUrl(s);

async function listModels(s = load()) {
  return (await llamacpp.listModelInfo(url(s))).filter(llamacpp.usable).map((m) => m.name);
}

async function online(s = load()) {
  try { return await llamacpp.health(url(s)); } catch { return false; }
}

// Load a model before the first question. (RAM mode is set when llama-server starts.)
async function warmUp(spec, s = load()) {
  if (spec && providers.isStrata(spec) && s.strata?.on) return providers.warmStrata(s).catch(() => {}); // the first message says what's wrong
  if (!spec || !providers.isLocal(spec)) return;
  const model = await providers.routeSpec(s, spec);
  if (model) return llamacpp.load(url(s), model);
}

// Free the graphics card (before ComfyUI draws). The router loads them again when needed.
// force = "💤 Unload now" (frees RAM too, so it runs even in RAM mode).
// why = the reason written in the load log (model-loads.log).
async function unloadAll(s = load(), { force = false, why = 'to make room for ComfyUI' } = {}) {
  const stuck = await strata.unload(s).then(() => null, (err) => err); // ⚡ always on the graphics card
  if (s.speed.device === 'ram' && !force) { if (stuck) throw stuck; return; } // the models aren't on the graphics card anyway
  modelLog.unloadAsked(why);
  await llamacpp.unloadAll(url(s));
  if (stuck) throw stuck;
}

// 📊 Every model with its status (for the memory chip). [] when llama.cpp is off.
async function modelStatus(s = load()) {
  const [other, models] = await Promise.all([strata.status(s), llamacpp.listModelInfo(url(s)).catch(() => [])]);
  return [...other, ...models];
}

// 🧠 Memory search vectors.
//
//   1. the memory-search server next door (:9932, src/local/llama-server.js ensureEmbed):
//      runs EmbeddingGemma (Settings → 🦙 Models → Memory search), downloads it the first time
//        │ not answering (yet)
//        ▼
//   2. any model in the chat server with "embed" in its name (closest name wins)
//        │ none
//        ▼
//   3. "still downloading…" (it's starting) or "No memory-search model…"
async function embed(model, texts, s = load()) {
  const eurl = llamaServer.embedUrl(s);
  if (await llamacpp.health(eurl).catch(() => false)) return llamacpp.embed(eurl, catalog.EMBED_ALIAS, texts);
  let real = '';
  try { real = llamacpp.pickModel(await llamacpp.listModelInfo(url(s)), model || catalog.EMBED_ALIAS, 'embedding'); } catch { /* chat server off */ }
  if (real) return llamacpp.embed(url(s), real, texts);
  const st = llamaServer.embedStatus();
  if (st.running) throw Object.assign(new Error('The memory-search model is still downloading or loading (the first time is ~300 MB). It starts by itself in a minute.'), { missing: true });
  throw Object.assign(new Error(`No memory-search model is running. ${st.error || 'Check ⚙ Settings → 🦙 Models → Memory search.'}`), { missing: true });
}

// 🧠 For Settings: is memory search ready? { ready, starting, repo, url, error, log }
async function memoryStatus(s = load()) {
  const st = llamaServer.embedStatus();
  const eurl = llamaServer.embedUrl(s);
  const ready = await llamacpp.health(eurl).catch(() => false);
  return { ready, starting: !ready && st.running, inRam: llamaServer.embedInRam(s), ours: st.running, repo: s.llamacpp?.embedRepo || catalog.DEFAULT_EMBED, url: eurl, error: ready ? '' : st.error, log: st.log };
}

// 👀 Which model looks at pictures? Settings → 🦙 Models → Vision model:
//   ''        off
//   'auto'    the chat model if it can see (no second model to load), else any model that can
//   a name    that model (the closest name)
// Returns { spec, why } ('' = nobody can see).
async function pickVision(s = load()) {
  const want = String(s.vision?.model || '').trim();
  if (!want) return { spec: '', why: 'off' };
  const chatSees = s.model && await providers.canSee(s, s.model);
  if (want === 'auto' && chatSees) return { spec: s.model, why: 'chat' };
  const where = want === 'auto' ? 'llamacpp' : providers.parseSpec(want).provider;
  // A cloud or other-server model you named yourself: use it as it is.
  if (where !== 'llamacpp') return { spec: want, why: 'named' };
  let models = [];
  try { models = await llamacpp.listModelInfo(url(s)); } catch { /* llama.cpp off */ }
  const wanted = want === 'auto' ? '' : providers.parseSpec(want).name;
  const prefer = chatSees ? await providers.routeSpec(s, s.model) : '';
  const real = llamacpp.pickModel(models, wanted, 'vision', prefer);
  if (real) return { spec: `llamacpp:${real}`, why: real === prefer ? 'chat' : 'named' };
  return { spec: '', why: 'none' };
}

// For Settings: { model, why } so the 👀 Vision badge can say what will look.
async function visionStatus(s = load()) {
  const { spec, why } = await pickVision(s);
  return { model: spec ? providers.parseSpec(spec).name : '', spec, why };
}

// 👀 Ask a model that can see about one picture (base64). Returns its answer text.
// images: more than one picture at once (base64). imageB64: just one.
async function describe({ model, prompt, imageB64, images = [imageB64], keepAlive }, s = load()) {
  const { spec } = await pickVision(model === undefined ? s : { ...s, vision: { ...s.vision, model } });
  if (!spec) throw new Error('not found: no model that can see pictures');
  const reply = await providers.chat({
    s, spec, keepAlive, think: 'off', onToken: () => {},
    messages: [{ role: 'user', content: prompt, images }]
  });
  return reply.content;
}

// After an NVIDIA driver reset: restart llama-server. Returns one sentence.
async function restart(s = load()) {
  if (s.llamacpp?.manage === false) return 'Restart your llama-server now, so it uses the graphics card again.';
  const r = await llamaServer.restart(s);
  return r.ok ? 'llama.cpp restarted. Models will load on the GPU the next time they are used.'
    : `llama.cpp did not come back: ${r.message}`;
}

// ---------- 📥 Models: download, watch, delete (Settings → 🦙 Models) ----------
// Every model llama.cpp knows, with its status and download progress, plus the
// suggestions from model-catalog.js marked "have it" / "downloading".
async function modelList(s = load()) {
  let models = [];
  let up = true;
  try { models = await llamacpp.listModelInfo(url(s)); } catch { up = false; }
  const byName = new Map(models.map((m) => [m.name, m]));
  const suggestions = catalog.CATALOG.map((c) => {
    const m = byName.get(c.id);
    return { ...c, page: catalog.pageOf(c.id), status: m ? m.status : 'not downloaded', progress: m?.progress || null };
  });
  return { up, models, suggestions, embedRepo: s.llamacpp?.embedRepo || catalog.DEFAULT_EMBED, memory: await memoryStatus(s), migration: s.ollamaMigration
    ? Object.entries(s.ollamaMigration.from || {}).map(([job, old]) => ({ job, old, twin: catalog.twinOf(old) }))
    : null };
}

async function download(id, s = load()) {
  const model = String(id || '').trim();
  if (!catalog.isRepoId(model)) throw new Error('Type a Hugging Face name like  unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL');
  await llamacpp.download(url(s), model);
  return true;
}
const pauseDownload = (id, s = load()) => llamacpp.pause(url(s), id);
const removeModel = (id, s = load()) => llamacpp.remove(url(s), id);

module.exports = {
  configure, name, listModels, online, warmUp, unloadAll, embed, pickVision, visionStatus, describe, restart,
  modelList, download, pauseDownload, removeModel, memoryStatus, modelStatus
};
