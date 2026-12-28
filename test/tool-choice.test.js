// test/tool-choice.test.js
// 🧰 The part of tool choice that doesn't need a model:
//
//   message ─► is the right tool offered? ─► are the inputs checked? ─► Yes/No asked? ─► inside your folders?
//
// Which tool a real model then picks: npm run check:tools (scripts/tool-check.js).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const tools = require('../src/tools');
const toolpick = require('../src/toolpick');
const memory = require('../src/memory');
const pc = require('../src/local/pc');
const { score } = require('../scripts/tool-check');
const cases = require('./tool-cases');

const allOn = Object.fromEntries(Object.keys(tools.TOOLS).map((n) => [tools.serviceOf(n), true]));
memory.configure({ userData: fs.mkdtempSync(path.join(os.tmpdir(), 'abc-choice-')), settings: { load: () => ({ memory: { enabled: true }, obsidian: {} }) } });
const list = (t) => [].concat(t || []);

test('the made-up cases name real tools and real inputs', () => {
  assert.ok(cases.some((c) => c.tool === null), 'some cases need no tool');
  for (const c of cases) for (const name of list(c.tool)) {
    assert.ok(tools.TOOLS[name], `${c.say}: ${name}`);
    for (const a of Object.keys(c.args || {})) assert.ok(tools.TOOLS[name].parameters.properties[a], `${name}.${a}`);
  }
});

test('the right tool is offered for every message', () => {
  const missed = cases.filter((c) => c.tool && !list(c.tool).some((n) => toolpick.pick(allOn, [c.say])[tools.serviceOf(n)])).map((c) => c.say);
  assert.deepStrictEqual(missed, []);
});

test('small talk offers only the core tools', () => {
  for (const say of ['Hello!', 'Thanks, that was nice', 'Tell me a joke about cats', 'Who are you?']) {
    assert.deepStrictEqual(Object.keys(toolpick.pick(allOn, [say])).filter((s) => !toolpick.CORE.includes(s)), [], say);
  }
});

// ---------- 🛡️ Yes/No ----------
// These run without asking. Everything else MUST ask. A new tool that isn't on this list and
// doesn't ask fails here: add it only when it changes nothing you would miss.
const NO_ASK = `discord_list_channels discord_read_channel discord_remind_me sys_hardware_status sys_storage sys_top_processes net_info net_ping
  net_dns_lookup net_port_check net_traceroute net_speed_test net_open_ports draw_image animate_image video_status video_cancel memory_save
  memory_search memory_save_image memory_show_image agent_run action_list skill_use music_play music_control music_now_playing music_local_play
  obsidian_status obsidian_search obsidian_list_notes obsidian_read obsidian_tasks code_open_in_editor coach_get_progress coach_log_progress
  github_list_repos github_list_issues github_read_issue github_list_pull_requests github_read_file screen_look clipboard_read clipboard_write
  media_key volume_set reminder_set reminder_list reminder_cancel math_calculate currency_convert flashcard_add flashcard_due flashcard_grade
  flashcard_stats pc_allowed_folders pc_list_folder pc_search_files pc_read_file pc_look_image pc_system_info web_search weather_get
  news_headlines web_fetch gmail_search gmail_read calendar_list_events tasks_list drive_search drive_read window_list window_look
  window_elements window_focus preview_3d_scene preview_3d_file preview_3d_close page_preview_show page_preview_edit page_preview_look
  page_preview_read blender_import blender_open_window meshy_check meshy_balance`.split(/\s+/);

test('every tool that changes something asks Yes/No', () => {
  assert.deepStrictEqual(Object.keys(tools.TOOLS).filter((n) => !tools.isAction(n)).sort(), [...NO_ASK].sort());
});

test('"No" stops every one of those tools', async () => {
  // This one shows what the action would do, so it needs a real one.
  const text = '---\nname: demo\nwhen: word "demo"\ndo: notify "hi"\n---\n';
  const sample = { string: 'x', integer: 1, number: 1, boolean: true, array: ['x'], object: {} };
  for (const name of Object.keys(tools.TOOLS).filter(tools.isAction)) {
    const tool = tools.TOOLS[name];
    const { run, precheck } = tool;
    let ran = false;
    let asked = 0;
    Object.assign(tool, { run: () => { ran = true; }, precheck: undefined });
    try {
      const args = Object.fromEntries((tool.parameters.required || []).map((k) => [k, tool.parameters.properties[k].enum?.[0] ?? (k === 'text' ? text : sample[tool.parameters.properties[k].type])]));
      const out = await tools.runTool(name, args, async () => { asked++; return false; }, allOn);
      assert.match(out, /said no/, name);
      assert.strictEqual(asked, 1, name);
      assert.ok(!ran, name);
    } finally { Object.assign(tool, { run, precheck }); }
  }
});

// ---------- 📁 Folders ----------
test('a file outside your folders is refused, even if you would say Yes', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-in-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-out-'));
  t.after(() => [root, outside].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  pc.configure(() => [root]);
  const secret = path.join(outside, 'demo.py');
  fs.writeFileSync(secret, 'print("made up")');
  for (const [name, args] of [
    ['pc_read_file', { path: secret }], ['pc_list_folder', { path: outside }], ['pc_look_image', { path: secret }],
    ['code_write_file', { path: path.join(outside, 'new.txt'), content: 'x' }], ['code_edit_file', { path: secret, find: 'made', replace: 'x' }],
    ['code_make_folder', { path: path.join(outside, 'new') }], ['code_run_python', { path: secret }], ['code_open_in_editor', { path: secret }],
    ['preview_3d_file', { path: secret }], ['pc_read_file', { path: path.join(root, '..', path.basename(outside), 'demo.py') }]
  ]) {
    const out = await tools.runTool(name, args, async () => true, allOn);
    assert.match(out, /^Error: .*outside/, `${name}: ${out}`);
  }
  assert.deepStrictEqual(fs.readdirSync(outside), ['demo.py']);
  assert.strictEqual(fs.readFileSync(secret, 'utf8'), 'print("made up")');
});

// ---------- 📊 The scoring of the real-model check ----------
test('scoring: right, wrong tool, wrong input, needless tool, asking for a service', () => {
  const call = (name, args = {}) => [{ name, args }];
  const vol = { say: '', tool: 'volume_set', args: { percent: 30 } };
  assert.strictEqual(score(vol, call('volume_set', { percent: 30 })).ok, true);
  assert.strictEqual(score(vol, call('volume_set', { percent: '30' })).ok, true); // the app repairs this too
  assert.match(score(vol, call('volume_set', { percent: 80 })).why, /percent/);
  assert.match(score(vol, call('volume_set', {})).why, /missing/);
  assert.match(score(vol, call('media_key', { key: 'mute' })).why, /media_key/);
  assert.match(score(vol, []).why, /no tool/);
  assert.strictEqual(score(vol, call('tools_enable', { service: 'desk' })).ok, true);
  assert.strictEqual(score(vol, call('tools_enable', { service: 'music' })).ok, false);
  assert.strictEqual(score({ say: '', tool: null }, []).ok, true);
  assert.match(score({ say: '', tool: null }, call('web_search', { query: 'x' })).why, /needless/);
});

test('the real-model check runs start to finish, and never runs a tool', async (t) => {
  const asked = [];
  // A stand-in model that always wants to run Python.
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') return res.end(JSON.stringify({ data: [{ id: 'stand-in' }] }));
      asked.push(JSON.parse(text));
      res.end(JSON.stringify({ usage: { prompt_tokens: 100 }, choices: [{ message: { content: '', tool_calls: [{ function: { name: 'code_run_snippet', arguments: '{"code":"print(6*7)"}' } }] } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'tool-check.js'), '--url', `http://127.0.0.1:${server.address().port}`]);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  await new Promise((r) => child.on('close', r));
  assert.strictEqual(asked.length, cases.length, out);
  assert.ok(asked.every((b) => b.tools.length && b.messages.length === 2));
  assert.match(out, new RegExp(`1 of ${cases.length} right`));
  assert.match(out, /✅ Run this Python/);
});
