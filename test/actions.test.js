// test/actions.test.js
// ⚡ Actions: your own "when this happens, do that" .md files (src/actions.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const actions = require('../src/actions');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-actions-'));
const dir = path.join(root, 'Actions');
actions.configure({ dir: () => dir });
const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);

test('the folder is made with three examples, all switched off', () => {
  assert.deepStrictEqual(actions.list(), []);
  actions.ensureFolder();
  const list = actions.list();
  assert.deepStrictEqual(list.map((a) => a.id), ['good-night', 'pet-purr', 'task-done']);
  for (const a of list) {
    assert.deepStrictEqual(a.errors, [], a.id);
    assert.strictEqual(a.enabled, false, a.id);
  }
  // Opening it again never overwrites your edits.
  write('pet-purr.md', 'mine');
  actions.ensureFolder();
  assert.strictEqual(fs.readFileSync(path.join(dir, 'pet-purr.md'), 'utf8'), 'mine');
});

test('a file is read into triggers and steps (lists, inline lists, quotes, CRLF)', () => {
  const a = actions.parseFile([
    '---', 'name: "Good night"', 'when: word "Good  Night"', 'also: [mood sleep, slash /night]', 'do:',
    '  - react Sleep', '  - clip purr', '  - say "Night. Don\'t stay up."', '  - ask "plan my morning"', 'cooldown: 10', '---', 'notes'
  ].join('\r\n'), 'good-night.md');
  assert.deepStrictEqual(a.errors, []);
  assert.strictEqual(a.name, 'Good night');
  assert.strictEqual(a.enabled, true, 'on unless it says enabled: false');
  assert.strictEqual(a.cooldown, 10);
  assert.deepStrictEqual(a.triggers.map((t) => [t.kind, t.value]), [['word', 'good  night'], ['mood', 'sleep'], ['slash', 'night']]);
  assert.deepStrictEqual(a.steps.map((s) => [s.type, s.arg, !!s.later]),
    [['react', 'sleep', false], ['clip', 'purr', false], ['say', "Night. Don't stay up.", false], ['ask', 'plan my morning', false]]);
});

test('mistakes are reported, not run', () => {
  const a = actions.parseFile('---\nwhen: weather rain\nalso: event lunch\ndo:\n  - dance now\n  - clip ../x\n---\n', 'bad.md');
  assert.strictEqual(a.triggers.length, 0);
  assert.strictEqual(a.steps.length, 0);
  assert.strictEqual(a.errors.length, 6);
  assert.match(actions.parseFile('no front matter', 'x.md').errors[0], /No ---/);
});

test('fire() runs matching, switched-on actions once per cool-down', () => {
  actions._reset();
  write('hi.md', '---\nname: Hi\nwhen: word "good morning"\nalso: slash /hi\ndo:\n  - say "Morning."\n  - open notepad\ncooldown: 5\n---\n');
  write('purr.md', '---\nwhen: mood purr\ndo:\n  - clip purr\nenabled: false\n---\n');
  const t0 = 1_000_000;
  const hit = actions.fire('word', 'Well, GOOD morning to you!', t0);
  assert.deepStrictEqual(hit, [{ id: 'hi', name: 'Hi', steps: [{ type: 'say', arg: 'Morning.' }] }], 'later steps are left out');
  assert.deepStrictEqual(actions.fire('slash', '/hi', t0 + 1000), [], 'cool-down');
  assert.strictEqual(actions.fire('slash', 'hi', t0 + 6000).length, 1);
  assert.deepStrictEqual(actions.fire('word', 'goodmorning', t0 + 20000), [], 'whole words only');
  assert.deepStrictEqual(actions.fire('mood', 'purr', t0), [], 'switched off');
  assert.deepStrictEqual(actions.fire('time', '08:00', t0), [], 'not a trigger yet');
});

test('slash actions show in the / menu, and Settings can switch a file on and off', () => {
  assert.ok(actions.slashCommands().some((c) => c.name === 'hi' && c.mode === 'action'));
  assert.ok(!actions.slashCommands().some((c) => c.name === 'night'), 'the example is off');
  const on = actions.setEnabled('good-night', true);
  assert.strictEqual(on.enabled, true);
  assert.match(fs.readFileSync(path.join(dir, 'good-night.md'), 'utf8'), /^enabled: true$/m);
  assert.ok(actions.slashCommands().some((c) => c.name === 'night'));
  // A file with no enabled: line gets one; the rest of the file is untouched.
  write('crlf.md', '---\r\nwhen: event done\r\ndo:\r\n  - react happy\r\n---\r\nkeep me\r\n');
  assert.strictEqual(actions.setEnabled('crlf', false).enabled, false);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'crlf.md'), 'utf8'), '---\r\nwhen: event done\r\ndo:\r\n  - react happy\r\nenabled: false\r\n---\r\nkeep me\r\n');
  assert.throws(() => actions.setEnabled('../secret', true), /Bad action name/);
});

test('Stage 2: tool steps with JSON, prompt / ask / remember, and the tool trigger', () => {
  actions._reset();
  assert.deepStrictEqual(actions.parseStep('tool web_search {"query": "cat facts"}'), { type: 'tool', arg: 'web_search', args: { query: 'cat facts' } });
  assert.deepStrictEqual(actions.parseStep('tool system_info'), { type: 'tool', arg: 'system_info', args: {} });
  assert.match(actions.parseStep('tool web_search {query: x}').error, /not valid JSON/);
  assert.match(actions.parseStep('tool ../../x').error, /should be/);
  for (const t of ['prompt', 'ask', 'remember']) assert.deepStrictEqual(actions.parseStep(`${t} "x y"`), { type: t, arg: 'x y' });

  write('after-mail.md', '---\nname: After mail\nwhen: tool gmail_send\ndo:\n  - react happy\n  - prompt "Mention the email went out."\n  - remember "I sent an email today"\n---\n');
  assert.deepStrictEqual(actions.fire('tool', 'gmail_send', 5_000_000).map((a) => a.steps.map((x) => x.type)), [['react', 'prompt', 'remember']]);
  assert.deepStrictEqual(actions.fire('tool', 'gmail_draft', 6_000_000), []);
  assert.match(actions.parseStep('tool x').type, /tool/);
  assert.ok(actions.parseTrigger('tool Bad-Name!').error);
});

test('an "ask" step after a "tool" trigger is refused (it would loop)', () => {
  const a = actions.parseFile('---\nwhen: tool web_search\ndo:\n  - ask "search again"\n  - say "ok"\n---\n', 'loop.md');
  assert.match(a.errors[0], /would loop/);
  assert.deepStrictEqual(a.steps.map((x) => x.type), ['say']);
});

test('Stage 3: time and every triggers parse', () => {
  assert.deepStrictEqual(actions.parseTrigger('time 7:30pm weekdays'), { kind: 'time', value: '19:30 weekdays', minutes: 1170, days: [1, 2, 3, 4, 5] });
  assert.deepStrictEqual(actions.parseTrigger('time 12am'), { kind: 'time', value: '00:00', minutes: 0, days: null });
  assert.deepStrictEqual(actions.parseTrigger('time 08:00 sat, sun').days, [0, 6]);
  for (const bad of ['time 25:00', 'time 8', 'time 13pm', 'time 08:00 funday', 'every 0m', 'every soon', 'every 200h']) assert.ok(actions.parseTrigger(bad).error, bad);
  assert.deepStrictEqual(actions.parseTrigger('every 90 minutes'), { kind: 'every', value: '1h30m', ms: 5400000 });
});

test('Stage 3: due() runs time actions once a day (catching up within an hour) and every actions on repeat', () => {
  actions._reset();
  for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
  const stateFile = path.join(root, 'clock.json');
  actions.configure({ stateFile });
  write('morning.md', '---\nname: Morning\nwhen: time 08:00 weekdays\ndo:\n  - say "Morning."\n---\n');
  write('water.md', '---\nname: Water\nwhen: every 30m\ndo:\n  - notify "Drink water"\n---\n');
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime(); // Dec 2026: the 21st is a Monday
  const names = (list) => list.map((a) => a.name);

  assert.deepStrictEqual(names(actions.due(at(21, 7, 59))), [], 'too early; every starts counting');
  assert.deepStrictEqual(names(actions.due(at(21, 8, 0))), ['Morning']);
  assert.deepStrictEqual(names(actions.due(at(21, 8, 10))), [], 'once a day');
  assert.deepStrictEqual(names(actions.due(at(21, 8, 30))), ['Water'], '30 minutes after the first look');
  assert.deepStrictEqual(names(actions.due(at(21, 8, 45))), []);

  fs.unlinkSync(path.join(dir, 'water.md'));
  // Restart: the file remembers today's run.
  actions._reset();
  actions.configure({ stateFile });
  assert.deepStrictEqual(names(actions.due(at(21, 9, 0))), []);
  // Next day, PC woke at 8:40: still caught up. The day after, 9:30: too late, skipped.
  assert.deepStrictEqual(names(actions.due(at(22, 8, 40))), ['Morning']);
  assert.deepStrictEqual(names(actions.due(at(23, 9, 30))), []);
  assert.deepStrictEqual(names(actions.due(at(23, 9, 31))), [], 'skipped, not run late');
  // Saturday: weekdays only.
  assert.deepStrictEqual(names(actions.due(at(26, 8, 0))), []);
  assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8'))['morning|time|08:00 weekdays']);
  // Clock triggers never fire from events.
  assert.deepStrictEqual(actions.fire('time', '08:00'), []);
});

test('Stage 4: Neko can list, save and delete actions; mistakes are refused before the Yes/No', async () => {
  require('./stub-electron');
  const tools = require('../src/tools');
  actions._reset();
  const on = { actions: true };
  const yes = async () => true;
  const no = async () => false;
  assert.match(await tools.runTool('action_list', {}, yes, on), /Action file format/);

  const text = '---\nname: Water\nwhen: every 1h\ndo:\n  - notify "Drink some water"\n---\n';
  let asked = '';
  const r = await tools.runTool('action_save', { id: 'Drink Water', text }, async (q) => { asked = q; return true; }, on);
  assert.match(r, /Saved drink-water\.md/);
  assert.match(asked, /Save the action "Water" \(drink-water\.md\)/);
  assert.match(asked, /notify "Drink some water"/, 'the Yes/No shows the whole file');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'drink-water.md'), 'utf8'), text);
  assert.match(await tools.runTool('action_list', {}, yes, on), /drink-water: "Water" ON; when every 1h; do notify Drink some water/);

  // Replacing says so; No saves nothing.
  await tools.runTool('action_save', { id: 'drink-water', text: text.replace('1h', '2h') }, async (q) => { asked = q; return false; }, on);
  assert.match(asked, /^⚡ Replace/);
  assert.match(fs.readFileSync(path.join(dir, 'drink-water.md'), 'utf8'), /every 1h/);

  // Mistakes come back as an error the model can fix, without asking you.
  let bothered = false;
  const bad = await tools.runTool('action_save', { id: 'oops', text: '---\nwhen: weather rain\ndo:\n  - dance\n---' }, async () => { bothered = true; return true; }, on);
  assert.match(bad, /^Error: The action has mistakes/);
  assert.strictEqual(bothered, false);
  assert.match(await tools.runTool('action_save', { id: '../evil', text }, yes, on), /^Error: .*not a good file name/);

  assert.match(await tools.runTool('action_delete', { id: 'drink-water' }, no, on), /said no/);
  assert.ok(fs.existsSync(path.join(dir, 'drink-water.md')));
  assert.match(await tools.runTool('action_delete', { id: 'drink-water' }, yes, on), /Deleted drink-water\.md/);
  assert.match(await tools.runTool('action_delete', { id: 'nope' }, yes, on), /^Error: There is no action/);
  // Off in Settings -> Services: no actions tools.
  assert.match(await tools.runTool('action_list', {}, yes, {}), /turned off/);
});

test('Stage 4: actions tools are only offered in this PC\'s chats', () => {
  const settings = require('../src/settings');
  const prompt = require('../src/prompt');
  const s = JSON.parse(JSON.stringify(settings.DEFAULTS));
  assert.strictEqual(prompt.enabledServices(s, { from: 'app' }).actions, true);
  assert.strictEqual(prompt.enabledServices(s, { from: 'discord' }).actions, false);
  assert.strictEqual(prompt.enabledServices(s, { from: 'browser' }).actions, false);
  s.services.actions = false;
  assert.strictEqual(prompt.enabledServices(s, { from: 'app' }).actions, false);
});
