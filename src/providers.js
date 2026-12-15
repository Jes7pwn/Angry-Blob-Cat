// providers.js
// ------------------------------------------------------------
// 🧩 Where the AI model lives. One small interface, four kinds of "brain":
//
//   model id in Settings            provider        where it runs
//   ─────────────────────────────   ─────────────   ─────────────────────────────
//   Qwen3-8B-Q4_K_M  (no prefix)    your Local AI   this PC: llama.cpp (the default)
//                                                   or Ollama (Settings → Services → Local AI)
//   llamacpp:Qwen3-8B-Q4_K_M        llamacpp        llama.cpp's llama-server on this PC
//   ollama:gpt-oss:20b              ollama          Ollama on this PC
//   openai:qwen2.5-7b-instruct      openai          any OpenAI-compatible server:
//                                                   LM Studio, vLLM, Jan…
//   claude:claude-opus-5-5          claude          ☁️ Anthropic's cloud (optional,
//                                                   off until you turn it on + add a key)
//
// The default is ALWAYS a local model. Claude is only used when you pick it
// in the drop-down, or name it as the quick or backup model yourself.
//
// Every provider answers the same way, so main.js doesn't care which one runs:
//
//   chat({ spec, messages, tools, onToken, signal, ... })
//      └─► { content, thinking, toolCalls: [{ id, function: { name, arguments } }], raw }
//
// Messages use Ollama's shape everywhere ({ role, content, tool_calls, tool_name }).
// Each provider translates them to its own shape on the way out.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const ollama = require('./ollama');
const llamacpp = require('./llamacpp');

let electron = null;
try { electron = require('electron'); } catch { /* tests run without Electron */ }

// ☁️ Claude models offered when Claude is turned on (newest first).
const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const CLAUDE_CAPS = ['completion', 'tools', 'vision', 'thinking'];

// ---------- Model ids ----------
// "gpt-oss:20b" has a colon too, so only these exact prefixes mean another provider.
// No prefix = your Local AI (s.localBackend): llama.cpp unless you picked Ollama.
const LOCAL = ['llamacpp', 'ollama'];
const localBackend = (s) => (s && s.localBackend === 'ollama' ? 'ollama' : 'llamacpp');
const llamaUrl = (s) => trimUrl(s?.llamacpp?.url || 'http://127.0.0.1:8080');
function parseSpec(spec = '', s) {
  const m = /^(openai|claude|ollama|llamacpp):(.+)$/.exec(String(spec));
  return m ? { provider: m[1], name: m[2] } : { provider: localBackend(s), name: String(spec) };
}
const isCloud = (spec) => parseSpec(spec).provider === 'claude';
const isLocal = (spec, s) => LOCAL.includes(parseSpec(spec, s).provider);

// ---------- 🔐 API keys (encrypted on disk, never in settings.json) ----------
let keyDir = () => (electron?.app ? electron.app.getPath('userData') : require('os').tmpdir());
const keyFile = (kind) => path.join(keyDir(), `${kind}-key.bin`);
function saveKey(kind, key) {
  if (!['claude', 'openai'].includes(kind)) throw new Error('Unknown provider');
  const k = String(key || '').trim().replace(/^(Authorization:\s*)?Bearer\s+/i, '').replace(/^x-api-key:\s*/i, '');
  if (!k) { try { fs.unlinkSync(keyFile(kind)); } catch {} return; }
  const ss = electron?.safeStorage;
  fs.mkdirSync(path.dirname(keyFile(kind)), { recursive: true });
  fs.writeFileSync(keyFile(kind), ss?.isEncryptionAvailable() ? ss.encryptString(k) : Buffer.from(k));
}
function readKey(kind) {
  try {
    const buf = fs.readFileSync(keyFile(kind));
    const ss = electron?.safeStorage;
    return ss?.isEncryptionAvailable() ? ss.decryptString(buf) : buf.toString();
  } catch { return ''; }
}
const hasKey = (kind) => !!readKey(kind);

// ---------- 📋 Every model you can pick ----------
// [{ id, name, provider, capabilities: [...] | null, cloud }]
async function listAll(s) {
  const out = [];
  let localErr = null;
  const backend = localBackend(s);
  try {
    const models = backend === 'ollama' ? await ollama.listModelInfo(s.ollamaUrl) : await llamacpp.listModelInfo(llamaUrl(s));
    for (const m of models) out.push({ id: m.name, name: m.name, provider: backend, capabilities: m.capabilities, cloud: false });
  } catch (err) { localErr = err; }

  const oa = s.providers?.openai;
  if (oa?.enabled && oa.baseUrl) {
    try {
      const res = await fetch(`${trimUrl(oa.baseUrl)}/models`, { headers: openaiHeaders(), signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const { data = [] } = await res.json();
        for (const m of data) out.push({ id: `openai:${m.id}`, name: m.id, provider: 'openai', capabilities: null, cloud: false });
      }
    } catch { /* that server is off right now */ }
  }

  if (s.providers?.claude?.enabled && hasKey('claude')) {
    for (const m of CLAUDE_MODELS) out.push({ id: `claude:${m}`, name: m, provider: 'claude', capabilities: CLAUDE_CAPS, cloud: true });
  }

  if (!out.length && localErr) throw localErr;
  return out;
}

// ---------- 🤝 llama.cpp and Ollama side by side ----------
// Settings made before llama.cpp became the default still name Ollama models with no
// prefix ("gpt-oss:20b" as the quick model, "qwen3-vl:8b" as the backup). On llama.cpp
// those names don't exist, so every short message failed. Now a bare name goes to:
//
//   bare name ─► llama.cpp has it? ─ yes ─► llama.cpp
//                     │ no
//                     ▼
//               Ollama is running and has it? ─ yes ─► "ollama:<name>"
//                     │ no
//                     ▼
//               llama.cpp anyway (its error says what's missing)
const ollamaHas = (names, name) => names.includes(name) || (!name.includes(':') && names.includes(`${name}:latest`));
async function routeSpec(s, spec) {
  const m = /^(openai|claude|ollama|llamacpp):/.exec(String(spec || ''));
  if (m || !spec || localBackend(s) !== 'llamacpp') return spec;
  try {
    if ((await llamacpp.listModels(llamaUrl(s))).includes(spec)) return spec;
  } catch { /* llama.cpp is off: maybe Ollama has it */ }
  try {
    if (s.ollamaUrl && ollamaHas(await ollama.listModels(s.ollamaUrl), spec)) return `ollama:${spec}`;
  } catch { /* Ollama is off too */ }
  return spec;
}

// What can this model do? ['completion', 'tools', 'vision', …], or null (don't know).
async function capabilities(s, spec) {
  const { provider, name } = parseSpec(await routeSpec(s, spec), s);
  if (provider === 'claude') return CLAUDE_CAPS;
  try {
    if (provider === 'ollama') {
      const infos = await ollama.listModelInfo(s.ollamaUrl);
      return (infos.find((x) => x.name === name) || infos.find((x) => x.name === `${name}:latest`))?.capabilities ?? null;
    }
    if (provider === 'llamacpp') return (await llamacpp.listModelInfo(llamaUrl(s))).find((x) => x.name === name)?.capabilities ?? null;
  } catch { /* server off */ }
  return null;
}

// Can this model use tools? true / false / null (don't know: just try).
async function canUseTools(s, spec) {
  const caps = await capabilities(s, spec);
  if (caps) return caps.includes('tools');
  return parseSpec(spec, s).provider === 'claude' ? true : null;
}

// 👀 Can this model see pictures itself? (Then pictures go straight to it,
// with no separate vision model.) Only a clear yes counts.
async function canSee(s, spec) {
  const caps = await capabilities(s, spec);
  return !!caps && caps.includes('vision');
}

// ---------- Message helpers ----------
// Some providers need an id on each tool call and its result. Ollama doesn't give
// ids, so we make them up and pair each tool result with the call before it, in order.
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
const trimUrl = (u) => String(u || '').replace(/\/+$/, '');

// ---------- Provider: Ollama (this PC) ----------
async function chatOllama({ s, name, messages, tools, onToken, signal, keepAlive, think, options }) {
  // Ollama only needs its own fields; drop the other providers' extras.
  const clean = messages.map(({ role, content, thinking, tool_calls: tc, tool_name: tn, images }) => ({
    role, content, ...(thinking ? { thinking } : {}), ...(tc ? { tool_calls: tc.map((c) => ({ function: c.function })) } : {}),
    ...(tn ? { tool_name: tn } : {}), ...(images ? { images } : {})
  }));
  return ollama.chat({ baseUrl: s.ollamaUrl, model: name, messages: clean, tools, onToken, signal, keepAlive, think, options });
}

// ---------- Provider: OpenAI-compatible server (LM Studio, llama.cpp, vLLM…) ----------
function openaiHeaders() {
  const key = readKey('openai');
  return { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}
// A picture as a data: URL. We look at the first bytes to name the type.
function imageUrl(b64) {
  const mime = b64.startsWith('/9j/') ? 'jpeg' : b64.startsWith('UklGR') ? 'webp' : b64.startsWith('R0lGOD') ? 'gif' : 'png';
  return `data:image/${mime};base64,${b64}`;
}
function toOpenAI(messages) {
  return withIds(messages).map((m) => {
    if (m.images?.length) {
      return { role: m.role, content: [{ type: 'text', text: String(m.content ?? '') },
        ...m.images.map((b64) => ({ type: 'image_url', image_url: { url: imageUrl(String(b64)) } }))] };
    }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return { role: 'assistant', content: m.content || '', tool_calls: m.tool_calls.map((c) => ({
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
async function chatOpenAI({ s, name, messages, tools, onToken, signal }) {
  const body = { model: name, messages: toOpenAI(messages), stream: true };
  if (tools?.length) body.tools = tools;
  const res = await fetch(`${trimUrl(s.providers.openai.baseUrl)}/chat/completions`, {
    method: 'POST', headers: openaiHeaders(), body: JSON.stringify(body), signal
  });
  if (!res.ok) throw new Error(`The model server answered ${res.status}: ${await res.text()}`);
  return readOpenAIStream(res.body, onToken);
}

// ---------- Provider: 🦙 llama.cpp (this PC, the default) ----------
// Same OpenAI-style chat as above, plus thinking on/off. If the model's template
// doesn't accept our thinking setting, we ask once more without it.
async function chatLlamaCpp({ s, name, messages, tools, onToken, signal, think }) {
  const body = { model: name, messages: toOpenAI(messages), stream: true, ...llamacpp.thinkFields(think) };
  if (tools?.length) body.tools = tools;
  const post = () => fetch(`${llamaUrl(s)}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal
  });
  let res = await post();
  if (!res.ok && 'reasoning_effort' in body) {
    const text = await res.text();
    if (!/reason|think|template/i.test(text)) throw new Error(`llama.cpp answered ${res.status}: ${text}`);
    delete body.reasoning_effort; delete body.chat_template_kwargs;
    res = await post();
  }
  if (!res.ok) throw new Error(`llama.cpp answered ${res.status}: ${await res.text()}`);
  return readOpenAIStream(res.body, onToken);
}

async function readOpenAIStream(stream, onToken = () => {}) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let thinking = '';
  const calls = []; // by index: { id, name, args }
  const handle = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const part = JSON.parse(data);
    if (part.error) throw new Error(part.error.message || String(part.error));
    const delta = part.choices?.[0]?.delta || {};
    const think = delta.reasoning_content || delta.reasoning;
    if (think) thinking += think;
    if (delta.content) { content += delta.content; onToken(delta.content); }
    for (const tc of delta.tool_calls || []) {
      const i = tc.index ?? calls.length;
      calls[i] = calls[i] || { id: '', name: '', args: '' };
      if (tc.id) calls[i].id = tc.id;
      if (tc.function?.name) calls[i].name += tc.function.name;
      if (tc.function?.arguments) calls[i].args += tc.function.arguments;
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
  const toolCalls = calls.filter(Boolean).map((c) => ({ id: c.id || undefined, function: { name: c.name, arguments: argsObject(c.args) } }));
  return { content, thinking, toolCalls };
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
  if (!key) throw new Error('No Claude API key is saved. Add one in Settings → Memory & Speed → Models.');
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
  return { content, thinking: '', toolCalls, raw: { provider: 'claude', blocks: keep } };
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
  const woke = Object.keys(active).filter((k) => active[k] && !CORE_SERVICES.includes(k));
  const short = String(text).trim().length <= (s.routing?.quickMaxChars || 160);
  return short && !attachments && woke.length === 0 ? quick : main;
}

// ---------- The one entry point ----------
async function chat(opts) {
  const { provider, name } = parseSpec(await routeSpec(opts.s, opts.spec), opts.s);
  if (provider === 'openai') return chatOpenAI({ ...opts, name });
  if (provider === 'claude') return chatClaude({ ...opts, name });
  if (provider === 'llamacpp') return chatLlamaCpp({ ...opts, name });
  return chatOllama({ ...opts, name });
}

module.exports = {
  parseSpec, isCloud, isLocal, localBackend, llamaUrl, listAll, chooseModel, canUseTools, canSee, capabilities, routeSpec, chat, saveKey, hasKey, CLAUDE_MODELS,
  // for tests
  _test: { withIds, toOpenAI, toClaude, readOpenAIStream, claudeTools, setKeyDir: (fn) => { keyDir = fn; } }
};
