// 🧱 Blender (hidden) and ☁️ Meshy: the parts that can be checked without a screen.
// Run with:  npm test
// The Blender test only runs when Blender is installed (it is skipped otherwise).
require('./stub-electron');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tools = require('../src/tools');
const blender = require('../src/local/blender');
const meshy = require('../src/meshy');
const preview3d = require('../src/preview3d');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'abc-3d-test-'));

test('the new tools exist, ask first where they should, and are off by default', () => {
  const settings = require('../src/settings');
  for (const name of ['blender_run', 'blender_import', 'blender_export', 'blender_open_window']) assert.strictEqual(tools.serviceOf(name), 'blender', name);
  for (const name of ['meshy_text_to_3d', 'meshy_image_to_3d', 'meshy_check', 'meshy_balance']) assert.strictEqual(tools.serviceOf(name), 'meshy', name);
  for (const name of ['blender_run', 'blender_export', 'meshy_text_to_3d', 'meshy_image_to_3d']) assert.ok(tools.isAction(name), `${name} asks Yes/No`);
  for (const name of ['meshy_check', 'meshy_balance']) assert.ok(!tools.isAction(name), `${name} costs nothing`);
  assert.strictEqual(settings.DEFAULTS.services.blender, false);
  assert.strictEqual(settings.DEFAULTS.services.meshy, false);
});

test('blender: the Yes/No shows the script, and an empty script is refused', () => {
  assert.match(blender.codePreview({ code: '```python\nprint(1)\n```', new: true }), /empty scene[\s\S]*print\(1\)/);
  assert.throws(() => blender.checkRun({ code: '' }), /script/);
  assert.strictEqual(blender.cleanCode('```py\nx = 1\n```'), 'x = 1');
});

test('blender: exports go to the 3D folder or your allowed folders, nowhere else', () => {
  const dir = tmp();
  blender.configure({ folder: () => dir, checkPath: (p) => { throw new Error(`"${p}" is outside your allowed folders`); } });
  const a = blender.exportTarget({ format: 'stl' });
  assert.ok(a.full.startsWith(dir) && a.full.endsWith('.stl'));
  assert.strictEqual(blender.exportTarget({ path: 'tree', format: 'glb' }).full, path.join(dir, 'tree.glb'));
  assert.strictEqual(blender.exportTarget({ path: path.join(dir, 'x.fbx') }).fmt, 'fbx');
  assert.throws(() => blender.exportTarget({ path: path.join(os.homedir(), 'elsewhere', 'x.glb') }), /outside/);
  assert.throws(() => blender.exportTarget({ format: 'exe' }), /can save/);
});

test('preview3d may open files from the 3D folder too', () => {
  const dir = tmp();
  const file = path.join(dir, 'a.glb');
  fs.writeFileSync(file, 'x');
  preview3d.configure({ extraFolders: () => [dir] });
  assert.strictEqual(preview3d.checkFile(file), file);
  assert.throws(() => preview3d.checkFile(path.join(os.tmpdir(), 'not-here.glb')));
});

test('preview3d: only a window opened with a save target can save moved objects', async () => {
  const got = [];
  preview3d._saveTokens.set('a'.repeat(24), async (edits) => { got.push(edits); return 'Saved to Blender: 1 object moved'; });
  const ok = await preview3d.handleEdits('a'.repeat(24), JSON.stringify({ edits: [{ name: 'Ball', matrix: Array(16).fill(0) }] }));
  assert.deepStrictEqual(ok, { status: 200, body: { ok: true, message: 'Saved to Blender: 1 object moved' } });
  assert.strictEqual(got.length, 1);
  assert.strictEqual((await preview3d.handleEdits('b'.repeat(24), '{}')).status, 403);
  assert.strictEqual((await preview3d.handleEdits('a'.repeat(24), 'not json')).status, 400);
  assert.strictEqual((await preview3d.handleEdits('a'.repeat(24), 'x'.repeat(600 * 1024))).status, 413);
  preview3d._saveTokens.clear();
});

test('blender: bad moves are refused before Blender starts', async () => {
  await assert.rejects(blender.applyEdits([]), /nothing was moved/);
  await assert.rejects(blender.applyEdits([{ name: 'x', matrix: [1, 2] }]), /nothing was moved/);
});

// A pretend Meshy server: create -> 2 polls -> done -> downloads.
function fakeMeshy(log) {
  let polls = 0;
  const json = (data, headers = {}) => ({ ok: true, status: 200, headers: { get: (h) => headers[h.toLowerCase()] }, text: async () => JSON.stringify(data) });
  return async (url, init = {}) => {
    log.push(`${init.method || 'GET'} ${url}`);
    if (url.endsWith('/text-to-3d')) {
      assert.match(init.headers.Authorization, /^Bearer msy_test$/);
      const body = JSON.parse(init.body);
      assert.deepStrictEqual(body.target_formats, ['glb']);
      return json({ id: 'task-12345678abc', status: 'PENDING' }, { 'retry-after': '1' });
    }
    if (url.includes('/tasks/')) {
      polls += 1;
      if (polls < 2) return json({ id: 'task-12345678abc', status: 'IN_PROGRESS', progress: 50 });
      return json({ id: 'task-12345678abc', status: 'SUCCEEDED', consumed_credits: 20, input: { prompt: 'a red chair' },
        output: { model_urls: { glb: 'https://assets.meshy.ai/x/model.glb' }, thumbnail_url: 'https://assets.meshy.ai/x/t.png', face_count: 1234 } });
    }
    if (url.endsWith('/balance')) return json({ balance: 180, monthly_credits: 100, permanent_credits: 80, monthly_resets_at: null });
    if (url.startsWith('https://assets.meshy.ai/')) return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('glTF').buffer };
    return { ok: false, status: 404, statusText: 'nope', headers: { get: () => null }, text: async () => '' };
  };
}

test('meshy: text to 3D waits, downloads into the 3D folder and opens the viewer', async () => {
  const dir = tmp();
  const log = [];
  const shown = [];
  const pictures = [];
  meshy.configure({ getKey: () => 'msy_test', folder: () => dir, fetch: fakeMeshy(log), sleep: async () => {},
    show: async ({ path: p }) => { shown.push(p); return 'The 3D preview window is open.'; }, onPicture: (f) => pictures.push(f) });
  const out = await meshy.textTo3d({ prompt: 'a red chair' });
  assert.match(out, /used 20 credits/);
  const glb = path.join(dir, 'meshy-a-red-chair-task-123.glb');
  assert.ok(fs.existsSync(glb), out);
  assert.deepStrictEqual(shown, [glb]);
  assert.strictEqual(pictures.length, 1);
  assert.strictEqual(log.filter((l) => l.startsWith('POST')).length, 1, 'only ONE paid job is started');
  assert.match(await meshy.balance(), /180/);
});

test('meshy: no key means a clear message, and bad prompts are caught before asking', async () => {
  meshy.configure({ getKey: () => '' });
  await assert.rejects(meshy.balance(), /no Meshy key/);
  assert.throws(() => meshy.textBody({ prompt: '' }), /prompt/);
  assert.throws(() => meshy.textBody({ prompt: 'x'.repeat(801) }), /too long/);
  assert.strictEqual(meshy.textBody({ prompt: 'cat', polycount: 5000 }).target_polycount, 5000);
  assert.match(meshy.confirmText({ prompt: 'a cat' }), /credits/);
});

const blenderExe = ['/usr/bin/blender', '/usr/local/bin/blender'].find((p) => fs.existsSync(p));
test('blender: a real hidden run builds on the workshop and exports', { skip: !blenderExe && 'Blender is not installed here', timeout: 240000 }, async () => {
  const dir = tmp();
  const opened = [];
  blender.configure({ folder: () => dir, settings: { load: () => ({ blender: { exePath: blenderExe, timeout: 200 } }) },
    checkPath: (p) => p, show: async ({ path: p }) => { opened.push(p); return 'viewer open'; } });
  const a = await blender.run({ new: true, code: 'bpy.ops.mesh.primitive_cube_add(size=2)\nbpy.context.object.name = "Box"\nprint("hi")' });
  assert.match(a, /Box \(MESH\)/);
  assert.match(a, /hi/);
  const b = await blender.run({ code: 'bpy.ops.mesh.primitive_uv_sphere_add(location=(3, 0, 0))' });
  assert.match(b, /2 object\(s\)/, 'the second step kept the first');
  const bad = await blender.run({ code: 'raise ValueError("oops")' });
  assert.match(bad, /oops/);
  assert.match(await blender.run({ code: 'pass' }), /2 object\(s\)/, 'a failed script changed nothing');
  assert.match(await blender.exportScene({ format: 'obj', path: 'shapes' }), /shapes\.obj/);
  assert.ok(fs.existsSync(path.join(dir, 'shapes.obj')));
  assert.ok(opened.every((p) => p === path.join(dir, 'workshop.glb')));

  // ✥ A move from the 3D viewer (Y up): turn "Box" a quarter around the viewer's up axis and lift it.
  // In Blender (Z up) that is: 90° around Z, and z goes up.
  assert.match(await blender.applyEdits([{ name: 'Box', matrix: [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 2, 0, 1] }]), /1 object moved/);
  const where = await blender.run({ code: 'import math\nob = bpy.data.objects["Box"]\nprint([round(v, 3) for v in ob.location], round(math.degrees(ob.rotation_euler.z)))' });
  assert.match(where, /\[1\.0, -?0\.0, 2\.0\] 90/);
  assert.ok(!fs.existsSync(path.join(dir, 'workshop.blend1')));
});
