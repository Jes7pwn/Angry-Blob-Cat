// test/e2e/setup-card.e2e.js
// ------------------------------------------------------------
// The "llama.cpp isn't running" card, in the real app window.
//
//   llama.cpp off + Main on Strata    ─► no card (Strata answers without it)
//   llama.cpp off + Main on llama.cpp ─► card ─► "Start it" really starts llama-server,
//                                        also when "Start llama-server for me" was off
//   your own llama-server answers     ─► "Restart" leaves it, and the setting, alone
// ------------------------------------------------------------
/* global aiDown, showSetupCard, mainModelChanged */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');
const { makeServer } = require('../fixtures/fake-llama-server');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 9948;
const STRATA = 'strata:qwen4-35b-a3b/Balanced';
const LOCAL = 'Qwen3-8B-Q4_K_M';

test('the "llama.cpp isn\'t running" card', { skip: process.platform !== 'linux' && 'runs on Linux only', timeout: 60000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-card-'));
  const data = path.join(home, '.config', 'desktop-assistant');
  fs.mkdirSync(data, { recursive: true });
  const exe = path.join(home, 'llama-server');
  fs.writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, 'test', 'fixtures', 'fake-llama-server.js')}" "$@"\n`, { mode: 0o755 });
  const file = path.join(data, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({
    model: STRATA,
    llamacpp: { url: `http://127.0.0.1:${PORT}`, manage: false, exePath: exe, embedRepo: '' },
    speed: { warmUp: false }, strata: { on: true, model: 'qwen4-35b-a3b/Balanced', port: 9949 }
  }));
  const app = await _electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } });
  let own;
  t.after(async () => {
    await app.close().catch(() => {});
    own?.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const isChat = (w) => /renderer\/index\.html/.test(w.url());
  while (!app.windows().some(isChat)) await new Promise((r) => setTimeout(r, 100));
  const page = app.windows().find(isChat);
  await page.waitForFunction(() => document.readyState === 'complete' && aiDown);
  const managed = () => JSON.parse(fs.readFileSync(file, 'utf8')).llamacpp.manage;
  const pick = (model) => page.evaluate(async (m) => { await window.assistant.saveSettings({ model: m }); await mainModelChanged(); }, model);
  const showNow = () => page.evaluate(() => showSetupCard()); // without the 12 s wait
  const cards = () => page.locator('.setup-card').count();

  await t.test('stays away while Strata answers', async () => {
    await showNow();
    assert.strictEqual(await cards(), 0);
  });

  await t.test('comes for a llama.cpp model, and goes when Strata is picked', async () => {
    await pick(LOCAL);
    await showNow();
    assert.strictEqual(await cards(), 1);
    await pick(STRATA);
    assert.strictEqual(await cards(), 0);
  });

  await t.test('your own llama-server is left alone', async () => {
    own = makeServer().server;
    await new Promise((r) => own.listen(PORT, '127.0.0.1', r));
    const r = await page.evaluate(() => window.assistant.localAiRestart());
    assert.match(r.message, /You run llama-server yourself/);
    assert.strictEqual(managed(), false);
    own.closeAllConnections();
    await new Promise((r2) => own.close(r2));
    await page.evaluate(() => window.assistant.checkLocalAi());
    await page.waitForFunction(() => aiDown);
  });

  await t.test('"Start it" starts llama-server and switches the setting on', async () => {
    await pick(LOCAL);
    await showNow();
    await page.locator('.setup-card button', { hasText: 'Start it' }).click();
    await page.waitForFunction(() => !aiDown && !document.querySelector('.setup-card'));
    assert.strictEqual(managed(), true);
    assert.strictEqual(await page.evaluate(() => document.getElementById('llamaManage').checked), true);
  });
});
