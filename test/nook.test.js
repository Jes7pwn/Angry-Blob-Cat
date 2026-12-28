// test/nook.test.js
// 🏠 Neko's nook: what an object may open, what the page may ask for, and how your design is kept.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
require('./stub-electron');
const nook = require('../src/nook');

const DATA = path.join(os.tmpdir(), 'nook'); // the pretend app's data folder
const KEY = 'k'.repeat(36);
const ran = [];
let services = { music: true, web: true };
nook.configure({
  settings: { load: () => ({ services, nook: { height: 760 } }), save: () => {} },
  labels: { google: 'Google' },
  run: { chat: () => ran.push('chat'), settings: (t) => ran.push(`settings:${t}`), ask: (t) => ran.push(`ask:${t}`), music: () => ran.push('music'), rest: () => ran.push('rest') }
});
const get = (p, key = KEY) => nook.answer([key, ...p.split('/')], new Request(`abc3d://app/nook/${key}/${p}`));
const post = (p, body, key = KEY) => nook.answer([key, ...p.split('?')[0].split('/')], new Request(`abc3d://app/nook/${key}/${p}`, { method: 'POST', body }));

test.beforeEach(() => { fs.rmSync(DATA, { recursive: true, force: true }); ran.length = 0; nook._setSecret(KEY); });
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test('the room and the app know the same words', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'nook', 'data.js'), 'utf8');
  const page = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  assert.deepStrictEqual(Object.keys(page.FEATURES).sort(), Object.keys(nook.OPENS).sort());
  for (const f of Object.keys(page.FEATURES)) assert.ok(page.NEKO[f], `Neko has a line for ${f}`);
});

test('an object opens only what is on the list', async () => {
  assert.strictEqual((await nook.openFeature('music')).ok, true);
  await nook.openFeature('web');
  assert.deepStrictEqual(ran, ['music', 'ask:Search the web for ']);
  for (const word of ['quit', 'constructor', '__proto__', '', null, { run: 'rest' }]) assert.strictEqual((await nook.openFeature(word)).ok, false);
  assert.strictEqual(ran.length, 2);
});

test('a service that is switched off opens Settings and says so', async () => {
  const r = await nook.openFeature('google');
  assert.strictEqual(r.ok, false);
  assert.match(r.note, /Google is switched off/);
  assert.deepStrictEqual(ran, ['settings:services']);
});

test('nothing answers without the secret, or outside the nook folder', async () => {
  assert.strictEqual((await get('data', 'wrong')).status, 403);
  assert.strictEqual((await post('open', '{"word":"music"}', 'wrong')).status, 403);
  nook._setSecret('');
  assert.strictEqual((await get('data', '')).status, 403);
  nook._setSecret(KEY);
  assert.strictEqual((await get('../main.js')).status, 403);
  assert.strictEqual((await post('constructor', '{}')).status, 404);
  assert.deepStrictEqual(ran, []);
});

test('the page has no internet and runs no loose scripts', async () => {
  const csp = (await get('index.html')).headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /https?:|unsafe-eval|script-src[^;]*unsafe-inline/);
});

test('a design is saved, and a broken file falls back to the one before', async () => {
  await post('design', JSON.stringify({ inside: 'alley', n: 1 }));
  await post('design', JSON.stringify({ inside: 'alley', n: 2 }));
  assert.strictEqual((await (await get('data')).json()).design.n, 2);
  fs.writeFileSync(path.join(DATA, 'design.json'), '{ half');
  assert.strictEqual((await (await get('data')).json()).design.n, 1);
  assert.strictEqual((await post('design', 'not json')).status, 400);
  assert.strictEqual((await post('design', '[]')).status, 400);
  assert.strictEqual((await post('design', JSON.stringify({ x: 'y'.repeat(2e6) }))).status, 413);
});

test('your files keep their name; other kinds and tricky names are refused or cleaned', async () => {
  const { id } = await (await post(`file?name=${encodeURIComponent('../My rose~1.png')}`, Buffer.from('PNG'))).json();
  const [f] = (await (await get('data')).json()).files;
  assert.deepStrictEqual(f, { id, name: 'My rose_1.png', type: 'image/png' });
  assert.deepStrictEqual(fs.readdirSync(path.join(DATA, 'files')).length, 1);
  const res = await get(`file/${id}`);
  assert.strictEqual(res.headers.get('content-type'), 'image/png');
  assert.strictEqual(await res.text(), 'PNG');
  for (const bad of ['run.exe', 'page.html', 'pic.svg', 'noext']) assert.strictEqual((await post(`file?name=${bad}`, Buffer.from('x'))).status, 400);
  assert.strictEqual((await get('file/nothere')).status, 404);
});
