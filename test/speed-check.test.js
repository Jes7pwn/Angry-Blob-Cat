// test/speed-check.test.js
// ⚡ npm run check:speed changes one thing at a time, never your settings, and shares no paths.
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { plan, presetFor, report, median, hidePaths } = require('../scripts/speed-check');
const settings = require('../src/settings');

const QWEN = 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS';
const app = (llamacpp = {}, model = QWEN) => ({ ...settings.DEFAULTS, model, llamacpp: { ...settings.DEFAULTS.llamacpp, ...llamacpp } });

test('the shipped defaults did not change', () => {
  assert.strictEqual(settings.DEFAULTS.speed.keepAlive, '30m');
  assert.strictEqual(settings.DEFAULTS.llamacpp.draft.mode, 'off');
  assert.doesNotMatch(require('../src/local/llama-server').presetText(settings.DEFAULTS), /parallel|spec-/);
});

test('each step changes exactly one thing', () => {
  const s = app();
  const before = JSON.stringify(s);
  const { steps, loads } = plan(s);
  assert.deepStrictEqual(steps.map((x) => x.name), ['Normal', 'Sleeps when unused', '1 slot', '2 slots', '4 slots', 'Guess from the chat', 'Built into the model']);
  assert.strictEqual(loads, 8); // waking up loads it once more
  const normal = presetFor(s, steps[0]).split('\n');
  assert.doesNotMatch(normal.join('\n'), /sleep-idle|parallel|spec-/);
  const added = steps.slice(1).map((x) => presetFor(s, x).split('\n').filter((l) => l && !normal.includes(l)));
  assert.deepStrictEqual(added, [['sleep-idle-seconds = 5'], ['parallel = 1'], ['parallel = 2'], ['parallel = 4'], ['spec-type = ngram-mod'],
    [`[${QWEN}]`, 'spec-type = draft-mtp', 'spec-draft-n-max = 1']]);
  assert.strictEqual(JSON.stringify(s), before);
});

test('normal means speed-up off, even when yours is on; your helper model gets its own step', () => {
  const s = app({ draft: { mode: 'model', model: 'demo/helper-GGUF:Q8_0' } }, 'demo-model');
  const { steps, skipped } = plan(s, ['speed-up']);
  assert.doesNotMatch(presetFor(s, steps[0]), /spec-/);
  assert.deepStrictEqual(steps.map((x) => x.name), ['Normal', 'Guess from the chat', 'Your helper model']);
  assert.match(skipped.join(), /not known to have one/);
});

test('flags you typed yourself are not fought: that part is skipped', () => {
  const { steps, skipped } = plan(app({ extraArgs: '-np 2 --spec-type ngram-mod' }));
  assert.deepStrictEqual(steps.map((x) => x.part), ['normal', 'idle']);
  assert.strictEqual(skipped.length, 2);
});

test('small helpers', () => {
  assert.strictEqual(median([3, 1, 2]), 2);
  assert.strictEqual(median([4, NaN, 2]), 3);
  assert.ok(Number.isNaN(median([])));
  for (const p of ['C:\\Users\\User-A\\my models\\x.gguf', '/home/user-a/x.gguf', '\\\\server\\share\\x']) {
    assert.strictEqual(hidePaths(`failed to open '${p}'`), 'failed to open \'<path>\'');
  }
});

test('a failed step is shown as failed, not as a number', () => {
  const text = report({ results: [{ step: { part: 'normal', name: 'Normal' }, story: 100, memory: {} },
    { step: { part: 'speed-up', name: 'Guess', draft: {} }, error: 'out of memory', memory: {} }] });
  assert.match(text, /\| Guess \| failed: out of memory/);
});

test('without --yes nothing starts; with it, every step runs and the result has no paths', { skip: process.platform === 'win32' && 'the pretend program needs Linux' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-speed-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'settings.json');
  const log = path.join(dir, 'asked.log');
  // Port 9 answers nothing, so an app that is really running doesn't matter here.
  const mine = JSON.stringify({ model: 'llamacpp:demo-model', llamacpp: { url: 'http://127.0.0.1:9', extraArgs: `--log-file ${dir}/x.log` } });
  fs.writeFileSync(file, mine);
  const run = (...more) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'speed-check.js'), '--settings', file,
    '--exe', path.join(__dirname, 'fake-llama-server.js'), '--runs', '1', ...more], { encoding: 'utf8', timeout: 60000, env: { ...process.env, FAKE_LOG: log } });

  assert.match(run().stdout, /loads the model 7 times[\s\S]*Nothing was started/);
  assert.ok(!fs.existsSync(log));

  const out = run('--yes', '--only', 'idle,speed-up');
  assert.strictEqual(out.status, 0, out.stdout + out.stderr);
  const result = out.stdout.slice(out.stdout.indexOf('## Speed check'));
  assert.match(result, /Speed, story \| 100\.0 tokens\/s/);
  assert.match(result, /Guess from the chat \| 150\.0 tokens\/s \(\+50%\), 50% of guesses right/);
  assert.match(result, /Sleeps when unused \| 0\.\d s/);
  assert.doesNotMatch(result, /log-file|abc-speed-test|[\\/]tmp/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), mine, 'your settings file is untouched');
  const asked = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(asked.every((b) => b.max_tokens === 128 && b.temperature === 0 && b.ignore_eos));
});
