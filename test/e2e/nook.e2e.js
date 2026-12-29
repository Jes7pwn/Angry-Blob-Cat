// test/e2e/nook.e2e.js
// ------------------------------------------------------------
// 🏠 The nook in the REAL app: open it, click objects, decorate, add a file, close and reopen.
//
//   npm run test:e2e
// ------------------------------------------------------------
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');

const ROOT = path.join(__dirname, '..', '..');

test('the nook, end to end', { skip: process.platform !== 'linux' && 'runs on Linux only', timeout: 180000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-nook-'));
  const data = path.join(home, '.config', 'desktop-assistant');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ llamacpp: { url: 'http://127.0.0.1:9948', manage: false }, services: { google: false } }));
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } });
  t.after(async () => { await app.close().catch(() => {}); fs.rmSync(home, { recursive: true, force: true }); });

  const find = async (re) => {
    for (let i = 0; i < 300; i++) { const w = app.windows().find((x) => re.test(x.url())); if (w) return w; await new Promise((r) => setTimeout(r, 100)); }
    throw new Error(`no window ${re}`);
  };
  const chat = await find(/renderer\/index\.html/);
  await chat.waitForFunction(() => window.assistant && document.getElementById('nookOpen'));
  const problems = [];
  const open = async () => {
    await chat.evaluate(() => window.assistant.openNook());
    const w = await find(/app\/nook\//);
    w.on('pageerror', (e) => problems.push(e.message));
    await w.waitForFunction(() => window.nook?.live?.().length > 5, null, { timeout: 60000 });
    return w;
  };
  const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /app\/nook\//.test(w.webContents.getURL()))?.getBounds());
  let page = await open();
  const visit = (f) => page.evaluate((x) => window.nook.visit(window.nook.items().find((i) => i.f === x)), f);

  await t.test('it is a see-through window with no way into the app', async () => {
    assert.deepStrictEqual(await page.evaluate(() => [typeof window.assistant, typeof window.require]), ['undefined', 'undefined']);
    await assert.rejects(page.evaluate(() => fetch('https://example.com')));
    await page.waitForFunction(() => !document.getElementById('load'));
  });

  await t.test('an object puts a start in the chat box, and never replaces your words', async () => {
    await visit('web');
    await chat.waitForFunction(() => document.getElementById('input').value === 'Search the web for ');
    await chat.evaluate(() => { document.getElementById('input').value = 'my own words'; });
    await visit('memory');
    await page.waitForFunction(() => !document.getElementById('say').hidden && /Memory/.test(document.getElementById('sayName').textContent));
    assert.strictEqual(await chat.evaluate(() => document.getElementById('input').value), 'my own words');
  });

  await t.test('a switched-off service opens Settings and the nook says why', async () => {
    await visit('google');
    await page.waitForFunction(() => /switched off/.test(document.getElementById('sayNote').textContent));
    assert.ok(await chat.evaluate(() => document.getElementById('settings').open));
  });

  await t.test('the character copies what the app is doing', async () => {
    await page.evaluate(() => window.nook.mood({ state: 'thinking', music: false, asleep: false }));
    assert.strictEqual(await page.evaluate(() => window.nook.walker.mood), 'thinking');
    await page.evaluate(() => window.nook.mood({ state: 'idle', music: true, asleep: false }));
    assert.strictEqual(await page.evaluate(() => window.nook.walker.mood), 'vibing');
  });

  await t.test('it shows the character you use in the app, and follows every change', async () => {
    const shown = async (kind) => {
      await page.waitForFunction((k) => { const w = window.nook.who(); return (w.drawn || w.kind) === k || w.kind === k; }, kind);
      await page.waitForFunction(() => window.nook.picture());
      await page.waitForTimeout(300);
      return page.evaluate(() => { const c = window.nook.picture(); return `${c.width}:${c.toDataURL()}`; });
    };
    const change = (s) => chat.evaluate((x) => window.assistant.saveSettings(x), s);
    const pics = [await shown('cat')];
    await change({ character: 'skunk' });
    pics.push(await shown('skunk'));
    const art = path.join(ROOT, 'src', 'nook', 'samples', 'wisteria.png');
    fs.copyFileSync(art, path.join(data, 'avatar.png'));
    await change({ character: 'cat' });
    pics.push(await shown('picture')); // your own picture wins over the drawings
    fs.mkdirSync(path.join(data, 'character-pack'));
    fs.copyFileSync(path.join(ROOT, 'src', 'nook', 'templates', 'character-one-frame.png'), path.join(data, 'character-pack', 'idle.png'));
    await change({ character: 'skunk' });
    pics.push(await shown('pack')); // and your character pack wins over everything
    assert.strictEqual(new Set(pics).size, 4, 'four different characters');
    assert.ok(pics.every((p) => p.startsWith('256:')));
  });

  await t.test('dragging the nook moves its window and opens nothing', async () => {
    const before = await bounds();
    await page.evaluate(async () => {
      const c = document.querySelector('canvas');
      const at = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, buttons: 1, screenX: x, screenY: y, clientX: 200, clientY: 300 }));
      c.setPointerCapture = () => {};
      at('pointerdown', 500, 500); at('pointermove', 440, 480); at('pointermove', 400, 470); at('pointerup', 400, 470);
      await new Promise((r) => setTimeout(r, 500));
    });
    const after = await bounds();
    assert.deepStrictEqual([after.x - before.x, after.y - before.y, after.width, after.height], [-100, -30, before.width, before.height]);
  });

  await t.test('Decorate makes room for the panel, and Done puts the window back', async () => {
    const before = await bounds();
    await page.evaluate(() => document.getElementById('decorate').click());
    await page.waitForFunction(() => document.body.classList.contains('edit') && innerWidth > 700);
    assert.strictEqual((await bounds()).width, before.width + 400);
    await page.selectOption('#add', 'plant');
    await page.setInputFiles('#file', path.join(ROOT, 'src', 'nook', 'samples', 'wisteria.png')); // the last-used spot: the room
    await page.waitForFunction(() => /Added wisteria/.test(document.getElementById('note').textContent));
    await page.click('#done');
    await page.waitForFunction(() => !document.body.classList.contains('edit'));
    await page.waitForTimeout(300);
    assert.deepStrictEqual(await bounds(), before);
  });

  await t.test('Moonlit Study: one click, every feature has an object, and your other room is kept', async () => {
    const other = await page.evaluate(() => JSON.stringify(window.nook.items()));
    const pick = (name) => page.evaluate((n) => document.querySelector(`[data-preset="${n}"]`).click(), name);
    await pick('moonlit');
    await page.waitForFunction(() => window.nook.live().some((e) => e.i.k === 'chair'));
    const opens = await page.evaluate(() => window.nook.items().map((i) => i.f));
    for (const f of ['chat', 'music', 'memory', 'files', 'images', 'three', 'google', 'models', 'rest', 'web', 'learn', 'agents', 'actions']) assert.ok(opens.includes(f), f);
    await pick('alley');
    await page.waitForFunction(() => !window.nook.live().some((e) => e.i.k === 'chair'));
    assert.strictEqual(await page.evaluate(() => JSON.stringify(window.nook.items())), other);
  });

  await t.test('Animations: on, character only and off, and a bored character does something', async () => {
    const motion = (v) => page.evaluate((x) => { const e = document.getElementById('fMotion'); e.value = x; e.dispatchEvent(new Event('change')); }, v);
    const lamp = () => page.evaluate(() => { const g = window.nook.live().find((e) => e.i.k === 'minicats').g; return g.children.map((m) => m.scale.y).join(); });
    const moves = async () => { const seen = new Set(); for (let i = 0; i < 60 && seen.size < 2; i++) { seen.add(await lamp()); await page.waitForTimeout(100); } return seen.size > 1; };
    // This PC has animation effects off: the room follows, and says so, until you pick On.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !document.getElementById('motionNote').hidden);
    assert.strictEqual(await moves(), false);
    await motion('all');
    assert.strictEqual(await moves(), true);
    // The pack in this test has only an idle picture, so Neko shows the extra moods.
    const who = (v) => page.evaluate((x) => { const e = document.getElementById('fWho'); e.value = x; e.dispatchEvent(new Event('change')); }, v);
    await who('neko');
    await page.evaluate(() => window.nook.mood({ state: 'idle', music: false, asleep: false }));
    await page.waitForFunction(() => { window.nook.bored(); return window.nook.walker.mood !== 'idle'; }, null, { timeout: 30000 });
    await page.waitForFunction(() => window.nook.walker.mood === 'idle', null, { timeout: 20000 });
    await who('app');
    await motion('character');
    assert.strictEqual(await moves(), false);
    await motion('none');
    assert.strictEqual(await moves(), false);
    await motion('all');
  });

  await t.test('your room and files are there again after Hide', async () => {
    // Click a moment later: Hide closes the window, sometimes before evaluate() could answer.
    await page.evaluate(() => { setTimeout(() => document.getElementById('hide').click(), 50); });
    for (let i = 0; i < 50 && await bounds(); i++) await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(await bounds(), undefined);
    page = await open();
    await page.waitForFunction(() => window.nook.live().some((e) => e.i.k === 'picture') && window.nook.live().some((e) => e.i.k === 'plant'));
    assert.strictEqual(await page.evaluate(() => document.getElementById('fMotion').value), 'all');
    assert.strictEqual(fs.readdirSync(path.join(data, 'nook', 'files')).length, 1);
  });

  assert.deepStrictEqual(problems, []);
});
