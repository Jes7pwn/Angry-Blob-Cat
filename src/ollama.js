// ollama.js
// ------------------------------------------------------------
// Talks to Ollama, the program on your PC that runs the AI model.
// Ollama runs a tiny web server at http://127.0.0.1:11434.
// We send it messages, and it sends the answer back a few words
// at a time ("streaming"), so you see the reply appear as it types.
//
//   App  --(your messages + tool list)-->  Ollama
//   App  <--(words, words... OR a tool call)--  Ollama
// Docs: https://docs.ollama.com/capabilities/tool-calling
// ------------------------------------------------------------

// Ask Ollama which models you have downloaded (like "gpt-oss:20b").
async function listModels(baseUrl) {
  // Give up after 5 seconds, so a slow start never leaves the app hanging.
  const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const data = await res.json();
  return data.models.map((m) => m.name);
}

// Send the conversation and stream back the reply.
//   messages: [{ role: 'system' | 'user' | 'assistant' | 'tool', content: '...' }]
//   tools:    optional list of tools the model may call
//   onToken:  called with each new piece of text as it arrives
//   signal:   lets us cancel the request (the Stop button)
// Returns { content, thinking, toolCalls }.
// keepAlive: how long Ollama keeps the model loaded after answering ('30m' = no reload wait).
// think: the Thinking setting: 'off' | 'low' | 'medium' | 'high' | 'default'. See thinkValue() below.
// options: Ollama model options, e.g. { num_gpu: 0 } = run the model in RAM on the CPU (no graphics card).
// ---------- 💭 Thinking on/off ----------
// Different models understand "think" differently:
//
//   Setting   gpt-oss            Qwen / DeepSeek / other thinkers      non-thinking models
//   ───────   ────────────────   ──────────────────────────────────   ───────────────────
//   off       "low" (can't be    false  → answers right away          (nothing sent)
//             fully switched off)
//   low/med/  "low"/"medium"/    "low"/"medium"/"high", and if the     (nothing sent)
//   high      "high"             model only knows on/off → true
//   default   (nothing sent: the model decides)
//
// We learn as we go: if Ollama says a model "does not support thinking", or doesn't
// accept a level, we remember that and ask again the simpler way (no error for you).
const noThinking = new Set();   // models that can't think at all
const onOffOnly = new Set();    // models that only accept true / false
function thinkValue(model, think) {
  if (!think || think === 'default' || noThinking.has(model)) return undefined;
  const gptOss = /gpt-oss/i.test(model || '');
  if (think === 'off') return gptOss ? 'low' : false;
  if (gptOss) return think;
  return onOffOnly.has(model) ? true : think;
}

async function chat({ baseUrl, model, messages, tools, onToken, signal, keepAlive, think, options }) {
  const body = { model, messages, stream: true };
  if (options && Object.keys(options).length) body.options = options;
  if (keepAlive) body.keep_alive = keepAlive;
  const t = thinkValue(model, think);
  if (t !== undefined) body.think = t;
  if (tools && tools.length) body.tools = tools;

  const post = () => fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  let res = await post();
  // The model didn't like our "think" value: learn, simplify, and try once more.
  if (!res.ok && 'think' in body) {
    const text = await res.text();
    if (/does not support thinking/i.test(text)) { noThinking.add(model); delete body.think; }
    else if (/think/i.test(text) && typeof body.think === 'string') { onOffOnly.add(model); body.think = true; }
    else throw new Error(`Ollama answered ${res.status}: ${text}`);
    res = await post();
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Ollama answered ${res.status}: ${text}`);
  }

  // Ollama sends one JSON object per line, for example:
  //   {"message":{"content":"Hel"},"done":false}
  //   {"message":{"content":"lo!"},"done":false}
  //   {"message":{"tool_calls":[{"function":{"name":"...","arguments":{...}}}]}}
  //   {"done":true}
  // We read the stream in chunks, split it into lines, and parse each line.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let thinking = '';
  const toolCalls = [];

  const handleLine = (line) => {
    if (!line) return;
    const part = JSON.parse(line);
    if (part.error) throw new Error(part.error);
    const msg = part.message || {};
    if (msg.thinking) thinking += msg.thinking; // some models "think" first; we keep it hidden
    if (msg.content) {
      content += msg.content;
      onToken(msg.content);
    }
    if (msg.tool_calls) toolCalls.push(...msg.tool_calls); // collect tool calls across chunks
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      handleLine(buffer.slice(0, newline).trim());
      buffer = buffer.slice(newline + 1);
    }
  }
  handleLine(buffer.trim()); // last line, if it had no newline
  return { content, thinking, toolCalls };
}

// Load the model ahead of time (an empty request), so your first question doesn't wait for it.
async function warmUp(baseUrl, model, keepAlive = '30m', options) {
  if (!model) return;
  await fetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, keep_alive: keepAlive, ...(options && Object.keys(options).length ? { options } : {}) }),
    signal: AbortSignal.timeout(120000)
  }).catch(() => {});
}

// ---------- What can each model do? ----------
// Ollama's /api/show tells us a model's "capabilities", for example:
//   ["completion", "tools", "thinking"]   gpt-oss:20b
//   ["completion", "vision"]              a picture model
//   ["embedding"]                         embeddinggemma (memory search only)
// Older Ollama versions don't send this list; then we say "unknown" and let you try.
//
//   drop-down opens ─► list models ─► /api/show for each (cached) ─► mark them:
//        🔧 tools   👀 vision   💭 thinking   (no tools) / (memory only)
const capsCache = new Map(); // "name@modified_at" -> capabilities array (or null = unknown)

async function showModel(baseUrl, name) {
  const res = await fetch(`${baseUrl}/api/show`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: name }),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.capabilities) ? data.capabilities : null;
}

// Every downloaded model with what it can do: [{ name, capabilities: [...] | null }]
async function listModelInfo(baseUrl) {
  const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const { models = [] } = await res.json();
  return Promise.all(models.map(async (m) => {
    const key = `${m.name}@${m.modified_at || ''}`;
    if (!capsCache.has(key)) {
      try { capsCache.set(key, await showModel(baseUrl, m.name)); } catch { return { name: m.name, capabilities: null }; }
    }
    return { name: m.name, capabilities: capsCache.get(key) };
  }));
}

// Can this model use tools? true / false / null (don't know: older Ollama).
async function canUseTools(baseUrl, name) {
  try {
    const info = (await listModelInfo(baseUrl)).find((m) => m.name === name);
    if (!info || !info.capabilities) return null;
    return info.capabilities.includes('tools');
  } catch { return null; }
}

module.exports = { listModels, listModelInfo, showModel, canUseTools, chat, warmUp, thinkValue };
