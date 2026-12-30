// test/e2e/mock-llama.js
// ------------------------------------------------------------
// A stand-in for llama-server: same addresses and answers, but no model and no graphics card.
// What it says depends on a word in your newest message (see `decide`), so a test can ask for
// exactly the situation it wants. Like the real one, it refuses a chat bigger than its context.
// ------------------------------------------------------------
const http = require('http');

const N_CTX = 16384;
const BUILD = 'stand-in';
const MODEL = 'mock-qwen4'; // named like a model with thinking levels, for /think auto

function decide(body) {
  const users = body.messages.filter((m) => m.role === 'user');
  const asked = JSON.stringify(users.at(-1).content);
  const last = body.messages.at(-1);
  if (body.model !== MODEL) return { status: 404, error: { code: 404, message: `model '${body.model}' not found`, type: 'not_found_error' } };
  const size = tokens(body);
  if (size > N_CTX) {
    return { status: 400, error: { code: 400, message: `request (${size} tokens) exceeds the available context size (${N_CTX} tokens), try increasing it`,
      type: 'exceed_context_size_error', n_prompt_tokens: size, n_ctx: N_CTX } };
  }
  // 🤖 HELPERS: the chat sends one out. The helper reads a skill, opens the note it names, and reports.
  if (/HELPERS/.test(asked) && last.role === 'user') return { tool: 'agent_run', args: '{"tasks":["HELPJOB for Rome"]}' };
  if (/HELPJOB/.test(asked)) {
    const did = body.messages.filter((m) => m.role === 'tool').length;
    if (did === 0) return { tool: 'skill_use', args: '{"name":"trip"}' };
    if (did === 1) return { tool: 'obsidian_read', args: '{"path":"Rome.md"}' };
    return { text: `REPORT ${last.content}` };
  }
  if (/LOOP/.test(asked)) return body.tools ? { tool: 'math_calculate', args: '{"expression":"1+1"}' } : { text: 'Loop ended in words.' };
  if (last.role === 'tool') return { text: `RESULT ${last.content}` };
  if (/MATH/.test(asked)) return { tool: 'math_calculate', args: '{"expression":"17*23"}' };
  if (/MISSING/.test(asked)) return { tool: 'app_open', args: '{}' };
  if (/BROKEN/.test(asked)) return { tool: 'app_open', args: '{"name":"note' };
  if (/CUT/.test(asked)) return { text: 'Once upon a', finish: 'length' };
  return { text: `Hello number ${users.length}.` };
}
// Rough on purpose: the app has to learn the real size from us.
const tokens = (body) => Math.round(JSON.stringify([body.messages, body.tools]).length / 3);

// start(port) → { requests, stop() }.   requests = every chat request, newest last
async function start(port) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; });
    req.on('end', async () => {
      const json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url.startsWith('/health')) return json({ status: 'ok' });
      if (req.url.startsWith('/props')) return json({ build_info: BUILD });
      if (req.url.includes('/models')) return json({ data: [{ id: MODEL, status: { value: 'loaded' } }] });
      if (!req.url.includes('/chat/completions')) return json({}, 404);
      const body = JSON.parse(text);
      requests.push(body);
      const a = decide(body);
      await new Promise((r) => setTimeout(r, 150)); // no real model answers in 0 seconds
      if (a.error) return json({ error: a.error }, a.status);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const say = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      say({ choices: [{ delta: a.tool
        ? { tool_calls: [{ index: 0, id: `c${requests.length}`, function: { name: a.tool, arguments: a.args } }] }
        : { content: a.text } }] });
      say({ choices: [{ delta: {}, finish_reason: a.finish || (a.tool ? 'tool_calls' : 'stop') }], timings: { prompt_n: tokens(body), cache_n: 0 } });
      return res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { requests, stop: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}

module.exports = { start, MODEL };
