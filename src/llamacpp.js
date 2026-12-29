// llamacpp.js
// ------------------------------------------------------------
// 🦙 Talks to llama.cpp's "llama-server", the cat's only local AI.
// It runs a small web server at http://127.0.0.1:9931 (llama.cpp's default port)
// and speaks the OpenAI-style API.
//
// We run it in "router mode": one server, many models. It loads a model
// the first time a message asks for it and unloads old ones when full.
//
//   App ──(model: "Qwen3-8B-Q4_K_M", messages, tools)──► llama-server router
//                                                          ├─ Qwen3-8B…   (chat)
//                                                          ├─ gemma-3-4b… (+ mmproj = sees pictures)
//                                                          └─ embeddinggemma… (memory search)
//
// Endpoints we use (docs: github.com/ggml-org/llama.cpp/tree/master/tools/server):
//   GET  /health               is it up?
//   GET  /models               every model + status (loaded/unloaded) + what it takes in (text, image)
//   POST /v1/chat/completions  chat (streamed), tools, pictures
//   POST /v1/embeddings        memory search
//   POST /models/load|unload   warm up / free the graphics card
//   POST /models               📥 download a model from Hugging Face ("user/repo:quant")
//   DELETE /models?model=…     🗑️ delete a downloaded model
// ------------------------------------------------------------

const trim = (u) => String(u || '').replace(/\/+$/, '');

async function health(baseUrl) {
  const res = await fetch(`${trim(baseUrl)}/health`, { signal: AbortSignal.timeout(3000) });
  return res.ok;
}

// ---------- 📋 Models ----------
// Router mode lists models at /models; a server started with one model (-m) only has /v1/models.
async function rawModels(baseUrl, reload = false) {
  let res = await fetch(`${trim(baseUrl)}/models${reload ? '?reload=1' : ''}`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!res || !res.ok) res = await fetch(`${trim(baseUrl)}/v1/models`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`llama.cpp answered ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
}

// What can it do? We can tell without loading the model:
//   📝 every model: completion          🧠 name has "embed": embedding (memory search only)
//   👀 input_modalities has "image": vision
// Tools: llama-server supports them for every chat model (its --jinja templates are on by
// default), so we mark chat models "tools". A model whose template can't do tools still answers.
function capsOf(m) {
  const id = String(m.id || m.name || '');
  if (/embed/i.test(id)) return ['embedding'];
  const caps = ['completion', 'tools'];
  const inputs = m.architecture?.input_modalities || [];
  if (inputs.includes('image')) caps.push('vision');
  return caps;
}

// [{ name, capabilities, status }]
// status: loaded | loading | unloaded | sleeping | downloading | incomplete
// progress (downloading only): { done, total } in bytes, all files added up
async function listModelInfo(baseUrl, { reload = false } = {}) {
  return (await rawModels(baseUrl, reload)).map((m) => {
    const out = {
      name: String(m.id || m.name),
      capabilities: capsOf(m),
      status: m.status?.value || (m.status ? String(m.status) : 'loaded')
    };
    const prog = m.status?.progress;
    if (prog && typeof prog === 'object' && out.status === 'downloading') {
      const parts = Object.values(prog).filter((p) => p && typeof p.total === 'number');
      out.progress = { done: parts.reduce((n, p) => n + (p.done || 0), 0), total: parts.reduce((n, p) => n + (p.total || 0), 0) };
    }
    return out;
  });
}
// Can this model answer right now (not half downloaded)?
const usable = (m) => !['downloading', 'incomplete'].includes(m.status);
async function listModels(baseUrl) {
  return (await listModelInfo(baseUrl)).map((m) => m.name);
}

// ---------- 🔎 Find a model by a friendly name ----------
// Settings may hold short names ("embeddinggemma", "UD-IQ4_XS"), but llama.cpp names models
// after their files ("Qwen3-VL-8B-Instruct-Q4_K_M") or their download ("unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL").
// We match loosely:
//   1. exact name                       2. every word of the wanted name is in the model name
//   3. `prefer` (e.g. the chat model, when it can see too: no second model to load)
//   4. any model that fits the job (vision / embedding)   5. nothing ('')
const words = (s) => String(s).toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);
function pickModel(all, wanted, kind, prefer) {
  const models = all.filter(usable);
  const names = models.map((m) => m.name);
  if (wanted && names.includes(wanted)) return wanted;
  const fits = (m) => (kind === 'vision' ? m.capabilities.includes('vision')
    : kind === 'embedding' ? m.capabilities.includes('embedding') : !m.capabilities.includes('embedding'));
  const w = words(wanted);
  if (w.length) {
    const hit = models.find((m) => fits(m) && w.every((x) => m.name.toLowerCase().includes(x)))
      || models.find((m) => fits(m) && m.name.toLowerCase().includes(w[0]));
    if (hit) return hit.name;
  }
  if (prefer) { const p = models.find((m) => m.name === prefer && fits(m)); if (p) return p.name; }
  return models.find(fits)?.name || '';
}
async function resolveModel(baseUrl, wanted, kind, prefer) {
  try { return pickModel(await listModelInfo(baseUrl), wanted, kind, prefer); } catch { return wanted || ''; }
}

// ---------- 💭 Thinking on/off ----------
// llama-server passes "reasoning_effort" to the model's chat template:
//   off ─► "none" (thinking switched off; Qwen also gets enable_thinking: false)
//   low/medium/high ─► that level      default ─► nothing sent (the model decides)
function thinkFields(think) {
  if (!think || think === 'default') return {};
  if (think === 'off') return { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } };
  return { reasoning_effort: think };
}

// ---------- 🎲 Sampling (how adventurous the next word may be) ----------
// Qwen's own advice for Qwen4 and Qwen3.8. It differs with thinking on or off, and thinking can
// change per message, so it goes with each request instead of in llama-presets.ini.
// (Without it llama.cpp uses its general defaults: temperature 0.8, top_k 40, min_p 0.05.)
// Other models get nothing. Flags you typed yourself in "Extra llama-server flags" win.
const SAMPLING_FLAG = /(^|\s)--(temp|temperature|top-p|top-k|min-p|presence-penalty)(?=[\s=]|$)/;
function samplingFields(name, think, extraArgs = '') {
  if (!/qwen-?(4|3\.8)(?![\d.])/i.test(String(name)) || SAMPLING_FLAG.test(String(extraArgs || ''))) return {};
  return think === 'off'
    ? { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5 }
    : { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 };
}

// ---------- 🧠 Memory search ----------
async function embed(baseUrl, model, texts) {
  const res = await fetch(`${trim(baseUrl)}/v1/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) {
    const t = await res.text();
    if (res.status === 404 || /not found|unknown model/i.test(t)) {
      throw Object.assign(new Error(`No embedding model "${model}" in llama.cpp. Put an embedding .gguf (for example embeddinggemma-300M-Q8_0.gguf) in your models folder.`), { missing: true });
    }
    throw new Error(`llama.cpp answered ${res.status}: ${t.slice(0, 200)}`);
  }
  const { data = [] } = await res.json();
  return data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding);
}

// ---------- ⚡ Load / unload ----------
async function load(baseUrl, model) {
  if (!model) return;
  await fetch(`${trim(baseUrl)}/models/load`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }), signal: AbortSignal.timeout(120000)
  }).catch(() => {});
}
// Unload every loaded model (frees the graphics card for ComfyUI). The router loads
// a model again by itself the next time a message asks for it.
// Throws when a model is still there after that, so nothing else is loaded next to it.
// (A llama-server of your own with one fixed model gives no status and can't unload: left alone.)
const holding = async (baseUrl) => (await rawModels(baseUrl)).filter((m) => ['loaded', 'loading'].includes(m.status?.value || m.status)).map((m) => String(m.id || m.name));
async function unloadAll(baseUrl, { wait = 15000 } = {}) {
  let models = [];
  try { models = await listModelInfo(baseUrl); } catch { return; }
  await Promise.all(models.filter((m) => ['loaded', 'loading', 'sleeping'].includes(m.status)).map((m) =>
    fetch(`${trim(baseUrl)}/models/unload?wait=1`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m.name }), signal: AbortSignal.timeout(20000)
    }).catch(() => {})));
  if (!models.length) return;
  for (const until = Date.now() + wait; ; await new Promise((r) => setTimeout(r, 250))) {
    let left;
    try { left = await holding(baseUrl); } catch { return; } // llama-server is gone, and its models too
    if (!left.length) return;
    if (Date.now() >= until) throw new Error(`llama.cpp still has ${left.join(', ')} on the graphics card. Try again in a moment.`);
  }
}

// ---------- 📥 Download / 🗑️ delete (router mode) ----------
// llama-server downloads from Hugging Face into its cache folder by itself and lists the
// model as "downloading" (with progress) until it's done. We just ask and then watch /models.
//   "unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL" ─► POST /models ─► GET /models shows progress ─► ready
// sidecars ['mmproj'] = also fetch the picture "eyes" when the repo has them (llama.cpp's default).
async function download(baseUrl, model, sidecars = ['mmproj']) {
  const res = await fetch(`${trim(baseUrl)}/models`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, sidecars }), signal: AbortSignal.timeout(30000)
  });
  const t = await res.text();
  let data = {};
  try { data = JSON.parse(t); } catch { /* not JSON */ }
  if (!res.ok || data.error) {
    if (res.status === 404 || res.status === 405) throw new Error('This llama-server can\'t download models. Update llama.cpp (winget upgrade llama.cpp) and make sure it runs in router mode (no -m).');
    throw new Error(data.error?.message || `llama.cpp answered ${res.status}: ${t.slice(0, 200)}`);
  }
  return true;
}
// Stop a download (keeps the part already fetched; download again to resume).
async function pause(baseUrl, model) {
  await fetch(`${trim(baseUrl)}/models/unload`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }), signal: AbortSignal.timeout(20000)
  }).catch(() => {});
}
// Delete a model llama-server downloaded (models in your own folder are never touched).
async function remove(baseUrl, model) {
  const res = await fetch(`${trim(baseUrl)}/models?model=${encodeURIComponent(model)}`, { method: 'DELETE', signal: AbortSignal.timeout(30000) });
  if (!res.ok) {
    const t = await res.text();
    let msg = t;
    try { msg = JSON.parse(t).error?.message || t; } catch { /* not JSON */ }
    throw new Error(/cache|preset/i.test(msg) ? 'Only models downloaded by llama.cpp can be deleted here. Delete files in your own models folder yourself.' : `llama.cpp answered ${res.status}: ${String(msg).slice(0, 200)}`);
  }
  return true;
}

module.exports = { health, listModels, listModelInfo, pickModel, resolveModel, thinkFields, samplingFields, embed, load, unloadAll, capsOf, download, pause, remove, usable };
