#!/usr/bin/env node
// test/fake-llama-server.js
// A pretend llama-server PROGRAM for test/speed-check.test.js: started with the same flags, reads the same
// llama-presets.ini, goes to sleep when unused, and answers with made-up timings. No model inside.
const http = require('http');
const fs = require('fs');

const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
const ini = fs.readFileSync(arg('--models-preset'), 'utf8');
const sleepAfter = Number((/sleep-idle-seconds = (\d+)/.exec(ini) || [])[1] || 0);
const slots = Number((/parallel = (\d+)/.exec(ini) || [])[1] || 4);
let used = 0; // when it last answered; 0 = never loaded
const status = () => (!used ? 'unloaded' : sleepAfter && Date.now() - used > sleepAfter * 1000 ? 'sleeping' : 'loaded');

http.createServer((req, res) => {
  const json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
  if (req.url === '/health') return json({ status: 'ok' });
  if (req.url === '/models') return json({ data: [{ id: 'demo-model', status: { value: status() } }] });
  if (req.url.startsWith('/props')) return json({ default_generation_settings: { n_ctx: 16384 / slots } });
  let text = '';
  req.on('data', (d) => { text += d; });
  req.on('end', () => {
    const body = JSON.parse(text);
    used = Date.now();
    if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(body)}\n`);
    const guess = /ngram-mod/.test(ini);
    for (const part of [
      { choices: [{ delta: { role: 'assistant', content: null } }] },
      { choices: [{ delta: { content: 'Once' } }] },
      { choices: [{ delta: {}, finish_reason: 'length' }], usage: { completion_tokens: body.max_tokens },
        timings: { predicted_ms: 1000, predicted_per_second: guess ? 150 : 100, ...(guess ? { draft_n: 10, draft_n_accepted: 5 } : {}) } }
    ]) res.write(`data: ${JSON.stringify(part)}\n\n`);
    res.end('data: [DONE]\n\n');
  });
}).listen(Number(arg('--port')), arg('--host'));
