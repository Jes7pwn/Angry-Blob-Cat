// test/e2e/petcursor.e2e.js
// ------------------------------------------------------------
// 🐾 Cat cursor mode in the REAL app: buddy ─► smoke ─► cat follows the pointer ─► home ─► buddy.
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

test('cat cursor mode, end to end', { skip: process.platform !== 'linux' && 'runs on Linux only', timeout: 120000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-pet-'));
  const data = path.join(home, '.config', 'desktop-assistant');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ llamacpp: { url: 'http://127.0.0.1:9949', manage: false }, services: { google: false } }));
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } });
  t.after(async () => { await app.close().catch(() => {}); fs.rmSync(home, { recursive: true, force: true }); });

  const until = async (what, fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`waited too long for: ${what}`); await new Promise((r) => setTimeout(r, 100)); } };
  const find = (re) => until(`window ${re}`, () => app.windows().find((x) => re.test(x.url())));
  const chat = await find(/renderer\/index\.html/);
  await chat.waitForFunction(() => window.assistant && document.getElementById('petToggle'));
  await find(/mini\.html/);
  const windows = () => app.evaluate(({ BrowserWindow }) => Object.fromEntries(BrowserWindow.getAllWindows().map((w) => {
    const u = w.webContents.getURL();
    return [/petcursor/.test(u) ? 'cat' : /mini/.test(u) ? 'buddy' : 'chat', { shown: w.isVisible(), ...w.getBounds(), front: w.isAlwaysOnTop(), takesFocus: w.isFocusable() }];
  })));
  const point = (x, y) => app.evaluate(({ screen }, p) => { screen.getCursorScreenPoint = () => p; }, { x, y });
  const problems = [];

  await point(300, 300);
  await chat.evaluate(() => window.assistant.minimize());
  await until('the buddy', async () => (await windows()).buddy.shown);
  await chat.evaluate(() => window.assistant.togglePet());
  const page = await find(/petcursor/);
  page.on('pageerror', (e) => problems.push(e.message));
  const middle = async () => { const c = (await windows()).cat; return { x: c.x + c.width / 2, y: c.y + c.height * 0.6 }; };
  const near = async (x, y) => { const m = await middle(); return Math.hypot(m.x - x, m.y - y) < 90; };

  await t.test('the buddy goes, the cat comes to the pointer', async () => {
    await until('the cat', async () => (await windows()).cat?.shown);
    await until('no buddy', async () => !(await windows()).buddy.shown);
    await until('it is next to the pointer', () => near(300, 300));
    const { cat } = await windows();
    assert.deepStrictEqual([cat.front, cat.takesFocus, cat.width, cat.height], [true, false, 240, 240]);
    const s = await page.evaluate(() => window.pet.state());
    assert.ok(s.shown > 0.9 && s.triangles > 15000, JSON.stringify(s));
  });

  await t.test('the page is locked in', async () => {
    assert.deepStrictEqual(await page.evaluate(() => [typeof window.assistant, typeof window.require]), ['undefined', 'undefined']);
    await assert.rejects(page.evaluate(() => fetch('https://example.com')));
  });

  await t.test('it follows, and its window never changes size on the way', async () => {
    await point(900, 500);
    await until('next to the new place', () => near(900, 500));
    const { cat } = await windows();
    assert.deepStrictEqual([cat.width, cat.height], [240, 240]);
  });

  await t.test('another size and animal, right away', async () => {
    await chat.evaluate(() => window.assistant.saveSettings({ petCursor: { size: 1.4, animal: 'skunk' } }));
    await chat.evaluate(() => window.assistant.saveSettings({ petCursor: { size: 0.7 } }));
    await until('small', async () => (await windows()).cat.width === 168);
    await page.waitForFunction(() => window.pet.state().triangles > 22000); // the skunk has more fur
  });

  await t.test('opening and closing the chat keeps the buddy away while the cat is out', async () => {
    await chat.evaluate(() => window.assistant.expand());
    await chat.evaluate(() => window.assistant.minimize());
    const w = await windows();
    assert.deepStrictEqual([w.buddy.shown, w.cat.shown, w.chat.shown], [false, true, false]);
  });

  await t.test('switching off brings the buddy back and closes the cat', async () => {
    await chat.evaluate(() => window.assistant.togglePet());
    await until('the buddy', async () => (await windows()).buddy.shown);
    await until('no cat', async () => !(await windows()).cat);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).petCursor.on, false);
  });

  assert.deepStrictEqual(problems, []);
});
