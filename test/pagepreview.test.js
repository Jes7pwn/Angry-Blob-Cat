// test/pagepreview.test.js
// 🌐 Live web pages: the parts that can be checked without a screen.
// Run with:  npm test
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const pagepreview = require('../src/pagepreview');
const preview3d = require('../src/preview3d');
const pc = require('../src/local/pc');
const tools = require('../src/tools');
const toolpick = require('../src/toolpick');
const providers = require('../src/providers');
const { makeServer } = require('./fixtures/fake-llama-server');

const MODULE = '../../three/build/three.module.js';

test('three.js links to the internet point at the copy inside the app', () => {
  for (const [url, want] of [
    ['https://unpkg.com/three@0.160.0/build/three.module.js', MODULE],
    ['https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js', MODULE],
    ['https://cdn.jsdelivr.net/npm/three@0.160.0/+esm', MODULE],
    ['https://esm.sh/three@0.160.0', MODULE],
    ['https://unpkg.com/three@0.160.0/examples/jsm/', '../../addons/'],
    ['https://threejs.org/examples/jsm/controls/OrbitControls.js', '../../addons/controls/OrbitControls.js'],
    ['https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js', '../../classic/three.js'],
    ['https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js', '../../classic/controls/OrbitControls.js'],
    ['https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js'],
    ['https://unpkg.com/three-mesh-bvh@0.7.0/build/index.module.js', 'https://unpkg.com/three-mesh-bvh@0.7.0/build/index.module.js']
  ]) assert.strictEqual(pagepreview.localLink(url), want, url);
});

test('our helper goes first and never moves a line (error line numbers stay right)', () => {
  const html = '<!DOCTYPE html>\n<!-- <head> in a comment -->\n<html lang="en">\n<head>\n<title>x</title></head><body>\n<script>boom()</script>\n</body></html>';
  const out = pagepreview.preparePage(html);
  assert.strictEqual(out.split('\n').length, html.split('\n').length);
  assert.ok(out.startsWith('<!DOCTYPE html>\n<!-- <head> in a comment -->\n<html lang="en">\n<head><script>'));
  assert.ok(out.indexOf('importmap') < out.indexOf('<title>'));
  new vm.Script(/<script>([\s\S]*?)<\/script>/i.exec(out)[1]); // still valid code after joining its lines
  assert.doesNotMatch(pagepreview.preparePage('<script src="https://unpkg.com/three/build/three.min.js" integrity="sha384-x"></script>'), /integrity/);
});

test('old-style pages get a global THREE built from the module files', async () => {
  const ctx = vm.createContext({ console });
  ctx.window = ctx; ctx.self = ctx;
  vm.runInContext(await pagepreview.classicFile('three.js'), ctx);
  vm.runInContext(await pagepreview.classicFile('controls/OrbitControls.js'), ctx);
  assert.strictEqual(vm.runInContext('new THREE.Vector3(1, 2, 2).length()', ctx), 3);
  assert.strictEqual(vm.runInContext('typeof THREE.WebGLRenderer + typeof THREE.OrbitControls', ctx), 'functionfunction');
  assert.match(await pagepreview.classicFile('nope/Nope.js'), /console\.error/);
});

test('a page has no internet, and climbing out of the library folders fails', async () => {
  const rules = Object.fromEntries(pagepreview.PAGE_POLICY.split('; ').map((r) => [r.split(' ')[0], r]));
  assert.strictEqual(rules['default-src'], "default-src 'none'");
  assert.strictEqual(rules['connect-src'], 'connect-src data: blob:');
  assert.strictEqual(rules['img-src'], 'img-src data: blob:');
  assert.doesNotMatch(pagepreview.PAGE_POLICY, /https:|\*/);
  assert.match(await pagepreview.classicFile('../../../../package.json'), /console\.error/);
  const host = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview3d', 'page.html'), 'utf8');
  assert.match(host, /sandbox="allow-scripts allow-pointer-lock"/); // never allow-same-origin, pop-ups or navigation
  assert.ok(preview3d.resolveRequest('abc3d://app/viewer/page.js'));
});

test('page names can not leave the pages folder', async () => {
  pagepreview.configure({ folder: () => fs.mkdtempSync(path.join(os.tmpdir(), 'abc-pages-')) });
  for (const page of ['../secret', 'a/b', 'C:\\x', '..', '']) await assert.rejects(pagepreview.read({ page }), /not a page name/, page);
  await assert.rejects(pagepreview.read({ page: 'missing' }), /no page called/);
  await assert.rejects(pagepreview.show({}), /complete page/);
  await assert.rejects(pagepreview.show({ html: 'just words' }), /complete web page/);
});

test('an edit needs text that is there exactly once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-pages-'));
  pagepreview.configure({ folder: () => dir });
  fs.writeFileSync(path.join(dir, 'demo.html'), '<p>a</p>\n<p>a</p>');
  await assert.rejects(pagepreview.edit({ page: 'demo', find: 'zzz', replace: '' }), /not in the page/);
  await assert.rejects(pagepreview.edit({ page: 'demo', find: '<p>a', replace: '' }), /2 times/);
  assert.strictEqual((await pagepreview.read({ page: 'demo.html' })).text, '<p>a</p>\n<p>a</p>');
});

test('the report tells the model what went wrong and how to fix it', () => {
  const base = { errors: [], blocked: [], fps: 60, gpu: 'Radeon', loaded: true, left: false };
  const say = (more, blank = false) => pagepreview.describe('/x/demo.html', 'a\nb', { ...base, ...more, errors: more.errors || [] }, blank);
  assert.match(say({}), /runs with no errors.*2 lines; about 60 frames per second; drawn on: Radeon/);
  assert.match(say({ errors: ['x is not defined (line 9)'] }), /has errors: x is not defined \(line 9\).*page_preview_edit \{ page: "demo"/);
  assert.match(say({}, true), /ONE flat colour/);
  assert.match(say({ fps: 9 }), /SLOW/);
  assert.match(say({ left: true }), /another address/);
  assert.match(say({ blocked: ['https://fonts.googleapis.com'] }), /no internet: https:\/\/fonts/);
  // A file next to the page: named, and not blamed on the internet.
  const font = say({ blocked: ['a font', 'the font "Jersey 10"'] });
  assert.match(font, /runs with no errors.*Not loaded: the font "Jersey 10".*only changes how the letters look/);
  assert.doesNotMatch(font, /internet/);
  assert.doesNotMatch(say({ blocked: ['a font', 'a script'] }), /only changes how the letters/);
  // Errors: say if something was drawn anyway (null = no screenshots here, so say nothing).
  assert.match(say({ errors: ['x'] }, false), /still draw something/);
  assert.match(say({ errors: ['x'] }, true), /ONE flat colour/);
  assert.doesNotMatch(say({ errors: ['x'] }, null), /draw something|flat colour/);
});

test('long files are read in parts that fit together', () => {
  const text = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join('\n');
  let from = 1; let all = [];
  for (let n = 0; n < 50; n++) {
    const part = pc.textPart(text, from, 100);
    all = all.concat(part.text.split('\n'));
    const next = /from_line: (\d+)/.exec(part.note);
    if (!next) break;
    from = Number(next[1]);
  }
  assert.strictEqual(all.join('\n'), text);
  assert.deepStrictEqual(pc.textPart('short'), { text: 'short' });
  assert.ok(pc.textPart('x'.repeat(500), 1, 100).text.length < 150); // one giant line can't flood the chat
});

test('page tools belong to 3D previews, wake on graphics words, and never ask Yes/No', () => {
  for (const name of ['page_preview_show', 'page_preview_edit', 'page_preview_read', 'page_preview_look']) {
    assert.strictEqual(tools.serviceOf(name), 'preview3d');
    assert.ok(tools.LABELS[name]);
    assert.ok(!tools.isAction(name));
  }
  for (const ask of ['make a ray-marched black hole', 'a WebGL2 fluid with sliders', 'Deliver one self-contained index.html']) {
    assert.ok(toolpick.pick({ preview3d: true }, [ask]).preview3d, ask);
  }
});

test('style pictures: newest two, one by name, or none', async () => {
  const all = ['c.png', 'Forest Mood.jpg', 'a.png'].map((name) => ({ name }));
  assert.deepStrictEqual(pagepreview.pickReferences(all).map((r) => r.name), ['c.png', 'Forest Mood.jpg']);
  assert.deepStrictEqual(pagepreview.pickReferences(all, 'forest').map((r) => r.name), ['Forest Mood.jpg']);
  assert.deepStrictEqual(pagepreview.pickReferences(all, 'none'), []);
  assert.throws(() => pagepreview.pickReferences(all, 'castle'), /no reference picture called "castle".*c\.png/);
});

test('looking at a page says clearly when it can not', async () => {
  await assert.rejects(async () => pagepreview.look({ page: 'x' }), /not set up/);
  assert.match(pagepreview.lookPrompt('cosy island', 0), /cosy island/);
  assert.notStrictEqual(pagepreview.lookPrompt('a', 2), pagepreview.lookPrompt('a', 0));
});

test('every ready-made base starts clean: no internet, only add-ons that are in the app', async () => {
  assert.ok(pagepreview.bases().includes('cosy-island'));
  await assert.rejects(pagepreview.show({ base: '../page' }), /no base called/);
  for (const name of pagepreview.bases()) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview3d', 'bases', `${name}.html`), 'utf8');
    assert.ok(!/https?:/.test(html), name);
    for (const [, addon] of html.matchAll(/from 'three\/addons\/([^']+)'/g)) {
      assert.ok(fs.existsSync(path.join(__dirname, '..', 'node_modules', 'three', 'examples', 'jsm', addon)), addon);
    }
  }
});

test('while a long tool call is being written, the app hears about it', async () => {
  const { server } = makeServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const heard = [];
  try {
    const s = { ...require('../src/settings').DEFAULTS, llamacpp: { url: `http://127.0.0.1:${server.address().port}` } };
    await providers.chat({
      s, spec: 'Qwen3-8B-Q4_K_M', messages: [{ role: 'user', content: 'hi' }], tools: tools.definitions({ web: true }),
      knownTools: [], think: 'xhigh', onToken: () => {}, onToolWriting: (name, args) => heard.push([name, args])
    });
  } finally { server.close(); }
  assert.deepStrictEqual(heard, [['weather_get', '{"place":'], ['weather_get', '{"place":"Oslo"}']]);
});
