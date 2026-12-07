// ollama.js
// ------------------------------------------------------------
// Talks to Ollama, the program on your PC that runs the AI model.
// Ollama runs a tiny web server at http://127.0.0.1:11434.
// We send it messages, and it sends the answer back a few words
// at a time ("streaming"), so you see the reply appear as it types.
//
//   App  --(your messages)-->  Ollama  --(words, words, words)-->  App
// ------------------------------------------------------------

// Ask Ollama which models you have downloaded (like "llama3.2").
async function listModels(baseUrl) {
  const res = await fetch(`${baseUrl}/api/tags`);
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const data = await res.json();
  return data.models.map((m) => m.name);
}

// Send the whole conversation and stream back the reply.
//   messages: [{ role: 'system' | 'user' | 'assistant', content: '...' }]
//   onToken:  called with each new piece of text as it arrives
//   signal:   lets us cancel the request (the Stop button)
async function chat({ baseUrl, model, messages, onToken, signal }) {
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true }),
    signal
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Ollama answered ${res.status}: ${text}`);
  }

  // Ollama sends one JSON object per line, for example:
  //   {"message":{"content":"Hel"},"done":false}
  //   {"message":{"content":"lo!"},"done":false}
  //   {"done":true}
  // We read the stream in chunks, split it into lines, and parse each line.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const part = JSON.parse(line);
      if (part.error) throw new Error(part.error);
      const piece = part.message?.content ?? '';
      if (piece) {
        full += piece;
        onToken(piece);
      }
    }
  }
  return full;
}

module.exports = { listModels, chat };
