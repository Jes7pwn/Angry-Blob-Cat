// scripts/tool-check.js
// ------------------------------------------------------------
// 🧰 Does YOUR model pick the right tool? Asks it the made-up messages in test/tool-cases.js
// and counts the right picks. Nothing is ever run: it only reads which tool the model ASKS for.
//
//   made-up message + Neko's real prompt and tools ─► llama-server ─► "I want volume_set {percent: 30}"
//                                                                           │
//                                                        right tool? right inputs? or no tool? ─► ✅ / ❌
//
//   1. Open Angry Blob Cat, so llama-server is running.
//   2. npm run check:tools
//
//   --all           send every tool (like with "Send only the tools a message needs" switched off)
//   --think high    thinking level (default low)      --runs 3    ask everything 3 times (answers vary)
//   --model NAME    default: the model that's loaded  --url URL   default http://127.0.0.1:9931
//
// It uses the default settings and an empty memory, never your own chats, notes or keys.
// ------------------------------------------------------------
const path = require('path');

// The first tool the model asked for, against what the case wants. → { ok, why }
function score(c, calls) {
  const tools = require('../src/tools');
  const toolargs = require('../src/toolargs');
  const first = calls[0];
  if (!c.tool) return first ? { ok: false, why: `needless tool: ${first.name}` } : { ok: true };
  const want = [].concat(c.tool);
  if (!first) return { ok: false, why: `no tool, wanted ${want.join(' or ')}` };
  // Asking for the right service first is the right move when its tools weren't sent.
  if (first.name === 'tools_enable') {
    const service = toolargs.check({}, first.args).args?.service;
    return want.some((n) => tools.serviceOf(n) === service) ? { ok: true } : { ok: false, why: `asked for the wrong service: ${service}` };
  }
  if (!want.includes(first.name)) return { ok: false, why: `picked ${first.name}, wanted ${want.join(' or ')}` };
  const checked = toolargs.check(tools.TOOLS[first.name].parameters, first.args);
  if (checked.error) return { ok: false, why: `${first.name}: ${checked.error}` };
  for (const [k, v] of Object.entries(c.args || {})) {
    const got = checked.args[k];
    if (!(v instanceof RegExp ? v.test(String(got ?? '')) : got === v)) return { ok: false, why: `${first.name}: ${k} was ${JSON.stringify(got)}` };
  }
  return { ok: true };
}

async function main(argv) {
  const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
  const url = opt('url', 'http://127.0.0.1:9931').replace(/\/+$/, '');
  const all = argv.includes('--all');
  const think = opt('think', 'low');
  const runs = Math.max(1, Number(opt('runs', 1)) || 1);

  const fs = require('fs');
  const os = require('os');
  const settings = require('../src/settings');
  const memory = require('../src/memory');
  const tools = require('../src/tools');
  const toolpick = require('../src/toolpick');
  const llamacpp = require('../src/llamacpp');
  const { buildSystemPrompt } = require('../src/prompt');
  const cases = require('../test/tool-cases');

  const s = JSON.parse(JSON.stringify(settings.DEFAULTS));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-tool-check-')); // an empty memory, removed at the end
  memory.configure({ settings: { load: () => s }, userData: temp });
  const enabled = Object.fromEntries(Object.keys(tools.TOOLS).map((n) => [tools.serviceOf(n), true]));

  try {
    let models;
    try { models = (await llamacpp.listModelInfo(url)).filter((m) => llamacpp.usable(m) && !m.capabilities.includes('embedding')); } catch {
      console.error(`Can't reach llama-server at ${url}. Open Angry Blob Cat first, or pass --url.`);
      return 2;
    }
    const model = opt('model', (models.find((m) => m.status === 'loaded') || models[0])?.name);
    if (!model) { console.error('llama-server has no chat model. Download one in Settings → Models.'); return 2; }
    console.log(`Model: ${model} · thinking: ${think} · ${all ? 'every tool sent' : 'only the tools a message needs'}\n`);

    let right = 0;
    let biggest = 0;
    const started = Date.now();
    for (let run = 0; run < runs; run++) {
      for (const c of cases) {
        const active = all ? { ...enabled } : toolpick.pick(enabled, [c.say]);
        const defs = tools.definitions(active);
        const missing = toolpick.leftOut(enabled, active);
        if (missing.length) defs.push(toolpick.enableToolDefinition(missing));
        const res = await fetch(`${url}/v1/chat/completions`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(300000),
          body: JSON.stringify({ model, tools: defs, messages: [{ role: 'system', content: buildSystemPrompt(s, active, enabled) }, { role: 'user', content: c.say }],
            ...llamacpp.samplingFields(model, think), ...llamacpp.thinkFields(think) })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) { console.log(`❌ ${c.say}\n     llama-server answered ${res.status}: ${body.error?.message || ''}`); continue; }
        biggest = Math.max(biggest, body.usage?.prompt_tokens || 0);
        const calls = (body.choices?.[0]?.message?.tool_calls || []).map((x) => ({ name: x.function.name, args: x.function.arguments }));
        const r = score(c, calls);
        if (r.ok) right++;
        console.log(`${r.ok ? '✅' : '❌'} ${c.say}${r.ok ? '' : `\n     ${r.why}`}`);
      }
    }
    const total = cases.length * runs;
    console.log(`\n${right} of ${total} right (${Math.round((100 * right) / total)}%) in ${Math.round((Date.now() - started) / 1000)} seconds. Longest prompt: ${biggest} tokens.`);
    return 0;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

module.exports = { score };
if (require.main === module) {
  require('../test/stub-electron'); // the app's modules, without opening the app
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { console.error(err.message); process.exit(1); });
}
