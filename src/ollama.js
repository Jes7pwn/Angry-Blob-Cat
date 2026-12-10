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
// think: gpt-oss "reasoning effort": 'low' answers fastest, 'high' thinks longest.
// options: Ollama model options, e.g. { num_gpu: 0 } = run the model in RAM on the CPU (no graphics card).
async function chat({ baseUrl, model, messages, tools, onToken, signal, keepAlive, think, options }) {
  const body = { model, messages, stream: true };
  if (options && Object.keys(options).length) body.options = options;
  if (keepAlive) body.keep_alive = keepAlive;
  if (think && think !== 'default' && /gpt-oss/i.test(model || '')) body.think = think;
  if (tools && tools.length) body.tools = tools;

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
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

module.exports = { listModels, chat, warmUp };
