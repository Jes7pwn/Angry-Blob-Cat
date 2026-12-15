// test/preview3d.test.js
// 🧊 3D preview windows: the parts that can be checked without a screen.
// Run with:  npm test
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const preview3d = require('../src/preview3d');
const tools = require('../src/tools');
const toolpick = require('../src/toolpick');

test('cleanCode drops ``` fences and import lines (THREE is handed in)', () => {
  const code = "```js\nimport * as THREE from 'three';\nimport { OrbitControls } from 'three/addons/controls/OrbitControls.js';\nconst m = new THREE.Mesh();\nscene.add(m);\n```";
  assert.strictEqual(preview3d.cleanCode(code), 'const m = new THREE.Mesh();\nscene.add(m);');
  assert.strictEqual(preview3d.cleanCode('scene.add(x);'), 'scene.add(x);');
  assert.strictEqual(preview3d.cleanCode(''), '');
});

test('the window may load three.js and its own page files', () => {
  const three = preview3d.resolveRequest('abc3d://app/three/build/three.module.js');
  assert.ok(three && three.endsWith(path.join('three', 'build', 'three.module.js')));
  assert.ok(fs.existsSync(three), 'three.js is installed (npm install)');
  const viewer = preview3d.resolveRequest('abc3d://app/viewer/viewer.js');
  assert.ok(viewer && fs.existsSync(viewer));
});

test('the window can not climb out of its folders or read random files', () => {
  for (const url of [
    'abc3d://app/three/%2e%2e/%2e%2e/package.json',
    'abc3d://app/viewer/..%2f..%2fmain.js',
    'abc3d://app/secret.txt',
    'abc3d://app/file/not-a-token/a.glb',
    'abc3d://other/three/build/three.module.js',
    'file:///C:/Windows/win.ini',
    'abc3d://app/three'
  ]) assert.strictEqual(preview3d.resolveRequest(url), null, url);
});

test('no internet in the window: the policy only allows our own origin', () => {
  const csp = preview3d.contentPolicy();
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /https?:|\*/);
});

test('the viewer import map matches the files the window serves', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview3d', 'viewer.html'), 'utf8');
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  assert.ok(preview3d.resolveRequest('abc3d://app' + map.imports.three));
  // every add-on the viewer imports exists
  const js = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview3d', 'viewer.js'), 'utf8');
  for (const [, spec] of js.matchAll(/from '(three\/addons\/[^']+)'/g)) {
    const url = 'abc3d://app' + spec.replace('three/addons/', map.imports['three/addons/']);
    const file = preview3d.resolveRequest(url);
    assert.ok(file && fs.existsSync(file), `${spec} is missing`);
  }
});

test('3D tools are in the preview3d service and wake on 3D words', () => {
  for (const name of ['preview_3d_scene', 'preview_3d_file', 'preview_3d_close']) {
    assert.strictEqual(tools.serviceOf(name), 'preview3d');
  }
  const picked = toolpick.pick({ preview3d: true, web: true }, ['show me a low-poly planet in 3D']);
  assert.ok(picked.preview3d);
  assert.ok(!toolpick.pick({ preview3d: true }, ['what is the weather']).preview3d);
});

test('preview_3d_scene refuses empty code before opening a window', async () => {
  const out = await tools.runTool('preview_3d_scene', { code: '   ' }, async () => true, { preview3d: true });
  assert.match(out, /^Error: give the three\.js code/);
});

test('3D graphics chip choice: built-in graphics unless you pick NVIDIA', async () => {
  assert.strictEqual(preview3d.normalizeGpu(undefined), 'igpu');
  assert.strictEqual(preview3d.normalizeGpu('nvidia'), 'nvidia');
  assert.strictEqual(preview3d.normalizeGpu('rtx'), 'igpu');
  assert.strictEqual(preview3d.windowsGpuValue('igpu'), 'GpuPreference=1;');  // Windows "Power saving"
  assert.strictEqual(preview3d.normalizeGpu('cpu'), 'igpu'); // old v0.39.1 choice, left the app blank
  assert.strictEqual(preview3d.windowsGpuValue('cpu'), 'GpuPreference=1;');
  assert.strictEqual(preview3d.windowsGpuValue('nvidia'), 'GpuPreference=2;'); // Windows "High performance"
  if (process.platform !== 'win32') assert.strictEqual(await preview3d.setWindowsGpuPreference('igpu'), false);
});

test('a saved "cpu" graphics choice is moved back to built-in graphics', () => {
  const os = require('os');
  const settings = require('../src/settings');
  const file = path.join(os.tmpdir(), 'settings.json'); // stub electron's userData is the temp folder
  const had = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try {
    fs.writeFileSync(file, JSON.stringify({ preview3dGpu: 'cpu' }));
    assert.strictEqual(settings.load().preview3dGpu, 'igpu');
  } finally {
    if (had) fs.writeFileSync(file, had); else fs.rmSync(file, { force: true });
  }
});

test('the installer ships the three.js add-ons (builders drop "examples" folders)', () => {
  const pkg = require('../package.json');
  const extra = (pkg.build.extraResources || []).find((r) => r.to === 'three-addons');
  assert.ok(extra, 'package.json build.extraResources must copy three add-ons to resources/three-addons');
  assert.strictEqual(extra.from, 'node_modules/three/examples/jsm');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview3d.js'), 'utf8');
  assert.match(src, /process\.resourcesPath, 'three-addons'/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview3d', 'viewer.html'), 'utf8');
  assert.ok(html.indexOf('boot.js') > 0 && html.indexOf('boot.js') < html.indexOf('viewer.js'), 'boot.js loads before viewer.js');
});
