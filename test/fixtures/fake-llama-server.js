#!/usr/bin/env node
// test/fixtures/fake-llama-server.js
// A pretend llama-server (router mode) for the tests. It answers the same
// endpoints the app uses and remembers every request in `seen`.
const http = require('http');

function makeServer() {
  const seen = [];
  const state = {
    models: [
      { id: 'Qwen3-8B-Q4_K_M', status: { value: 'loaded' }, architecture: { input_modalities: ['text'] } },
      { id: 'Qwen3-VL-8B-Instruct-Q4_K_M', status: { value: 'unloaded' }, architecture: { input_modalities: ['text', 'image'] } },
      { id: 'embeddinggemma-300M-Q8_0', status: { value: 'loaded' }, architecture: { input_modalities: ['text'] } }
    ],
    rejectReasoning: false
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = body ? JSON.parse(body) : null;
      seen.push({ method: req.method, url: req.url, body: json });
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url === '/health') return send(200, { status: 'ok' });
      if (req.url === '/models' && req.method === 'GET') return send(200, { data: state.models });
      // 📥 Download: the model shows up as "downloading" with progress, like the real router.
      if (req.url === '/models' && req.method === 'POST') {
        if (!/^[\w.-]+\/[\w.-]+(:[\w.-]+)?$/.test(json.model)) return send(400, { error: { code: 400, message: 'model validation failed, unable to download' } });
        state.models.push({ id: json.model, status: { value: 'downloading', progress: { 'https://x/a.gguf': { done: 50, total: 200 }, 'https://x/mmproj.gguf': { done: 0, total: 100 } } }, architecture: { input_modalities: ['text'] } });
        return send(200, { success: true });
      }
      if (req.url.startsWith('/models?model=') && req.method === 'DELETE') {
        const name = decodeURIComponent(req.url.split('=')[1]);
        if (!name.includes('/')) return send(400, { error: { message: 'only model stored in cache can be deleted' } });
        state.models = state.models.filter((m) => m.id !== name);
        return send(200, { success: true });
      }
      if (req.url.startsWith('/models/unload')) {
        const m = state.models.find((x) => x.id === json.model); if (m) m.status = { value: 'unloaded' };
        return send(200, { success: true });
      }
      if (req.url === '/models/load') return send(200, { success: true });
      if (req.url === '/v1/embeddings') {
        if (!state.models.some((m) => m.id === json.model)) return send(404, { error: { message: 'model not found' } });
        return send(200, { data: json.input.map((_, i) => ({ index: i, embedding: [i, 1, 0] })).reverse() });
      }
      if (req.url === '/v1/chat/completions') {
        if (state.rejectReasoning && 'reasoning_effort' in json) return send(400, { error: { message: 'reasoning_effort is not supported by this chat template' } });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const ev = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        ev({ choices: [{ delta: { reasoning_content: 'hmm' } }] });
        if (json.tools && !json.messages.some((m) => m.role === 'tool')) {
          const name = process.env.FAKE_LLAMA_TOOL || 'weather_get';
          const args = name === 'weather_get' ? ['{"place":', '"Oslo"}'] : ['{"expression":', '"2+2"}'];
          ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: args[0] } }] } }] });
          ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args[1] } }] } }] });
        } else {
          ev({ choices: [{ delta: { content: 'Hel' } }] });
          ev({ choices: [{ delta: { content: 'lo' } }] });
        }
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      send(404, { error: 'nope' });
    });
  });
  return { server, seen, state };
}

module.exports = { makeServer };

// Run as a program (the llama-server start test): listen on --port.
if (require.main === module) {
  const a = process.argv;
  const port = Number(a[a.indexOf('--port') + 1] || 8080);
  require('fs').writeFileSync(process.env.FAKE_LLAMA_ARGS || '/dev/null', JSON.stringify(a.slice(2)));
  const { server, seen } = makeServer();
  server.listen(port, '127.0.0.1');
  // FAKE_LLAMA_LOG: write every request there (the Electron check reads it).
  if (process.env.FAKE_LLAMA_LOG) setInterval(() => require('fs').writeFileSync(process.env.FAKE_LLAMA_LOG, JSON.stringify(seen)), 300);
}
