// cloud.js
// ------------------------------------------------------------
// ☁️ Cloud services you can add with your own API key: OpenAI, Gemini, OpenRouter…
// (Claude has its own code in src/providers.js, but shares the same picker in Settings.)
//
//   Settings → 🦙 Models → ☁️ Cloud services
//        │  pick a service, paste its key
//        ▼
//   secrets.save('cloud-openai-key.bin')          the key, encrypted
//   settings.cloud.openai = { on, filter, effort } everything that isn't secret
//        │
//        ▼
//   its models join the drop-down as  cloud-openai:<model>
//
// All off by default, and never picked for you.
//
// Two ways to talk to a service (`api` below):
//   'responses'  OpenAI's newer API. Its new models only accept tools here. xAI recommends it too.
//   'chat'       the older chat/completions shape, which most other services copied
//
// Add a service: one more entry in SERVICES, its key file in SAVED_SECRETS (src/main.js),
// and its name in the README's Privacy section.
// ------------------------------------------------------------

const trimUrl = (u) => String(u || '').replace(/\/+$/, '');
const caps = (...more) => ['completion', ...more];
const NOT_CHAT = /embed|whisper|tts|audio|speech|transcri|realtime|live|image|video|imagine|moderation|guard|orpheus|ocr/i;
const DATED = /-(\d{4}-\d{2}-\d{2}|\d{4})$/; // a frozen copy of a model that is also listed without the date

// models(list) turns the service's own model list into [{ name, capabilities }] (null = it doesn't say).
const SERVICES = {
  openai: {
    name: 'OpenAI', api: 'responses', url: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys', hint: 'sk-…',
    note: 'Needs API credit at platform.openai.com. A ChatGPT Plus plan does not include it.',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    models: (list) => list.filter((m) => /^(gpt-([4-9]|\d\d)|o\d)/.test(m.id) && !NOT_CHAT.test(m.id) && !DATED.test(m.id) && !/^gpt-4($|-(turbo|\d))|search|instruct|codex|deep-research/.test(m.id))
      .map((m) => ({ name: m.id, capabilities: /^gpt-4/.test(m.id) ? caps('tools', 'vision') : caps('tools', 'vision', 'thinking') }))
  },
  gemini: {
    name: 'Google Gemini', api: 'chat', url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey', hint: 'AIza…',
    note: 'This key is separate from the Google sign-in used for Gmail and Calendar.',
    models: (list) => list.map((m) => ({ ...m, id: String(m.id).replace(/^models\//, '') }))
      .filter((m) => /^gemini-/.test(m.id) && !NOT_CHAT.test(m.id) && !/omni|robotics|computer-use/.test(m.id))
      .map((m) => ({ name: m.id, capabilities: caps('tools', 'vision', 'thinking') }))
  },
  openrouter: {
    name: 'OpenRouter', api: 'chat', url: 'https://openrouter.ai/api/v1', checkPath: '/key', // its model list answers without a key
    keyUrl: 'https://openrouter.ai/settings/keys', hint: 'sk-or-…',
    note: 'One key for hundreds of models from many companies. The 40 newest that can use tools are listed; use the "Only show" box to find others.',
    max: 40,
    models: (list) => list.filter((m) => m.supported_parameters?.includes('tools'))
      .sort((a, b) => (b.created || 0) - (a.created || 0))
      .map((m) => ({ name: m.id, capabilities: caps('tools', ...(m.architecture?.input_modalities?.includes('image') ? ['vision'] : []), ...(m.supported_parameters.includes('reasoning') ? ['thinking'] : [])) }))
  },
  mistral: {
    name: 'Mistral', api: 'chat', url: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys', hint: 'API key',
    models: (list) => list.filter((m) => m.capabilities?.completion_chat && !m.deprecation && !DATED.test(m.id) && !NOT_CHAT.test(m.id))
      .map((m) => ({ name: m.id, capabilities: caps(...(m.capabilities.function_calling ? ['tools'] : []), ...(m.capabilities.vision ? ['vision'] : []), ...(m.capabilities.reasoning ? ['thinking'] : [])) }))
  },
  deepseek: {
    name: 'DeepSeek', api: 'chat', url: 'https://api.deepseek.com',
    keyUrl: 'https://platform.deepseek.com/api_keys', hint: 'sk-…',
    note: 'Flash is the cheap, fast one and can see pictures. Pro costs more and can\'t see pictures. "Automatic" thinks on High; pick Off for quicker, cheaper answers.',
    efforts: ['off', 'low', 'high', 'max'],
    models: (list) => list.map((m) => ({ name: m.id, capabilities: caps('tools', ...(/flash/.test(m.id) ? ['vision'] : []), 'thinking') }))
  },
  groq: {
    name: 'Groq', api: 'chat', url: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys', hint: 'gsk_…',
    note: 'Very fast open models. Not the same company as Grok.',
    models: (list) => list.filter((m) => m.active !== false && !NOT_CHAT.test(m.id)).map((m) => ({ name: m.id, capabilities: null }))
  },
  xai: {
    name: 'Grok (xAI)', api: 'responses', url: 'https://api.grok.com/v1', include: ['reasoning.encrypted_content'],
    keyUrl: 'https://console.x.ai', hint: 'xai-…',
    models: (list) => list.filter((m) => !NOT_CHAT.test(m.id)).map((m) => ({ name: m.id, capabilities: null }))
  }
};

const IDS = Object.keys(SERVICES);
const keyFile = (id) => `cloud-${id}`; // + "-key.bin" (src/providers.js)
const specOf = (id, name) => `cloud-${id}:${name}`;

// "cloud-openai:gpt-…" ─► { id: 'openai', name: 'gpt-…' }, or null
function parse(spec) {
  const m = /^cloud-([a-z]+):(.+)$/.exec(String(spec || ''));
  return m && SERVICES[m[1]] ? { id: m[1], name: m[2] } : null;
}

// ---------- 🩺 Errors in plain words (never with the key in them) ----------
function cloudError(message, name = 'Error') { return Object.assign(new Error(message), { name, cloud: true }); }
function explain(id, status, body, key = '') {
  const svc = SERVICES[id];
  let said = String(body || '');
  try { const j = JSON.parse(said); const e = (Array.isArray(j) ? j[0] : j); said = e.error?.message || e.message || e.detail || said; } catch { /* not JSON */ }
  said = (typeof said === 'string' ? said : JSON.stringify(said)).slice(0, 300);
  if (key) said = said.split(key).join('(your key)');
  const where = `Settings → 🦙 Models → ☁️ Cloud services`;
  if (status === 401 || /api.?key.{0,20}(not valid|invalid|expired)|(invalid|incorrect|pass a valid).{0,10}api.?key/i.test(said)) return `${svc.name} didn't accept your API key. Paste it again in ${where}, or make a new one at ${svc.keyUrl}`;
  if (status === 402 || /insufficient.{0,3}(quota|balance|credit|funds)|exceeded your current quota|billing/i.test(said + body)) return `${svc.name} says there's no credit left on your account. Add some on its website. (${said})`;
  if (status === 429) return `${svc.name}'s speed limit was reached. Wait a minute and try again, or pick another model. (${said})`;
  return `${svc.name} answered ${status}: ${said}`;
}

// fetch, with "no internet" said plainly. Stop still counts as Stop.
async function request(id, url, options) {
  try { return await fetch(url, options); } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw cloudError(err.name === 'TimeoutError' ? `${SERVICES[id].name} took too long to answer.` : `Can't reach ${SERVICES[id].name}. Is the internet on?`);
  }
}
const headers = (key) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${key}` });

// ---------- 📋 Models ----------
const KEEP = 10 * 60 * 1000;
const lists = new Map(); // id -> { at, models }, so the list isn't asked for again on every message
const forget = (id) => lists.delete(id);

async function fetchModels(id, key) {
  const had = lists.get(id);
  if (had && Date.now() - had.at < KEEP) return had.models;
  const svc = SERVICES[id];
  const res = await request(id, `${trimUrl(svc.url)}/models`, { headers: headers(key), signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw cloudError(explain(id, res.status, await res.text(), key));
  const { data } = await res.json();
  const seen = new Set();
  const models = svc.models((data || []).filter((m) => m?.id)).filter((m) => !seen.has(m.name) && seen.add(m.name));
  if (id !== 'openrouter') models.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true })); // newest version first
  lists.set(id, { at: Date.now(), models });
  return models;
}

// The models to show for one service. The ones you already use always stay in the list,
// also when the internet is off for a moment (or your pick would quietly change).
async function list(id, s, key) {
  const svc = SERVICES[id];
  let all = [];
  try { all = await fetchModels(id, key); } catch { all = lists.get(id)?.models || []; }
  const words = String(s.cloud?.[id]?.filter || '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean);
  const shown = all.filter((m) => !words.length || words.some((w) => m.name.toLowerCase().includes(w))).slice(0, svc.max && !words.length ? svc.max : undefined);
  for (const spec of [s.model, s.routing?.fallbackModel, s.routing?.quickModel, s.routing?.helperModel]) {
    const p = parse(spec);
    if (p?.id === id && !shown.some((m) => m.name === p.name)) shown.push(all.find((m) => m.name === p.name) || { name: p.name, capabilities: null });
  }
  return shown.map((m) => ({ id: specOf(id, m.name), name: m.name, provider: `cloud-${id}`, service: svc.name, capabilities: m.capabilities, cloud: true }));
}

async function capabilities(id, name, key) {
  if (!key) return null;
  try { return (await fetchModels(id, key)).find((m) => m.name === name)?.capabilities ?? null; } catch { return null; }
}

// The Check button: does the key work, and how many models does it open?
async function check(id, key) {
  const svc = SERVICES[id];
  if (!key) return { ok: false, text: 'No key saved yet.' };
  try {
    forget(id);
    if (svc.checkPath) {
      const res = await request(id, `${svc.url}${svc.checkPath}`, { headers: headers(key), signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw cloudError(explain(id, res.status, await res.text(), key));
    }
    const n = (await fetchModels(id, key)).length;
    return { ok: true, text: n ? `✅ The key works. ${n} chat models found.` : '⚠️ The key works, but it opens no chat models.' };
  } catch (err) { return { ok: false, text: `❌ ${err.message}` }; }
}

// ---------- 💬 'responses': OpenAI and Grok ----------
//   our messages ─► { instructions, input: [items] }
//   A turn the same model made earlier in this answer goes back unchanged (_raw), so it keeps its thinking.
function toResponses(messages, from, { withIds, imageUrl, argsObject }) {
  const instructions = [];
  const input = [];
  for (const m of withIds(messages)) {
    const text = String(m.content ?? '');
    if (m.role === 'system') instructions.push(text);
    else if (m.role === 'tool') input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: text });
    else if (m.role === 'user') {
      input.push({ role: 'user', content: m.images?.length
        ? [{ type: 'input_text', text }, ...m.images.map((b64) => ({ type: 'input_image', image_url: imageUrl(String(b64)) }))]
        : text });
    } else if (m._raw?.provider === from) input.push(...m._raw.items);
    else {
      if (text) input.push({ role: 'assistant', content: text });
      for (const c of m.tool_calls || []) input.push({ type: 'function_call', call_id: c.id, name: c.function.name, arguments: JSON.stringify(argsObject(c.function.arguments)) });
    }
  }
  return { instructions: instructions.join('\n\n'), input };
}

// Server-sent events, one JSON per "data:" line.
async function* events(stream) {
  const decoder = new TextDecoder();
  let buffer = '';
  const read = function* (text) { for (const line of text) if (line.startsWith('data:') && line.slice(5).trim() !== '[DONE]') yield JSON.parse(line.slice(5)); };
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    yield* read(lines);
  }
  yield* read([buffer]);
}

async function readResponses(stream, { id, from, argsOrText, onToken = () => {}, onToolWriting = () => {} }) {
  const say = (e) => cloudError(explain(id, e?.code || 'with an error', e?.message || 'something went wrong'));
  const items = [];
  const writing = {}; // output_index -> { name, args } while a tool call is being written
  let content = '';
  let cut = false;
  let done = false;
  for await (const e of events(stream)) {
    if (e.type === 'response.output_text.delta' || e.type === 'response.refusal.delta') { content += e.delta; onToken(e.delta); }
    else if (e.type === 'response.output_item.added' && e.item?.type === 'function_call') writing[e.output_index] = { name: e.item.name, args: '' };
    else if (e.type === 'response.function_call_arguments.delta' && writing[e.output_index]) {
      const w = writing[e.output_index];
      w.args += e.delta;
      onToolWriting(w.name, w.args);
    } else if (e.type === 'response.output_item.done') items.push(e.item);
    else if (e.type === 'response.completed') done = true;
    else if (e.type === 'response.incomplete') { cut = true; done = true; }
    else if (e.type === 'response.failed') throw say(e.response?.error);
    else if (e.type === 'error') throw say(e.error || e);
  }
  if (!done) throw cloudError(`${SERVICES[id].name} stopped in the middle of the answer. Try again.`);
  // Cut off while writing a tool call? Half a call must never run.
  const calls = cut ? [] : items.filter((i) => i.type === 'function_call');
  return { content, thinking: '', ...(cut ? { cut } : {}), raw: { provider: from, items },
    toolCalls: calls.map((c) => ({ id: c.call_id, function: { name: c.name, arguments: argsOrText(c.arguments) } })) };
}

// ---------- 💬 'chat': everyone else ----------
// Small differences between services that would otherwise be refused:
function fixChat(id, out, original) {
  out.forEach((m, i) => {
    const from = original[i];
    if (id === 'gemini' && m.tool_calls) {
      // Gemini wants its "thought signature" back on the first call of a turn. A call another
      // model made has none: Google's documented stand-in goes there.
      m.tool_calls = m.tool_calls.map((c, j) => {
        const own = from.tool_calls[j].extra_content;
        return own ? { ...c, extra_content: own } : j ? c : { ...c, extra_content: { google: { thought_signature: 'skip_thought_signature_validator' } } };
      });
    }
    if (id === 'openrouter' && m.tool_calls && from._raw?.provider === 'cloud-openrouter') m.reasoning_details = from._raw.details;
    // DeepSeek thinking with tools: every answer in the chat must bring its thoughts along. The ones
    // from this answer are real; older ones weren't kept, so they go as empty.
    if (id === 'deepseek' && m.role === 'assistant') m.reasoning_content = from.thinking || '';
    if (id === 'mistral') { // ids must be exactly 9 letters or numbers
      if (m.tool_calls) m.tool_calls = m.tool_calls.map((c) => ({ ...c, id: nine(c.id) }));
      if (m.tool_call_id) m.tool_call_id = nine(m.tool_call_id);
    }
  });
  return out;
}
const nine = (id) => (/^[A-Za-z0-9]{9}$/.test(id) ? id : require('crypto').createHash('sha256').update(String(id)).digest('hex').slice(0, 9));

// '' = DeepSeek's own default (High). Off: the thoughts stay out of the request too.
function deepseekThinking(body, effort) {
  const off = effort === 'off';
  body.thinking = { type: off ? 'disabled' : 'enabled' };
  if (!off && SERVICES.deepseek.efforts.includes(effort)) body.reasoning_effort = effort; else delete body.reasoning_effort;
  if (off) for (const m of body.messages) delete m.reasoning_content;
}

const MAX_TOOLS = 128; // most services refuse a longer list

// opts: what providers.chat gets. h: helpers from src/providers.js.
async function chat({ s, name, messages, tools, knownTools, onToken, onToolWriting, signal }, id, key, h) {
  const svc = SERVICES[id];
  if (!key) throw cloudError(`No ${svc.name} API key is saved. Add one in Settings → 🦙 Models → ☁️ Cloud services.`);
  if (!s.cloud?.[id]?.on) throw cloudError(`${svc.name} is switched off. Turn it on in Settings → 🦙 Models → ☁️ Cloud services.`);
  const offered = (tools || []).slice(0, MAX_TOOLS);
  const from = `cloud-${id}:${name}`;
  const responses = svc.api === 'responses';
  let body;
  if (responses) {
    // store: false = the service doesn't keep the chat for later requests.
    body = { model: name, ...toResponses(messages, from, h), stream: true, store: false };
    const effort = s.cloud[id].effort;
    if (svc.efforts?.includes(effort)) body.reasoning = { effort };
    if (svc.include) body.include = svc.include;
    if (offered.length) body.tools = offered.map((t) => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: false }));
  } else {
    body = { model: name, messages: fixChat(id, h.toOpenAI(messages), h.withIds(messages)), stream: true };
    if (id === 'deepseek') deepseekThinking(body, s.cloud[id].effort);
    if (offered.length) body.tools = offered;
  }
  const post = () => request(id, `${trimUrl(svc.url)}/${responses ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: headers(key), body: JSON.stringify(body), signal });
  let res = await post();
  if (!res.ok) {
    let said = await res.text();
    // This model doesn't take our thinking level: once more without it.
    if (res.status === 400 && (body.reasoning || body.include) && /reasoning|effort|encrypted/i.test(said)) {
      delete body.reasoning;
      delete body.include;
      res = await post();
      if (!res.ok) said = await res.text();
    }
    // DeepSeek missed an earlier thought: answer without thinking instead of not at all.
    if (res.status === 400 && body.thinking?.type === 'enabled' && /reasoning|thinking/i.test(said)) {
      deepseekThinking(body, 'off');
      res = await post();
      if (!res.ok) said = await res.text();
    }
    if (!res.ok) throw cloudError(explain(id, res.status, said, key));
  }
  try {
    if (responses) return await readResponses(res.body, { id, from, argsOrText: h.argsOrText, onToken, onToolWriting });
    const reply = await h.readOpenAIStream(res.body, h.toolTextFilter(onToken), onToolWriting);
    return h.withRescue({ ...reply, ...(reply.details ? { raw: { provider: `cloud-${id}`, details: reply.details } } : {}) }, offered, knownTools);
  } catch (err) {
    if (err.name === 'AbortError' || err.cloud) throw err;
    throw cloudError(`${svc.name} stopped in the middle of the answer: ${String(err.message).split(key).join('(your key)')}`);
  }
}

module.exports = { SERVICES, IDS, parse, keyFile, list, capabilities, check, forget, chat, _test: { toResponses, readResponses, fixChat, explain, lists } };
