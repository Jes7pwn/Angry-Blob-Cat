// test/e2e/chat.e2e.js
// ------------------------------------------------------------
// The "does the whole thing work" test: opens the REAL app window, types messages, and reads
// what shows up. The model is a stand-in (mock-llama.js), so it runs anywhere in seconds.
//
//   npm run test:e2e          (Linux; needs xvfb. GitHub runs it on every pull request)
//
//   this test ─► types in the chat window ─► main.js ─► mock-llama.js
//             ◄─ reads the answer, and what was really sent to the "model"
//
// It covers the harness checklist: greeting, follow-up, new chat, tools, bad tool inputs, endless
// tool calls, long chats, cut-off answers, a missing model, the server off, deleting chats.
// What it can't tell: how good or fast YOUR model is. Check that on your PC.
// ------------------------------------------------------------
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const mock = require('./mock-llama');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 9947; // not the app's own 9931, so a real llama-server isn't in the way

// On Windows the app would open with your own settings and chats. Keep this test away from them.
test('the chat, end to end', { skip: process.platform !== 'linux' && 'runs on Linux only', timeout: 120000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-e2e-'));
  const data = path.join(home, '.config', 'desktop-assistant');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    model: mock.MODEL,
    llamacpp: { url: `http://127.0.0.1:${PORT}`, manage: false },
    speed: { toolPicking: false, warmUp: false }
  }));
  const server = await mock.start(PORT);
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } });
  t.after(async () => {
    await app.close().catch(() => {});
    await server.stop().catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  });

  const isChat = (w) => /renderer\/index\.html/.test(w.url());
  while (!app.windows().some(isChat)) await new Promise((r) => setTimeout(r, 100));
  const page = app.windows().find(isChat);
  await page.waitForFunction((m) => document.getElementById('model')?.value === m, mock.MODEL);
  // Yes/No pop-ups: remember the question, answer with `yes`.
  await app.evaluate(({ dialog }) => {
    global.asked = []; global.yes = false;
    dialog.showMessageBox = async (...a) => { global.asked.push(a.at(-1).message); return { response: global.yes ? 0 : 1 }; };
  });
  const popups = () => app.evaluate(() => global.asked.splice(0));
  const wait = () => page.waitForFunction(() => !busy); // eslint-disable-line no-undef

  // Send one message. → { shown: the newest row's text, sent: the requests the model got }
  const ask = async (text) => {
    const from = server.requests.length;
    await page.evaluate((x) => { send({ text: x, files: [] }); }, text); // eslint-disable-line no-undef
    await page.waitForTimeout(50);
    await wait();
    await page.waitForTimeout(50);
    return { shown: await page.evaluate(() => document.querySelector('#messages').lastElementChild.innerText), sent: server.requests.slice(from) };
  };
  const version = require('../../package.json').version;
  const { build_info: build } = await (await fetch(`http://127.0.0.1:${PORT}/props`)).json();
  t.diagnostic(`app ${version} · model ${mock.MODEL} · llama.cpp ${build}`);

  await t.test('a greeting gets a readable answer', async () => {
    const r = await ask('hello there');
    assert.match(r.shown, /Hello number 1\./);
    assert.deepStrictEqual(r.sent[0].messages.map((m) => m.role), ['system', 'user']);
  });

  await t.test('a follow-up brings the earlier messages', async () => {
    const r = await ask('and then?');
    assert.deepStrictEqual(r.sent[0].messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
    assert.match(r.sent[0].messages[1].content, /hello there/);
  });

  await t.test('New starts clean', async () => {
    await page.evaluate(() => document.getElementById('newChat').click());
    const r = await ask('fresh start');
    assert.doesNotMatch(JSON.stringify(r.sent[0].messages), /hello there/);
  });

  await t.test('a tool runs and its real result comes back', async () => {
    assert.match((await ask('MATH please')).shown, /391/);
  });

  await t.test('broken or missing tool inputs: an error for the model, no pop-up', async () => {
    assert.match((await ask('MISSING input')).shown, /did not run: missing: "name"/);
    assert.match((await ask('BROKEN input')).shown, /did not run: the inputs were not complete/);
    assert.deepStrictEqual(await popups(), []);
  });

  await t.test('endless tool calls stop, with an answer in words', async () => {
    const r = await ask('LOOP forever');
    assert.strictEqual(r.sent.length, 25); // 24 tool steps + the last answer
    // ▶ Keep going: the next message gets what the tools found. The saved chat doesn't.
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.retry')].some((b) => /Keep going/.test(b.textContent))));
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /"steps"/);
    const next = await ask('keep going');
    assert.match(JSON.stringify(next.sent[0].messages.at(-1)), /Tool steps you already did.*math_calculate/);
    const after = await ask('thanks');
    assert.doesNotMatch(JSON.stringify(after.sent[0].messages), /Tool steps you already did/);
    assert.strictEqual(r.sent.at(-1).tools, undefined);
    assert.match(r.shown, /Loop ended in words/);
  });

  await t.test('a cut-off answer says so, and Keep going carries on', async () => {
    const r = await ask('CUT this');
    assert.match(r.shown, /Once upon a[\s\S]*Cut off here/);
    const from = server.requests.length;
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === '▶ Keep going').click());
    await page.waitForTimeout(50);
    await wait();
    assert.match(server.requests[from].messages.at(-1).content, /Keep going/);
    assert.match(server.requests[from].messages.at(-2).content, /Once upon a/);
  });

  await t.test('a chat too long for the model still gets an answer', async () => {
    await page.evaluate(() => { // eslint-disable-next-line no-undef
      switchChat(Array.from({ length: 28 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `big ${i} ${'lorem '.repeat(500)}` })));
    });
    const first = await ask('long one');
    assert.match(first.shown, /Long chat: left out \d+ older messages[\s\S]*Hello number/);
    assert.match(first.sent.at(-1).messages.at(-1).content, /long one/);
    assert.strictEqual(await page.evaluate(() => history.length), 30); // the saved chat is whole
    assert.strictEqual((await ask('and again')).sent.length, 1); // it learned the size
  });

  await t.test('a model that is gone: the error names it, and the message can be retried', async () => {
    await page.evaluate(() => window.assistant.saveSettings({ model: 'gone-model' }));
    assert.match((await ask('hi gone')).shown, /gone-model isn't in llama\.cpp's list[\s\S]*Try again/);
    await page.evaluate((m) => window.assistant.saveSettings({ model: m }), mock.MODEL);
  });

  await t.test('thinking: your level until you pick Auto, then one per message', async () => {
    const effort = async (text) => (await ask(text)).sent.map((r) => r.reasoning_effort);
    assert.deepStrictEqual(await effort('debug this'), ['low']);
    assert.match((await ask('/think auto')).shown, /Thinking on Auto/);
    assert.strictEqual(await page.evaluate(() => document.getElementById('thinking').value), 'auto');
    assert.deepStrictEqual(await effort('thanks!'), ['none']);
    assert.deepStrictEqual(await effort('tell me a story'), ['low']);
    assert.deepStrictEqual(await effort('MATH, then debug this'), ['high', 'high']); // the same in every tool round
    await ask('/nothink');
    assert.deepStrictEqual(await effort('debug this'), ['none']);
    await ask('/think'); // back to the last choice
    assert.deepStrictEqual(await effort('debug this'), ['high']);
    await ask('/think low');
    assert.deepStrictEqual(await effort('debug this'), ['low']);
  });

  await t.test('a helper works on its own model, with a skill and a note from the vault', async () => {
    const other = await mock.start(PORT + 1);
    try {
      const vault = path.join(home, 'vault');
      fs.mkdirSync(path.join(vault, 'Angry Blob Cat', 'Skills'), { recursive: true });
      fs.writeFileSync(path.join(vault, 'Rome.md'), 'The hotel is called Casa Blob.');
      fs.writeFileSync(path.join(vault, 'Angry Blob Cat', 'Skills', 'trip.md'), '---\nname: Trip\ndescription: Plan a trip.\n---\n1. Open the note with obsidian_read.\n');
      const pick = `openai:${mock.MODEL}`;
      await page.evaluate(([v, url, m]) => window.assistant.saveSettings({ obsidian: { vault: v }, speed: { toolPicking: true },
        providers: { openai: { enabled: true, baseUrl: url } }, routing: { helperModel: m } }), [vault, `http://127.0.0.1:${PORT + 1}/v1`, pick]);
      const r = await ask('HELPERS please');
      assert.match(r.shown, /Casa Blob/);
      assert.strictEqual(other.requests.length, 3);          // all three helper steps went to the picked model
      assert.ok(r.sent.every((b) => !/HELPJOB/.test(JSON.stringify(b.messages[1])))); // and none to the chat's
      const names = (b) => (b.tools || []).map((x) => x.function.name);
      assert.ok(!names(other.requests[0]).includes('obsidian_read'));
      assert.ok(names(other.requests[1]).includes('obsidian_read')); // the skill brought it
      assert.ok(!names(other.requests[0]).includes('agent_run'));
    } finally {
      await page.evaluate(() => window.assistant.saveSettings({ speed: { toolPicking: false }, routing: { helperModel: '' }, providers: { openai: { enabled: false } } }));
      await other.stop();
    }
  });

  await t.test('Delete saved chats: No keeps them, Yes removes them', async () => {
    const saved = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('abc-chat')).sort());
    fs.mkdirSync(path.join(data, 'attachments'), { recursive: true });
    fs.writeFileSync(path.join(data, 'attachments', 'copy.txt'), 'private');
    const press = async () => { await page.evaluate(() => document.getElementById('deleteChats').click()); await page.waitForTimeout(300); };
    await press();
    assert.deepStrictEqual(await saved(), ['abc-chat', 'abc-chat-old']);
    await app.evaluate(() => { global.yes = true; });
    await press();
    assert.deepStrictEqual(await saved(), []);
    assert.ok(!fs.existsSync(path.join(data, 'attachments', 'copy.txt')));
    assert.strictEqual(await page.evaluate(() => history.length), 0);
    assert.ok(!(await page.evaluate(() => document.getElementById('undoNew'))));
    assert.match((await popups())[0], /Delete your saved chats\?/);
  });

  await t.test('the server is off: says what to do', async () => {
    await server.stop();
    assert.match((await ask('anyone?')).shown, /can't reach llama\.cpp[\s\S]*Restart llama-server[\s\S]*Try again/);
  });
});
