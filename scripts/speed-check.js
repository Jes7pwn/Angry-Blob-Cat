// scripts/speed-check.js
// ------------------------------------------------------------
// ⚡ How fast is YOUR model, and which llama-server settings help? One thing changes at a time:
//
//   normal    speed-up off, slots automatic         ◄─ everything below is compared with this
//   idle      the model goes to sleep when unused   ─► how long does waking up take, how much memory comes back?
//   parallel  1, 2 or 4 slots                       ─► 4 questions at once: how long until all are answered?
//   speed-up  guess / built-in / your helper model  ─► words per second, for a story and for a code edit
//
//   1. CLOSE Angry Blob Cat (two copies of the model may not fit in the graphics card).
//   2. npm run check:speed              shows the plan, starts nothing
//   3. npm run check:speed -- --yes     runs it
//
//   --only idle,parallel,speed-up   just these (normal always runs)     --runs 5   repeats (default 3)
//   --model NAME   another model    --exe FILE   another llama-server   --settings FILE   other app settings
//
// It starts its own llama-server on a free port, with your model, context size and extra flags, and stops it
// at the end. Your settings are only read, never changed. The questions are made up. The result has no paths,
// flags or chat text, so it is safe to share.
// ------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { execFile } = require('child_process');

const PARTS = ['idle', 'parallel', 'speed-up'];
const AT_ONCE = 4;       // questions at the same time (Neko starts up to 4 helpers)
const WORDS = 128;       // tokens per answer: always the same, so the times can be compared
const SLEEP_AFTER = 5;   // seconds, only for the idle test
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (list) => { const a = list.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : NaN; };
const hidePaths = (t) => String(t || '').replace(/(?:[A-Za-z]:[\\/]|\\\\|~?\/)[^'"\n]*/g, '<path>');

// ---------- What will be measured ----------
// Each step is one start of llama-server: { part, name, slots, draft, sleepAfter }
function plan(s, only = PARTS) {
  const { draftPreset } = require('../src/local/llama-server');
  const flags = String(s.llamacpp?.extraArgs || '');
  const steps = [{ part: 'normal', name: 'Normal' }];
  const skipped = [];
  if (only.includes('idle')) steps.push({ part: 'idle', name: 'Sleeps when unused', sleepAfter: SLEEP_AFTER });
  if (only.includes('parallel')) {
    if (/(^|\s)(-np|--parallel)(?=[\s=]|$)/.test(flags)) skipped.push('parallel: your extra flags already set the slots');
    else for (const slots of [1, 2, 4]) steps.push({ part: 'parallel', name: `${slots} slot${slots > 1 ? 's' : ''}`, slots });
  }
  if (only.includes('speed-up')) {
    if (/(^|\s)(--spec-|--model-draft|-md(?=\s)|--draft)/.test(flags)) skipped.push('speed-up: your extra flags already set one');
    else {
      steps.push({ part: 'speed-up', name: 'Guess from the chat', draft: { mode: 'guess' } });
      const has = (draft) => draftPreset({ ...s, llamacpp: { ...s.llamacpp, draft } }).sections.length > 0;
      if (has({ mode: 'mtp' })) steps.push({ part: 'speed-up', name: 'Built into the model', draft: { mode: 'mtp' } });
      else skipped.push('built-in speed-up: this model is not known to have one');
      const helper = { mode: 'model', model: s.llamacpp?.draft?.model || '' };
      if (has(helper)) steps.push({ part: 'speed-up', name: 'Your helper model', draft: helper });
    }
  }
  return { steps, skipped, loads: steps.length + steps.filter((x) => x.sleepAfter).length };
}

// The app's own llama-presets.ini, with only this step's change.
function presetFor(s, step) {
  const { presetText } = require('../src/local/llama-server');
  const mine = { ...s, speed: { ...s.speed, keepAlive: step.sleepAfter ? `${step.sleepAfter}s` : '-1' }, llamacpp: { ...s.llamacpp, draft: step.draft || { mode: 'off' } } };
  const text = presetText(mine);
  return step.slots ? text.replace('[*]\n', `[*]\nparallel = ${step.slots}\n`) : text;
}

// ---------- One question ----------
// → { first: seconds until the first word, all: seconds until the last, tokens, perSecond, guessed: % of guesses that were right }
let noEffort = false; // this model's template refused "thinking off"
async function ask(url, model, system, text) {
  const { thinkFields } = require('../src/llamacpp');
  const body = { model, stream: true, temperature: 0, seed: 1, max_tokens: WORDS, ignore_eos: true, stream_options: { include_usage: true },
    messages: [{ role: 'system', content: system }, { role: 'user', content: text }], ...(noEffort ? {} : thinkFields('off')) };
  const started = performance.now();
  const res = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15 * 60000) });
  if (!res.ok) {
    const said = await res.text();
    if (!noEffort && /reason|think|template/i.test(said)) { noEffort = true; return ask(url, model, system, text); }
    throw new Error(`llama-server answered ${res.status}: ${said.slice(0, 300)}`);
  }
  let first = NaN;
  let timings = {};
  let usage = {};
  let rest = '';
  const decoder = new TextDecoder();
  for await (const piece of res.body) {
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data: {') && !line.startsWith('error:')) continue;
      const part = JSON.parse(line.slice(line.indexOf('{')));
      if (part.error || line.startsWith('error:')) throw new Error(part.error?.message || part.message || 'the answer stopped halfway');
      const d = part.choices?.[0]?.delta || {};
      if (Number.isNaN(first) && (d.content || d.reasoning_content)) first = (performance.now() - started) / 1000;
      if (part.timings) timings = part.timings;
      if (part.usage) usage = part.usage;
    }
  }
  const all = (performance.now() - started) / 1000;
  // Nothing readable came (only invisible characters)? Then the server's own writing time tells when it began.
  if (Number.isNaN(first) && timings.predicted_ms) first = Math.max(0, all - timings.predicted_ms / 1000);
  return { first, all, tokens: usage.completion_tokens ?? timings.predicted_n ?? 0, perSecond: timings.predicted_per_second ?? NaN,
    guessed: timings.draft_n ? (100 * (timings.draft_n_accepted || 0)) / timings.draft_n : NaN };
}

// ---------- Memory in use ----------
// The whole PC's use, before and during a step. (Windows can't say how much one program uses of an NVIDIA card.)
async function vramNow() {
  const smi = await new Promise((r) => {
    execFile('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (err, out) => r(err ? '' : out));
  });
  const nums = smi.split('\n').map(Number).filter((n) => n > 0);
  if (nums.length) return nums.reduce((a, b) => a + b, 0) / 1024;
  const cards = await require('../src/local/gpu').readCards().catch(() => []);
  const used = cards.map((c) => c.usedBytes).filter(Number.isFinite);
  return used.length ? used.reduce((a, b) => a + b, 0) / 2 ** 30 : NaN;
}
const ramNow = () => (os.totalmem() - os.freemem()) / 2 ** 30;
async function watchMemory() {
  const before = { vram: await vramNow(), ram: ramNow() };
  const top = { ...before };
  let on = true;
  const loop = (async () => {
    while (on) {
      top.ram = Math.max(top.ram, ramNow());
      top.vram = Math.max(top.vram, await vramNow());
      await sleep(500);
    }
  })();
  return {
    now: async () => ({ vram: (await vramNow()) - before.vram, ram: ramNow() - before.ram }),
    stop: async () => { on = false; await loop; return { vram: top.vram - before.vram, ram: top.ram - before.ram }; }
  };
}

// ---------- One step: start, measure, stop ----------
const STORY = 'Write a story about a lighthouse keeper and a lost whale.';
const CODE = `Repeat this code exactly, but rename "total" to "sum":\n${Array.from({ length: 12 }, (_, i) => `function add${i}(list) { let total = 0; for (const x of list) total += x; return total; }`).join('\n')}`;
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.on('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

let running = null; // the server of this step, so Ctrl+C can stop it too
async function runStep({ s, step, exe, model, system, runs, dir }) {
  const server = require('../src/local/llama-server');
  const procs = require('../src/local/procs');
  const llamacpp = require('../src/llamacpp');
  const url = `http://127.0.0.1:${await freePort()}`;
  const preset = path.join(dir, 'presets.ini');
  const logFile = path.join(dir, 'server.log');
  fs.writeFileSync(preset, presetFor(s, step));
  const memory = await watchMemory();
  let child;
  let failed = '';
  const out = { step };
  let turn = 0;
  // A new number in front = nothing of an earlier chat can be reused.
  const fresh = () => `Chat ${step.name} ${++turn}.\n${system}`;
  const status = async () => (await llamacpp.listModelInfo(url)).find((m) => m.name === model)?.status;
  try {
    child = running = procs.startServer(exe, server.args({ ...s, llamacpp: { ...s.llamacpp, url } }, preset), { cwd: path.dirname(exe), env: server.cacheEnv(s.llamacpp || {}), logFile });
    child.on('error', (err) => { failed = err.message; });
    for (let i = 0; !(await llamacpp.health(url).catch(() => false)); i++) {
      if (failed || child.exitCode !== null || i > 240) throw new Error(failed || 'llama-server did not start');
      await sleep(250);
    }
    if (await status() === undefined) throw new Error(`llama-server doesn't know the model "${model}"`);
    out.cold = (await ask(url, model, fresh(), STORY)).first; // the model is loaded by this first question
    if (step.sleepAfter) {
      out.awakeMemory = await memory.now();
      for (let i = 0; await status() !== 'sleeping'; i++) {
        if (i > (step.sleepAfter + 60) * 2) throw new Error('the model never went to sleep');
        await sleep(500);
      }
      await sleep(1000);
      out.asleepMemory = await memory.now();
      out.wake = (await ask(url, model, fresh(), STORY)).first;
    } else {
      const story = [];
      const code = [];
      const again = [];
      const together = [];
      for (let i = 0; i < runs; i++) {
        const chat = fresh();
        story.push(await ask(url, model, chat, STORY));
        again.push(await ask(url, model, chat, STORY));
        code.push(await ask(url, model, fresh(), CODE));
        if (step.part === 'normal' || step.part === 'parallel') {
          const from = performance.now();
          const all = await Promise.all(Array.from({ length: AT_ONCE }, (_, n) => ask(url, model, fresh(), `${STORY} Version ${n + 1}.`)));
          const seconds = (performance.now() - from) / 1000;
          together.push({ seconds, perSecond: all.reduce((a, r) => a + r.tokens, 0) / seconds, lastStarts: Math.max(...all.map((r) => r.first)) });
        }
      }
      const mid = (list, key) => median(list.map((r) => r[key]));
      Object.assign(out, { newChat: mid(story, 'first'), again: mid(again, 'first'), story: mid(story, 'perSecond'), code: mid(code, 'perSecond'),
        guessedStory: mid(story, 'guessed'), guessedCode: mid(code, 'guessed'), together: mid(together, 'seconds'), togetherSpeed: mid(together, 'perSecond'), lastStarts: mid(together, 'lastStarts') });
      const props = await fetch(`${url}/props?model=${encodeURIComponent(model)}`).then((r) => r.json()).catch(() => ({}));
      out.context = props.default_generation_settings?.n_ctx ?? NaN;
    }
  } catch (err) {
    const { serverReason, readTail } = require('../src/local/model-errors');
    let why = '';
    try { why = serverReason(readTail(logFile)); } catch { /* no log */ }
    out.error = hidePaths(why || err.message);
  } finally {
    await procs.stopServer(child);
    running = null;
    out.memory = await memory.stop();
  }
  await sleep(1500); // the graphics card needs a moment to give the memory back
  return out;
}

// ---------- The result ----------
const n = (v, unit, digits = 1) => (Number.isFinite(v) ? `${v.toFixed(digits)}${unit}` : '?');
const change = (v, base) => (Number.isFinite(v) && base > 0 ? ` (${v >= base ? '+' : ''}${Math.round((100 * (v - base)) / base)}%)` : '');
function report({ results, skipped = [], about = '' }) {
  const get = (part) => results.filter((r) => r.step.part === part);
  const base = get('normal')[0] || {};
  const lines = ['## Speed check', '', about, ''];
  const table = (head, rows) => { lines.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`), ''); };
  const rowsOf = (list, cells) => list.map((r) => [r.step.name, ...(r.error ? [`failed: ${r.error}`] : cells(r))]);

  lines.push('### Normal', '');
  if (base.error) lines.push(`Failed: ${base.error}`, '');
  else {
    table(['What', 'Result'], [
      ['First word, model not loaded yet', n(base.cold, ' s')], ['First word, new chat', n(base.newChat, ' s', 2)], ['First word, same chat again', n(base.again, ' s', 2)],
      ['Speed, story', n(base.story, ' tokens/s')], ['Speed, code edit', n(base.code, ' tokens/s')],
      ['Most graphics memory added', n(base.memory.vram, ' GB')], ['Most RAM added', n(base.memory.ram, ' GB')]]);
  }
  if (get('idle').length) {
    lines.push('### Idle: sleeping when unused', '');
    table(['', 'First word after waking', 'First word, always loaded', 'Graphics memory awake → asleep', 'RAM awake → asleep'], rowsOf(get('idle'), (r) => [
      n(r.wake, ' s'), n(base.newChat, ' s', 2), `${n(r.awakeMemory.vram, '')} → ${n(r.asleepMemory.vram, ' GB')}`, `${n(r.awakeMemory.ram, '')} → ${n(r.asleepMemory.ram, ' GB')}`]));
  }
  if (get('parallel').length) {
    lines.push(`### Parallel: ${AT_ONCE} questions at once`, '');
    table(['Slots', 'All answered after', 'Last one starts after', 'Speed together', 'Speed alone', 'Room per chat', 'Most graphics memory added'], rowsOf([{ ...base, step: { name: 'automatic (normal)' } }, ...get('parallel')], (r) => [
      n(r.together, ' s') + (r.step.slots ? change(r.together, base.together) : ''), n(r.lastStarts, ' s'), n(r.togetherSpeed, ' tokens/s'), n(r.story, ' tokens/s'), n(r.context, ' tokens', 0), n(r.memory.vram, ' GB')]));
  }
  if (get('speed-up').length) {
    lines.push('### Speed-up (guessing ahead)', '');
    const right = (v) => (Number.isFinite(v) ? `, ${Math.round(v)}% of guesses right` : '');
    table(['Kind', 'Story', 'Code edit', 'Most graphics memory added'], rowsOf([{ ...base, step: { name: 'off (normal)' } }, ...get('speed-up')], (r) => [
      n(r.story, ' tokens/s') + (r.step.draft ? change(r.story, base.story) : '') + right(r.guessedStory), n(r.code, ' tokens/s') + (r.step.draft ? change(r.code, base.code) : '') + right(r.guessedCode), n(r.memory.vram, ' GB')]));
  }
  for (const x of skipped) lines.push(`Skipped ${x}.`);
  lines.push('Memory is the whole PC\'s, so other programs can change it a little. Differences under about 5% can be chance.');
  return lines.join('\n');
}

// ---------- Your app settings (read only) ----------
function loadSettings(file) {
  const base = process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming') : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const { DEFAULTS } = require('../src/settings');
  let mine = {};
  try { mine = JSON.parse(fs.readFileSync(file || path.join(base, 'desktop-assistant', 'settings.json'), 'utf8')); } catch (err) {
    if (file) throw new Error(`Can't read the settings file: ${err.message}`);
  }
  return { ...DEFAULTS, model: mine.model || DEFAULTS.model, llamacpp: { ...DEFAULTS.llamacpp, ...mine.llamacpp }, speed: { ...DEFAULTS.speed, ...mine.speed }, routing: { ...DEFAULTS.routing, ...mine.routing } };
}

async function main(argv) {
  const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
  const only = String(opt('only', PARTS.join(','))).split(',').map((x) => x.trim()).filter(Boolean);
  const unknown = only.filter((x) => !PARTS.includes(x));
  if (unknown.length) { console.error(`--only takes ${PARTS.join(', ')}, not ${unknown.join(', ')}.`); return 2; }
  const runs = Math.min(20, Math.max(1, Math.round(Number(opt('runs', 3))) || 3));
  const server = require('../src/local/llama-server');
  const llamacpp = require('../src/llamacpp');
  const s = loadSettings(opt('settings'));
  const model = String(opt('model', s.model) || '').replace(/^llamacpp:/i, '');
  if (!model || /^(openai|claude|cloud-[a-z]+):/i.test(model)) { console.error('Pick a llama.cpp model in the app, or pass --model NAME.'); return 2; }
  s.model = model;
  const exe = server.findExe({ ...s.llamacpp, ...(opt('exe') ? { exePath: opt('exe') } : {}) });
  if (!exe) { console.error('llama-server was not found. Pass --exe FILE.'); return 2; }

  const { steps, skipped, loads } = plan(s, only);
  console.log(`Model: ${model}\nPlan: ${steps.map((x) => x.name).join(' → ')}\nThis loads the model ${loads} times and unloads it ${loads} times. If your PC has ever frozen while a model was unloading, save your work first.\n`);
  if (!argv.includes('--yes')) { console.log('Nothing was started. Close Angry Blob Cat, then run: npm run check:speed -- --yes'); return 0; }
  if (await llamacpp.health(s.llamacpp.url || 'http://127.0.0.1:9931').catch(() => false)) {
    console.error('Angry Blob Cat\'s llama-server is still running. Close the app first, so both don\'t have to fit in memory.');
    return 2;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-speed-check-'));
  process.once('SIGINT', async () => {
    console.log('\nStopping…');
    await require('../src/local/procs').stopServer(running);
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(130);
  });
  try {
    // Neko's real instructions with default settings and an empty memory: a normal-sized prompt.
    require('../src/memory').configure({ settings: { load: () => require('../src/settings').DEFAULTS }, userData: dir });
    const { buildSystemPrompt } = require('../src/prompt');
    const system = buildSystemPrompt(JSON.parse(JSON.stringify(require('../src/settings').DEFAULTS)), { web: true, memory: true, learn: true });
    const results = [];
    for (const [i, step] of steps.entries()) {
      console.log(`${i + 1} of ${steps.length}: ${step.name}…`);
      const r = await runStep({ s, step, exe, model, system, runs, dir });
      if (r.error) console.log(`   failed: ${r.error}`);
      results.push(r);
      if (i === 0 && r.error) break; // the rest would fail the same way
    }
    const about = `Model ${path.basename(model)} · context ${s.llamacpp.contextSize || 'automatic'} · ${s.speed.device === 'ram' ? 'in RAM' : 'on the graphics card'} · extra flags: ${s.llamacpp.extraArgs ? 'yes' : 'none'} · ${runs === 1 ? 'asked once' : `asked ${runs} times, middle value`}`;
    console.log(`\n${report({ results, skipped, about })}`);
    return results.some((r) => r.error) ? 1 : 0;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { plan, presetFor, report, median, hidePaths };
if (require.main === module) {
  require('../test/stub-electron'); // the app's modules, without opening the app
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { console.error(hidePaths(err.message)); process.exit(1); });
}
