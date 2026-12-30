// providers.js
// ------------------------------------------------------------
// 🧩 Where the AI model lives. One small interface, five kinds of "brain":
//
//   model id in Settings            provider        where it runs
//   ─────────────────────────────   ─────────────   ─────────────────────────────
//   Qwen3-8B-Q4_K_M  (no prefix)    llamacpp        🦙 llama.cpp's llama-server on this PC
//   llamacpp:Qwen3-8B-Q4_K_M        llamacpp        (the same, said out loud)
//   strata:qwen4-35b-a3b/Balanced   strata          ⚡ Strata on this PC (src/local/strata-server.js)
//   openai:qwen2.5-7b-instruct      openai          any OpenAI-compatible server:
//                                                   LM Studio, vLLM, Jan…
//   claude:claude-opus-5-5          claude          ☁️ Anthropic's cloud (optional,
//                                                   off until you turn it on + add a key)
//   cloud-openai:gpt-…              cloud-openai    ☁️ OpenAI, Gemini, OpenRouter… (src/cloud.js,
//                                                   also off until you add a key)
//
// The default is ALWAYS a local model. A cloud model is only used when you pick it
// in the drop-down, or name it as the quick or backup model yourself.
//
// Every provider answers the same way, so main.js doesn't care which one runs:
//
//   chat({ spec, messages, tools, onToken, signal, ... })
//      └─► { content, thinking, toolCalls: [{ id, function: { name, arguments } }], raw }
//
// Inside the app, messages use one simple shape ({ role, content, tool_calls, images }).
// Each provider translates them to its own shape on the way out.
// (Ollama support was removed in v0.38: llama.cpp is faster.)
// ------------------------------------------------------------

const llamacpp = require('./llamacpp');
const fitchat = require('./fitchat'); // ✂️ a long chat is cut to the model's Context size
const cloud = require('./cloud'); // ☁️ OpenAI, Gemini, OpenRouter…
const rust = require('./host/rust'); // the Tauri preview: Rust streams llama.cpp answers

const strata = require('./local/strata-server'); // ⚡ the other engine for chat models
const turns = require('./local/card-turns'); // 🚦 one engine on the graphics card at a time
const secrets = require('./secrets'); // 🔐 the only place that saves keys

// ☁️ Claude models offered when Claude is turned on (newest first).
const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const CLAUDE_CAPS = ['completion', 'tools', 'vision', 'thinking'];

// ---------- Model ids ----------
// Download names have a colon too ("unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL"), so only these
// exact prefixes mean another provider. No prefix = llama.cpp.
// An old "ollama:" prefix from before v0.38 is read as llama.cpp (the closest name wins).
const DEFAULT_URL = 'http://127.0.0.1:9931';
const llamaUrl = (s) => trimUrl(s?.llamacpp?.url || DEFAULT_URL);
function parseSpec(spec = '') {
  const c = cloud.parse(spec);
  if (c) return { provider: `cloud-${c.id}`, name: c.name };
  const m = /^(openai|claude|strata|ollama|llamacpp):(.+)$/.exec(String(spec));
  if (!m) return { provider: 'llamacpp', name: String(spec) };
  return { provider: m[1] === 'ollama' ? 'llamacpp' : m[1], name: m[2] };
}
const isCloud = (spec) => /^(claude$|cloud-)/.test(parseSpec(spec).provider);
const isLocal = (spec) => parseSpec(spec).provider === 'llamacpp';
const isStrata = (spec) => parseSpec(spec).provider === 'strata';
// How much chat this model reads at once (cloud models don't use this number).
const contextSize = (s, spec) => (isStrata(spec) ? s.strata?.contextSize : s.llamacpp?.contextSize);

// ---------- 🔐 API keys (encrypted by src/secrets.js, never in settings.json) ----------
// 'openai' is the key of your OWN OpenAI-compatible server; OpenAI's cloud is 'cloud-openai'.
const KEYS = ['claude', 'openai', 'meshy', 'brave', ...cloud.IDS.map(cloud.keyFile)];
function saveKey(kind, key) {
  if (!KEYS.includes(kind)) throw new Error('Unknown provider');
  secrets.save(`${kind}-key.bin`, String(key || '').trim().replace(/^(Authorization:\s*)?Bearer\s+/i, '').replace(/^x-api-key:\s*/i, ''));
}
const readKey = (kind) => secrets.read(`${kind}-key.bin`);
const hasKey = (kind) => !!readKey(kind);

// ---------- ☁️ The cloud services in Settings (Claude + src/cloud.js) ----------
// What the Settings window may know: is a key saved, yes or no. Never the key itself.
const CLAUDE = { name: 'Claude (Anthropic)', keyUrl: 'https://platform.claude.com/settings/keys', hint: 'sk-ant-…', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
const cloudKey = (id) => (id === 'claude' ? 'claude' : cloud.keyFile(id));
function cloudStatus(s) {
  return ['openai', 'claude', ...cloud.IDS.filter((id) => id !== 'openai')].map((id) => {
    const svc = id === 'claude' ? CLAUDE : cloud.SERVICES[id];
    const own = (id === 'claude' ? { ...s.providers?.claude, on: s.providers?.claude?.enabled } : s.cloud?.[id]) || {};
    return { id, name: svc.name, keyUrl: svc.keyUrl, hint: svc.hint, note: svc.note || '', efforts: svc.efforts || [], canFilter: id !== 'claude',
      hasKey: hasKey(cloudKey(id)), on: !!own.on, effort: own.effort || '', filter: own.filter || '' };
  });
}
// changes: { key, on, effort, filter } → what to put in settings.json (never the key)
function cloudChange(id, { key, on, effort, filter } = {}) {
  if (id !== 'claude' && !cloud.SERVICES[id]) throw new Error('Unknown service');
  if (key !== undefined) {
    saveKey(cloudKey(id), key);
    cloud.forget(id);
    on = !!String(key).trim(); // saving a key turns the service on, forgetting it turns it off
  }
  const out = {};
  if (on !== undefined) out[id === 'claude' ? 'enabled' : 'on'] = !!on;
  if (effort !== undefined) out.effort = String(effort);
  if (filter !== undefined && id !== 'claude') out.filter = String(filter).slice(0, 200);
  return out;
}
async function cloudCheck(id) {
  if (id !== 'claude') return cloud.check(id, readKey(cloudKey(id)));
  const key = readKey('claude');
  if (!key) return { ok: false, text: 'No key saved yet.' };
  try {
    AnthropicSDK = AnthropicSDK || require('@anthropic-ai/sdk').default;
    await new AnthropicSDK({ apiKey: key, timeout: 8000, maxRetries: 0 }).models.list({ limit: 1 });
    return { ok: true, text: `✅ The key works. ${CLAUDE_MODELS.length} models offered.` };
  } catch (err) { return { ok: false, text: err.status === 401 ? '❌ Anthropic didn\'t accept this key.' : `❌ Can't check it now${err.status ? ` (Anthropic answered ${err.status})` : ': can\'t reach Anthropic'}.` }; }
}

// Is this address on your PC or home network? A server anywhere else is marked ☁️ too.
function isHome(url) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { return true; }
  return !host.includes('.') && !/^[23][0-9a-f]{3}:/i.test(host) // localhost, a PC's name, ::1, fd…
    || /^(127|10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host)
    || /\.(local|lan|home|internal|ts\.net)$/i.test(host);
}

// ---------- 📋 Every model you can pick ----------
// [{ id, name, provider, capabilities: [...] | null, cloud }]
async function listAll(s) {
  const clouds = Promise.all(cloud.IDS.filter((id) => s.cloud?.[id]?.on && hasKey(cloudKey(id))).map((id) => cloud.list(id, s, readKey(cloudKey(id)))));
  const out = [];
  let localErr = null;
  try {
    // Half-downloaded models can't answer yet: they stay out of the drop-down.
    const models = (await llamacpp.listModelInfo(llamaUrl(s))).filter(llamacpp.usable);
    for (const m of models) out.push({ id: m.name, name: m.name, provider: 'llamacpp', capabilities: m.capabilities, cloud: false });
  } catch (err) { localErr = err; }

  // ⚡ Listed whenever it's switched on: it starts by itself with your first message.
  if (s.strata?.on && s.strata.model) out.unshift({ id: strata.spec(s), name: `⚡ ${s.strata.model}`, provider: 'strata', capabilities: await strataCaps(s), cloud: false });

  const oa = s.providers?.openai;
  if (oa?.enabled && oa.baseUrl) {
    try {
      const res = await fetch(`${trimUrl(oa.baseUrl)}/models`, { headers: openaiHeaders(), signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const { data = [] } = await res.json();
        for (const m of data) out.push({ id: `openai:${m.id}`, name: m.id, provider: 'openai', capabilities: null, cloud: !isHome(oa.baseUrl) });
      }
    } catch { /* that server is off right now */ }
  }

  if (s.providers?.claude?.enabled && hasKey('claude')) {
    for (const m of CLAUDE_MODELS) out.push({ id: `claude:${m}`, name: m, provider: 'claude', capabilities: CLAUDE_CAPS, cloud: true });
  }

  for (const models of await clouds) out.push(...models);

  if (!out.length && localErr) throw localErr;
  return out;
}

// ---------- 🔎 Which llama.cpp model is meant? ----------
// Settings can hold a short or old name ("UD-IQ4_XS", "gpt-oss:20b" from the Ollama days),
// but llama.cpp knows the full names. We pick the closest one that can chat:
//
//   name ─► llama.cpp has exactly that? ─ yes ─► use it
//                     │ no
//                     ▼
//          closest name that chats (every word matches) ─► use it
//                     │ none
//                     ▼
//          keep the name (llama.cpp's error says what's missing)
async function routeSpec(s, spec) {
  if (!spec) return spec;
  const { provider, name } = parseSpec(spec);
  if (provider !== 'llamacpp') return spec;
  try {
    const models = await llamacpp.listModelInfo(llamaUrl(s));
    if (models.some((m) => m.name === name && llamacpp.usable(m))) return name;
    const w = name.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);
    const hit = w.length && models.filter(llamacpp.usable).find((m) => !m.capabilities.includes('embedding') && w.every((x) => m.name.toLowerCase().includes(x)));
    if (hit) return hit.name;
  } catch { /* llama.cpp is off: its error will say so */ }
  return name;
}

const strataCaps = async (s) => {
  const h = await strata.health(s);
  return ['completion', 'tools', 'thinking', ...(h.up && !h.sees ? [] : ['vision'])]; // off right now: Qwen4 can see
};

// What can this model do? ['completion', 'tools', 'vision', …], or null (don't know).
async function capabilities(s, spec) {
  const { provider, name } = parseSpec(await routeSpec(s, spec));
  if (provider === 'claude') return CLAUDE_CAPS;
  if (provider === 'strata') return strataCaps(s);
  const c = cloud.parse(spec);
  if (c) return cloud.capabilities(c.id, name, readKey(cloudKey(c.id)));
  try {
    if (provider === 'llamacpp') return (await llamacpp.listModelInfo(llamaUrl(s))).find((x) => x.name === name)?.capabilities ?? null;
  } catch { /* server off */ }
  return null;
}

// Can this model use tools? true / false / null (don't know: just try).
async function canUseTools(s, spec) {
  const caps = await capabilities(s, spec);
  if (caps) return caps.includes('tools');
  return parseSpec(spec).provider === 'claude' ? true : null;
}

// 👀 Can this model see pictures itself? (Then pictures go straight to it,
// with no separate vision model.) Only a clear yes counts.
async function canSee(s, spec) {
  const caps = await capabilities(s, spec);
  return !!caps && caps.includes('vision');
}

// ---------- Message helpers ----------
// Every provider here needs an id on each tool call and its result. Models don't
// always give one, so we make them up and pair each tool result with the call before it, in order.
function withIds(messages) {
  let pending = [];
  return messages.map((m, i) => {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const calls = m.tool_calls.map((c, j) => ({ ...c, id: c.id || `call_${i}_${j}` }));
      pending = calls.map((c) => c.id);
      return { ...m, tool_calls: calls };
    }
    if (m.role === 'tool') {
      const next = pending.shift();
      return { ...m, tool_call_id: m.tool_call_id || next || `call_${i}` };
    }
    return m;
  });
}
const argsObject = (a) => {
  if (a && typeof a === 'object') return a;
  try { return JSON.parse(a || '{}'); } catch { return {}; }
};
// Arguments the model just wrote. Broken JSON stays text, so the tool check can say what's wrong
// (src/toolargs.js) instead of running the tool with nothing filled in.
const argsOrText = (a) => { try { return JSON.parse(a || '{}'); } catch { return a; } };
const trimUrl = (u) => String(u || '').replace(/\/+$/, '');

// ---------- Provider: OpenAI-compatible server (LM Studio, vLLM, Jan…) ----------
function openaiHeaders() {
  const key = readKey('openai');
  return { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}
// A picture as a data: URL. We look at the first bytes to name the type.
function imageUrl(b64) {
  const mime = b64.startsWith('/9j/') ? 'jpeg' : b64.startsWith('UklGR') ? 'webp' : b64.startsWith('R0lGOD') ? 'gif' : 'png';
  return `data:image/${mime};base64,${b64}`;
}
// reasoning: also send back what the model thought before each tool call (llama.cpp only).
// Qwen4 uses it to carry on where it was, instead of thinking everything through again.
function toOpenAI(messages, { reasoning = false } = {}) {
  return withIds(messages).map((m) => {
    if (m.images?.length) {
      return { role: m.role, content: [{ type: 'text', text: String(m.content ?? '') },
        ...m.images.map((b64) => ({ type: 'image_url', image_url: { url: imageUrl(String(b64)) } }))] };
    }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return { role: 'assistant', content: m.content || '', ...(reasoning && m.thinking ? { reasoning_content: m.thinking } : {}), tool_calls: m.tool_calls.map((c) => ({
        id: c.id, type: 'function', function: { name: c.function.name, arguments: JSON.stringify(argsObject(c.function.arguments)) }
      })) };
    }
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id, content: String(m.content ?? '') };
    return { role: m.role, content: String(m.content ?? '') };
  });
}

//   server sends "Server-Sent Events", one per line:
//     data: {"choices":[{"delta":{"content":"Hel"}}]}
//     data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"q"}}]}}]}
//     data: [DONE]
async function chatOpenAI({ s, name, messages, tools, knownTools, onToken, onToolWriting, signal }) {
  const body = { model: name, messages: toOpenAI(messages), stream: true };
  if (tools?.length) body.tools = tools;
  const res = await fetch(`${trimUrl(s.providers.openai.baseUrl)}/chat/completions`, {
    method: 'POST', headers: openaiHeaders(), body: JSON.stringify(body), signal
  });
  if (!res.ok) throw new Error(`The model server answered ${res.status}: ${await res.text()}`);
  return withRescue(await readOpenAIStream(res.body, toolTextFilter(onToken), onToolWriting), tools, knownTools);
}

// ---------- Provider: 🦙 llama.cpp (this PC, the default and only local AI) ----------
// Same OpenAI-style chat as above, plus thinking on/off. If the model's template
// doesn't accept our thinking setting, we ask once more without it.
// Thinking levels a model's template turned down, so we don't ask wrong twice: model → level to use instead.
const effortFix = new Map();

// "reasoning_effort "medium" is not supported by the chat template, supported levels: low, high, xhigh"
// → the closest level it does take (medium → high, else low), or '' to send none.
function closestEffort(wanted, errorText) {
  // Thinking off: never swap it for a real level (enable_thinking: false still goes along).
  if (String(wanted).toLowerCase() === 'none') return '';
  const m = /supported levels?:\s*([a-z, ]+)/i.exec(String(errorText));
  if (!m) return '';
  const ok = m[1].split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const order = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const at = order.indexOf(String(wanted).toLowerCase());
  if (at < 0 || !ok.length) return '';
  // Look one step up first, then one down, then further out.
  for (let d = 1; d < order.length; d++) {
    for (const i of [at + d, at - d]) if (order[i] && ok.includes(order[i])) return order[i];
  }
  return '';
}

// The request both the Node and the Rust chat loop send, before tools are added.
const llamaBody = (s, name, messages, think) => ({
  model: name, messages: toOpenAI(messages, { reasoning: true }), stream: true,
  ...llamacpp.samplingFields(name, think, s.llamacpp?.extraArgs), ...llamacpp.thinkFields(think)
});

async function chatLlamaCpp(opts) {
  const { s, name, messages, tools, think, onFit } = opts;
  const body = llamaBody(s, name, messages, think);
  // ✂️ Too long for the Context size? The oldest messages stay out (src/fitchat.js).
  return fitchat.ask({ s, name, messages: body.messages, tools, onFit,
    post: (fitted) => postLlamaCpp({ ...opts, body: { ...body, messages: fitted } }) });
}

async function postLlamaCpp({ s, name, body, tools, knownTools, onToken, onToolWriting, signal }) {
  const fixKey = `${name}|${body.reasoning_effort || ''}`;
  if (effortFix.has(fixKey)) {
    const level = effortFix.get(fixKey);
    if (level) body.reasoning_effort = level; else delete body.reasoning_effort;
  }
  if (tools?.length) body.tools = tools;
  // 🦀 Tauri preview: Rust posts, reads the stream, hides/rescues written tool calls
  // and remembers refused thinking levels itself (src-tauri/src/chat.rs).
  if (rust.ready()) {
    const toolNames = [...new Set([...(tools || []).map((t) => t.function?.name).filter(Boolean), ...(knownTools || [])])];
    return rust.chatStream({ url: llamaUrl(s), body, toolNames, onToken, signal });
  }
  const post = () => fetch(`${llamaUrl(s)}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal
  });
  let res = await post();
  if (!res.ok && 'reasoning_effort' in body) {
    const text = await res.text();
    if (!/reason|think|template/i.test(text)) throw new Error(`llama.cpp answered ${res.status}: ${text}`);
    const level = closestEffort(body.reasoning_effort, text);
    effortFix.set(fixKey, level); // remembered until the app restarts: no more failed first tries
    if (level) body.reasoning_effort = level; else delete body.reasoning_effort;
    res = await post();
  }
  if (!res.ok) throw new Error(`llama.cpp answered ${res.status}: ${await res.text()}`);
  return withRescue(await readOpenAIStream(res.body, toolTextFilter(onToken), onToolWriting), tools, knownTools);
}

// ---------- Provider: ⚡ Strata (this PC) ----------
// The same OpenAI-style chat. The graphics card has room for one big model, so llama.cpp's
// chat models step aside first (memory search has its own small server and stays).
//
// Its answers share one pool of chat memory. Full? Then this answer waits until it has Strata
// for itself and asks once more (only when nothing was written yet).
const poolFull = (err) => /shared_kv_pool|out of physical pages/i.test(err?.message || '');
async function chatStrata(opts) {
  let wrote = false;
  const seen = (f) => (...a) => { wrote = true; return f?.(...a); };
  const o = { ...opts, onToken: seen(opts.onToken), onToolWriting: seen(opts.onToolWriting) };
  try { return await strataTurn(o); } catch (err) {
    if (!poolFull(err)) throw err;
    if (!wrote) { try { return await strataTurn(o, true); } catch (again) { if (!poolFull(again)) throw again; } }
    throw new Error('Strata ran out of chat memory. Start a new chat, or pick a smaller Context size in Settings → 🦙 Models → ⚡ Strata engine → More choices.');
  }
}
async function strataTurn(opts, alone = false) {
  if (!opts.s.strata?.on) throw new Error('Strata is switched off. Turn it on in Settings → 🦙 Models → ⚡ Strata, or pick another model.');
  const release = await turns.take('strata', { signal: opts.signal, alone });
  try { return await askStrata(opts); } finally { release(); }
}
// Load it before the first question.
async function warmStrata(s) {
  const release = await turns.take('strata');
  try { await llamacpp.unloadAll(llamaUrl(s)); return await strata.ensure(s); } finally { release(); }
}
async function askStrata({ s, name, messages, tools, knownTools, onToken, onToolWriting, signal, think, onFit }) {
  await llamacpp.unloadAll(llamaUrl(s));
  signal?.throwIfAborted();
  const server = await untilAbort(strata.ensure(s), signal); // the first message can wait while it loads
  const body = { ...llamaBody({}, name, messages, think), model: server.model };
  if (tools?.length) body.tools = tools;
  // ✂️ fitchat reads the size from the llama.cpp settings, so it gets Strata's here.
  const size = { ...s, llamacpp: { url: strata.url(s), contextSize: server.context || s.strata.contextSize } };
  return fitchat.ask({ s: size, name, messages: body.messages, tools, onFit, post: async (fitted) => {
    const res = await fetch(`${strata.url(s)}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, messages: fitted }), signal
    });
    if (!res.ok) throw new Error(`Strata answered ${res.status}: ${await res.text()}`);
    return withRescue(await readOpenAIStream(res.body, toolTextFilter(onToken), onToolWriting), tools, knownTools);
  } });
}
// Stop waiting when you press Stop (what we waited for goes on by itself).
function untilAbort(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

// 🦀 For the Tauri preview's Rust chat loop (src-tauri/src/chat.rs): the request it sends
// each round, before tools are added. null = not a llama.cpp model (Node does those).
async function llamaRequest({ s, spec, messages, think }) {
  const { provider, name } = parseSpec(await routeSpec(s, spec));
  if (provider !== 'llamacpp') return null;
  await strata.unload(s);
  return { url: llamaUrl(s), body: llamaBody(s, name, messages, think) };
}

// ---------- 🛟 Tool calls written as plain text ----------
//
// llama-server turns the model's tool call into a real one when it can read it.
// Sometimes it can't (a closing tag is missing, the template didn't match), and
// the call lands in the answer as TEXT, so nothing runs. Two shapes we rescue:
//
//   Qwen "XML":   <tool_call><function=blender_run><parameter=code>import bpy…</parameter>…</function></tool_call>
//   Hermes JSON:  <tool_call>{"name": "web_search", "arguments": {"query": "…"}}</tool_call>
//
// Closing tags may be missing; a value ends at the next <parameter=, </function> or </tool_call>.
// Only names of tools we offered count, so normal talk about tags is left alone.
const TOOL_TEXT = /<tool_call>|<function=/;

function parseValue(raw) {
  const v = String(raw).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  const t = v.trim();
  if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(t) || /^[[{]/.test(t)) { try { return JSON.parse(t); } catch { /* plain text */ } }
  return v;
}

function rescueToolCalls(content, toolNames) {
  const text = String(content || '');
  const start = text.search(TOOL_TEXT);
  if (start < 0) return null;
  const known = new Set(toolNames || []);
  const calls = [];
  // Qwen XML: each <function=name> … up to the next <function= or the end.
  const fnRe = /<function=([\w.-]+)>([\s\S]*?)(?=<function=|$)/g;
  for (let m; (m = fnRe.exec(text));) {
    if (!known.has(m[1])) continue;
    const body = m[2].replace(/<\/function>[\s\S]*$/, '').replace(/<\/tool_call>[\s\S]*$/, '');
    const args = {};
    const pRe = /<parameter=([\w.-]+)>([\s\S]*?)(?=<\/parameter>|<parameter=|$)/g;
    for (let p; (p = pRe.exec(body));) args[p[1]] = parseValue(p[2]);
    calls.push({ name: m[1], args });
  }
  // Hermes JSON inside <tool_call> … </tool_call> (closing tag optional).
  if (!calls.length) {
    const jsonRe = /<tool_call>\s*(\{[\s\S]*?\})\s*(?:<\/tool_call>|$)/g;
    for (let m; (m = jsonRe.exec(text));) {
      try {
        const j = JSON.parse(m[1]);
        const name = j.name || j.function?.name;
        if (known.has(name)) calls.push({ name, args: argsObject(j.arguments ?? j.parameters ?? j.function?.arguments ?? {}) });
      } catch { /* not JSON */ }
    }
  }
  if (!calls.length) return null;
  return {
    content: text.slice(0, start).trim(),
    toolCalls: calls.map((c, i) => ({ id: `rescued_${Date.now().toString(36)}_${i}`, function: { name: c.name, arguments: c.args } }))
  };
}

// While streaming, hold text back once a written tool call starts, so the chat
// doesn't show raw <tool_call> tags (a half-typed "<tool" waits a moment too).
function toolTextFilter(onToken) {
  let shown = 0;
  let all = '';
  let stopped = false;
  return (piece) => {
    all += piece;
    if (stopped) return;
    const hit = all.search(TOOL_TEXT);
    let upTo = all.length;
    if (hit >= 0) { upTo = hit; stopped = true; } else {
      const lt = all.lastIndexOf('<');
      if (lt >= 0 && ('<tool_call>'.startsWith(all.slice(lt)) || '<function='.startsWith(all.slice(lt)))) upTo = lt;
    }
    if (upTo > shown) { onToken(all.slice(shown, upTo)); shown = upTo; }
  };
}

// Use the rescue when the server found no real tool call.
//   tools = what we offered this round
//   known = every switched-on tool's name (the model may call one we left out this round,
//           like obsidian_status when the message didn't say "notes"; runTool still checks it's on)
// A written call we can't run (tool switched off, or no tools this round) is cut out of the
// answer, so the chat never ends on raw <tool_call> tags. `strayTool` says what was cut.
function withRescue(reply, tools, known = []) {
  if (reply.toolCalls.length) return reply;
  const names = [...new Set([...(tools || []).map((t) => t.function?.name).filter(Boolean), ...(known || [])])];
  // Cut off in the middle of a written call? Half a file must not be saved: don't run it.
  const rescued = names.length && !reply.cut ? rescueToolCalls(reply.content, names) : null;
  if (rescued) return { ...reply, ...rescued, rescued: true };
  const text = String(reply.content || '');
  const start = text.search(TOOL_TEXT);
  if (start < 0) return reply;
  const stray = /<function=([\w.-]+)>/.exec(text)?.[1] || /"name"\s*:\s*"([\w.-]+)"/.exec(text.slice(start))?.[1] || 'a tool';
  return { ...reply, content: text.slice(0, start).trim(), strayTool: stray };
}

// onToolWriting(name, argsSoFar): the model is writing a tool call (a long one can take minutes).
async function readOpenAIStream(stream, onToken = () => {}, onToolWriting = () => {}) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let thinking = '';
  const calls = []; // by index: { id, name, args }
  const details = [];
  let cut = false;      // the answer stopped because it ran out of room, not because it was done
  let promptTokens = 0; // how long the prompt really was (llama.cpp says so at the end)
  const handle = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const part = JSON.parse(data);
    if (part.error) throw new Error(part.error.message || String(part.error));
    if (part.timings) promptTokens = (part.timings.prompt_n || 0) + (part.timings.cache_n || 0);
    const why = part.choices?.[0]?.finish_reason;
    if (why === 'length') cut = true;
    if (why === 'insufficient_system_resource' || why === 'aborted') throw new Error('it is too busy right now. Try again in a minute.'); // DeepSeek
    const delta = part.choices?.[0]?.delta || {};
    const think = delta.reasoning_content || delta.reasoning;
    if (think) thinking += think;
    // Mistral's thinking models send a list of pieces instead of plain text.
    let piece = delta.content;
    if (Array.isArray(piece)) {
      for (const p of piece) if (p.type === 'thinking') thinking += (p.thinking || []).map((x) => x.text || '').join('');
      piece = piece.map((p) => p.text || '').join('');
    }
    if (piece) { content += piece; onToken(piece); }
    // OpenRouter: the model's thinking in a form that has to go back with its tool results.
    for (const d of delta.reasoning_details || []) {
      const last = details[details.length - 1];
      if (last && last.type === d.type && last.index === d.index && !/encrypted/.test(d.type)) {
        for (const k of Object.keys(d)) last[k] = ['text', 'summary'].includes(k) ? (last[k] || '') + (d[k] || '') : d[k] ?? last[k];
      } else details.push({ ...d });
    }
    for (const tc of delta.tool_calls || []) {
      const i = tc.index ?? calls.length;
      calls[i] = calls[i] || { id: '', name: '', args: '' };
      if (tc.id) calls[i].id = tc.id;
      if (tc.extra_content) calls[i].extra = tc.extra_content; // Gemini's thought signature (src/cloud.js sends it back)
      if (tc.function?.name) calls[i].name += tc.function.name;
      if (tc.function?.arguments) calls[i].args += tc.function.arguments;
      onToolWriting(calls[i].name, calls[i].args);
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) { handle(buffer.slice(0, nl).trim()); buffer = buffer.slice(nl + 1); }
  }
  handle(buffer.trim());
  const toolCalls = calls.filter(Boolean).map((c) => ({ id: c.id || undefined, ...(c.extra ? { extra_content: c.extra } : {}), function: { name: c.name, arguments: argsOrText(c.args) } }));
  return { content, thinking, toolCalls, ...(cut ? { cut } : {}), ...(promptTokens ? { promptTokens } : {}), ...(details.length ? { details } : {}) };
}

// ---------- Provider: ☁️ Claude (Anthropic, optional) ----------
// Uses the official @anthropic-ai/sdk. Thinking is left on its default (adaptive),
// and "effort" (low…max) sets how hard it thinks.
function toClaude(messages) {
  const system = [];
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of withIds(messages)) {
    if (m.role === 'system') { system.push(String(m.content || '')); continue; }
    if (m.role === 'user') { push('user', [{ type: 'text', text: String(m.content || '') || '(empty message)' }]); continue; }
    if (m.role === 'tool') { push('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content ?? '') }]); continue; }
    if (m.role === 'assistant') {
      // Claude's own earlier turn: send its blocks back unchanged (keeps its thinking valid).
      if (m._raw?.provider === 'claude') { push('assistant', m._raw.blocks); continue; }
      const blocks = [];
      if (m.content) blocks.push({ type: 'text', text: String(m.content) });
      for (const c of m.tool_calls || []) blocks.push({ type: 'tool_use', id: c.id, name: c.function.name, input: argsObject(c.function.arguments) });
      push('assistant', blocks);
    }
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '(start)' }] });
  return { system: system.join('\n\n'), messages: out };
}

const claudeTools = (tools) => (tools || []).map((t) => ({
  name: t.function.name, description: t.function.description, input_schema: t.function.parameters
}));

// Models that support server-side refusal fallbacks (Haiku doesn't).
const hasServerFallback = (name) => /^claude-(fable-5|opus-5|sonnet-5-5)/.test(name);

let AnthropicSDK = null;
async function chatClaude({ s, name, messages, tools, onToken, signal }) {
  const key = readKey('claude');
  if (!key) throw new Error('No Claude API key is saved. Add one in Settings → 🦙 Models → ☁️ Cloud services.');
  AnthropicSDK = AnthropicSDK || require('@anthropic-ai/sdk').default;
  const client = new AnthropicSDK({ apiKey: key });
  const { system, messages: msgs } = toClaude(messages);
  const params = {
    model: name,
    max_tokens: 64000,
    messages: msgs,
    output_config: { effort: s.providers?.claude?.effort || 'medium' }
  };
  if (system) params.system = system;
  const defs = claudeTools(tools);
  if (defs.length) params.tools = defs;
  // If Claude declines a request, the API re-runs it on a fitting fallback model in the same call.
  if (hasServerFallback(name)) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }

  const stream = client.beta.messages.stream(params, { signal });
  stream.on('text', (t) => onToken?.(t));
  const msg = await stream.finalMessage();

  let content = '';
  const toolCalls = [];
  for (const b of msg.content) {
    if (b.type === 'text') content += b.text;
    if (b.type === 'tool_use') toolCalls.push({ id: b.id, function: { name: b.name, arguments: b.input || {} } });
  }
  // A refusal can cut a tool call off halfway: never run that turn's tools.
  if (msg.stop_reason === 'refusal') {
    const note = '\n\n(Claude declined this request.)';
    onToken?.(note);
    return { content: content + note, thinking: '', toolCalls: [] };
  }
  const keep = msg.content.filter((b) => ['text', 'thinking', 'redacted_thinking', 'tool_use'].includes(b.type));
  return { content, thinking: '', toolCalls, ...(msg.stop_reason === 'max_tokens' ? { cut: true } : {}), raw: { provider: 'claude', blocks: keep } };
}

// ---------- 🚦 Routing: which model answers this message ----------
//   short everyday message, no attachment, no special tools woken
//        └─► quick model (if you set one), e.g. a small fast local model
//   anything else ─► the model picked in the drop-down
// (The backup model is handled in main.js: it's tried when a model call fails.)
const CORE_SERVICES = ['web', 'memory', 'learn'];
function chooseModel(s, { text = '', attachments = false, active = {} } = {}) {
  const main = s.model;
  const quick = s.routing?.quickModel;
  if (!quick || quick === main) return main;
  // Strata and llama.cpp can't both be on the graphics card: swapping for one short answer is slower.
  if (isStrata(main) !== isStrata(quick) && !isCloud(quick) && !isCloud(main)) return main;
  const woke = Object.keys(active).filter((k) => active[k] && !CORE_SERVICES.includes(k));
  const short = String(text).trim().length <= (s.routing?.quickMaxChars || 160);
  return short && !attachments && woke.length === 0 ? quick : main;
}

// ---------- The one entry point ----------
async function chat(opts) {
  const { provider, name } = parseSpec(await routeSpec(opts.s, opts.spec));
  if (provider === 'openai') return chatOpenAI({ ...opts, name });
  if (provider === 'claude') return chatClaude({ ...opts, name });
  const c = cloud.parse(opts.spec);
  if (c) return cloud.chat({ ...opts, name }, c.id, readKey(cloudKey(c.id)), { withIds, toOpenAI, imageUrl, argsObject, argsOrText, readOpenAIStream, toolTextFilter, withRescue });
  if (provider === 'strata') return chatStrata({ ...opts, name });
  const release = await turns.take('llamacpp', { signal: opts.signal,
    giveUp: () => (strata.isStarting() ? 'Strata is still starting, and only one of the two engines fits on the graphics card. Wait for it, or press Cancel in Settings → 🦙 Models → ⚡ Strata engine.' : '') });
  try {
    await strata.unload(opts.s); // ⚡ Strata's model steps aside (nothing to do when Strata is off)
    return await chatLlamaCpp({ ...opts, name });
  } finally { release(); }
}

module.exports = {
  closestEffort, llamaRequest,
  parseSpec, isCloud, isLocal, isStrata, contextSize, llamaUrl, DEFAULT_URL, listAll, chooseModel, canUseTools, canSee, capabilities, routeSpec, chat, warmStrata, saveKey, hasKey, readKey, CLAUDE_MODELS, cloudStatus, cloudChange, cloudCheck,
  // for tests
  _test: { isHome, imageUrl, argsObject, argsOrText, withIds, toOpenAI, toClaude, readOpenAIStream, claudeTools, rescueToolCalls, toolTextFilter, withRescue }
};
