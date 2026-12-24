// local/blender.js
// ------------------------------------------------------------
// 🧱 Blender, hidden: the cat builds and edits 3D with Blender running
// in the background (no Blender window), and you see the result in the
// cat's own 3D viewer.
//
//   you: "make a low-poly tree"            you: "open my chair.glb and make it red"
//        │                                      │
//        ▼                                      ▼
//   blender_run (asks Yes/No, shows code)   blender_import  ─► blender_run
//        │
//        ▼
//   blender.exe -b workshop.blend --python blender-runner.py   (hidden)
//        │   runs the script, saves workshop.blend, exports workshop.glb
//        ▼
//   🧊 3D viewer window opens workshop.glb  (+ optional rendered picture)
//
// The "workshop" is one Blender file in your 3D folder
// (Documents\Angry Blob Cat 3D by default). Every step builds on it, so you
// can keep asking for changes. "new": true starts over with an empty scene.
// blender_open_window opens it in the real Blender when you want to take over.
//
// ✥ Moving things by hand: in the 3D viewer, click ✥ Edit, click an object,
// drag the arrows (or rings / boxes to turn / resize), then 💾 Save to Blender.
//   viewer ──POST abc3d://app/edits/<token>──► applyEdits() ──► hidden Blender
//   moves those objects in workshop.blend, so the cat's next step builds on it.
//
// Safety, honestly:
//   ✔ blender_run always asks first and shows the whole script
//   ✔ files come only from your allowed PC folders or the 3D folder
//   ✔ time limit (default 3 minutes), then Blender is stopped
//   ✘ a Blender script is Python running as you. That's why it asks.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { isInside } = require('./safepath');

const isWin = process.platform === 'win32';
const MAX_CODE_CHARS = 60000;
const IMPORTS = ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', 'blend'];
const EXPORTS = ['glb', 'gltf', 'fbx', 'obj', 'stl', 'blend'];

let ctx = {
  settings: null,                       // settings.js (blender: { exePath, timeout, render })
  folder: () => path.join(os.homedir(), 'Documents', 'Angry Blob Cat 3D'),
  checkPath: (p) => p,                  // pc.checkPath: is it inside your allowed folders?
  show: null,                           // preview3d.showFile
  onPicture: null,                      // (file, caption) shows a rendered picture in the chat
  openExternal: null                    // spawn the real Blender window
};
function configure(c) { ctx = { ...ctx, ...c }; }
const opts = () => ({ exePath: '', timeout: 180, ...(ctx.settings?.load().blender || {}) });

// The runner file: inside the installed app it is unpacked next to app.asar.
const RUNNER = path.join(__dirname, 'blender-runner.py').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

// ---------- 🔎 Finding Blender ----------
// Your path from Settings first, then the usual install places, newest version first.
function candidates() {
  const out = [];
  if (isWin) {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'D:\\Program Files'].filter(Boolean)) {
      const dir = path.join(base, 'Blender Foundation');
      let names = [];
      try { names = fs.readdirSync(dir); } catch { continue; }
      names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const n of names) out.push(path.join(dir, n, 'blender.exe'));
    }
    for (const steam of ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary', 'D:\\Steam']) out.push(path.join(steam, 'steamapps', 'common', 'Blender', 'blender.exe'));
    if (process.env.LOCALAPPDATA) out.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'blender.exe'));
  } else {
    for (const steam of ['.local/share/Steam', '.steam/steam']) out.push(path.join(os.homedir(), steam, 'steamapps', 'common', 'Blender', 'blender'));
    out.push('/var/lib/flatpak/exports/bin/org.blender.Blender', path.join(os.homedir(), '.local', 'share', 'flatpak', 'exports', 'bin', 'org.blender.Blender'));
    out.unshift('/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender', '/Applications/Blender.app/Contents/MacOS/Blender');
  }
  return [...new Set(out)];
}

let found = null;
async function findBlender() {
  const custom = String(opts().exePath || '').trim().replace(/^"|"$/g, '');
  if (found && found.custom === custom) return found;
  const tries = custom ? [custom] : candidates();
  for (const exe of tries) {
    if (!fs.existsSync(exe)) continue;
    const version = await new Promise((resolve) => {
      execFile(exe, ['--version'], { timeout: 30000, windowsHide: true }, (err, out) => {
        const m = /Blender\s+(\d+\.\d+(\.\d+)?)/.exec(String(out || ''));
        resolve(!err && m ? m[1] : null);
      });
    });
    if (version) { found = { exe, version, custom }; return found; }
  }
  throw new Error(custom
    ? `Blender didn't start from "${custom}". Check the path in Settings → Services → 🧱 Blender (it should end in ${isWin ? 'blender.exe' : '/blender'}).`
    : 'Blender isn\'t installed (or not found). Install it free from blender.org, or set its path in Settings → Services → 🧱 Blender.');
}

async function info() {
  try { const b = await findBlender(); return { ok: true, exe: b.exe, version: b.version, folder: workFolder() }; } catch (err) { return { ok: false, error: err.message, folder: workFolder() }; }
}

// ---------- 📁 The 3D folder and the workshop ----------
function workFolder() {
  const dir = ctx.folder();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const workshop = () => path.join(workFolder(), 'workshop.blend');
const workshopGlb = () => path.join(workFolder(), 'workshop.glb');

// A file the cat may read: allowed PC folders, or the 3D folder.
function readable(p) {
  const full = path.resolve(String(p || '').trim().replace(/^"|"$/g, ''));
  if (isInside(workFolder(), full)) return full;
  return ctx.checkPath(full);
}

function cleanCode(text) {
  const fence = /```(?:python|py)?\s*\n([\s\S]*?)```/.exec(String(text || ''));
  return (fence ? fence[1] : String(text || '')).trim();
}

// ---------- ▶ Running Blender ----------
// One Blender at a time: two at once would both write workshop.blend.
let queue = Promise.resolve();
function runJob(job) {
  const next = queue.then(() => runJobNow(job));
  queue = next.catch(() => {});
  return next;
}

// job: { new, import, code, edits, render, export: { path, format }, engine }
async function runJobNow(job) {
  const b = await findBlender();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-blender-'));
  const full = {
    ...job,
    blend: workshop(),
    glb: workshopGlb(),
    result: path.join(tmp, 'result.json')
  };
  if (job.code) { full.code = path.join(tmp, 'cat_script.py'); fs.writeFileSync(full.code, job.code); }
  if (job.render) full.render = path.join(workFolder(), `render-${Date.now()}.png`);
  const jobFile = path.join(tmp, 'job.json');
  fs.writeFileSync(jobFile, JSON.stringify(full));

  // Start from the workshop if there is one (and we're not starting over).
  const args = ['-b'];
  if (!job.new && fs.existsSync(workshop())) args.push(workshop());
  else args.push('--factory-startup');
  args.push('--python-exit-code', '1', '--python', RUNNER, '--', jobFile);

  const timeout = Math.min(900, Math.max(20, Number(job.seconds) || Number(opts().timeout) || 180)) * 1000;
  const log = await new Promise((resolve) => {
    let text = '';
    const child = spawn(b.exe, args, { windowsHide: true, cwd: tmp });
    const timer = setTimeout(() => { text += `\n[stopped: took longer than ${timeout / 1000} s. For long jobs like fluid or cloth bakes, call again with a bigger "seconds" (up to 900).]`; child.kill(); }, timeout);
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { text += d; });
    child.on('error', (err) => { clearTimeout(timer); resolve(`${text}\n${err.message}`); });
    child.on('close', () => { clearTimeout(timer); resolve(text); });
  });

  let result = null;
  try { result = JSON.parse(fs.readFileSync(full.result, 'utf8')); } catch { /* Blender stopped early */ }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(`${workshop()}1`, { force: true }); // Blender's backup copy (workshop.blend1)
  if (!result) {
    const tail = log.trim().split(/\r?\n/).slice(-12).join('\n');
    const line = /File "cat_script\.py", line (\d+)/.exec(log);
    const crashed = /Fatal Python error|Segmentation fault|EXCEPTION_ACCESS_VIOLATION|Error: Not freed memory|crash/i.test(log);
    throw new Error(crashed
      ? `Blender itself crashed${line ? ` at line ${line[1]} of the script` : ''} (this is not a normal Python error, and nothing was saved). ` +
        `Try that step another way, or in smaller steps.\n${tail}`
      : `Blender stopped before it finished (nothing was saved).\n${tail}`);
  }
  if (result.ok && full.render && fs.existsSync(full.render)) result.picture = full.render;
  result.version = b.version;
  return result;
}

// Turn Blender's result into words for the model (+ open the viewer).
async function report(result, { show = true, title } = {}) {
  const lines = [];
  if (!result.ok) {
    lines.push(`Error in Blender ${result.error}`);
    lines.push(result.stage === 'saving'
      ? 'The scene could not be saved or exported. Tell the user this error.'
      : 'Nothing was saved, the scene is as it was before. Fix the problem and call the tool again.');
    if (result.printed) lines.push(`It printed:\n${result.printed}`);
    return lines.join('\n');
  }
  const objs = result.objects || [];
  lines.push(`Done in Blender ${result.version}. The scene now has ${result.object_count || 0} object(s):`);
  for (const o of objs) {
    const extra = o.type === 'MESH' ? `, ${o.faces} faces${o.materials?.length ? `, materials ${o.materials.join('/')}` : ''}` : '';
    lines.push(`- ${o.name} (${o.type}) at [${o.location.join(', ')}], size [${o.size.join(', ')}]${extra}`);
  }
  if (result.printed) lines.push(`Your script printed:\n${result.printed.trim()}`);
  for (const w of result.warnings || []) lines.push(`Note: ${w}`);
  if (result.picture) {
    lines.push(`Rendered picture (shown in the chat): ${result.picture}`);
    try { ctx.onPicture?.(result.picture, title || 'Blender render'); } catch { /* the chat is closed */ }
  }
  lines.push(`Saved: ${workshop()}`);
  if (show && ctx.show && objs.some((o) => o.type === 'MESH' || o.type === 'CURVE' || o.type === 'FONT')) {
    try {
      lines.push(await ctx.show({ path: workshopGlb(), title: title || 'Blender workshop', onSave: applyEdits }));
      lines.push('The user can also move, turn and resize objects in that window (✥ Edit) and save them back to Blender.');
    } catch (err) { lines.push(`(The 3D viewer did not open: ${err.message})`); }
  }
  return lines.join('\n');
}

// ---------- 🧰 Tools ----------

function codePreview({ code, new: fresh }) {
  const body = cleanCode(code);
  const shown = body.length > 1500 ? `${body.slice(0, 1500)}\n…(${body.length - 1500} more characters)` : body;
  return `🧱 Run this script in Blender (hidden)${fresh ? ', starting from an empty scene' : ''}?\n\n${shown}`;
}

function checkRun(args) {
  const body = cleanCode(args.code);
  if (!body) throw new Error('give the Blender Python script in "code".');
  if (body.length > MAX_CODE_CHARS) throw new Error(`the script is too long (${body.length} characters, max ${MAX_CODE_CHARS}).`);
}

async function run({ code, new: fresh = false, render = false, title, seconds } = {}) {
  checkRun({ code });
  const result = await runJob({ code: cleanCode(code), new: !!fresh, render: !!render, seconds: Number(seconds) || undefined });
  return report(result, { title });
}

async function importFile({ path: p, new: fresh = false, title } = {}) {
  const full = readable(p);
  const ext = path.extname(full).slice(1).toLowerCase();
  if (!IMPORTS.includes(ext)) throw new Error(`Blender can bring in ${IMPORTS.map((f) => '.' + f).join(' ')} files, not .${ext || '?'}`);
  if (!fs.existsSync(full)) throw new Error(`"${p}" is not a file.`);
  const result = await runJob({ import: full, new: !!fresh });
  return report(result, { title: title || path.basename(full) });
}

// Where an export may go: your allowed PC folders, or the 3D folder.
function exportTarget({ path: p, format }) {
  let fmt = String(format || '').toLowerCase().replace(/^\./, '');
  let full = String(p || '').trim().replace(/^"|"$/g, '');
  if (!full) full = path.join(workFolder(), `model-${Date.now()}.${fmt || 'glb'}`);
  if (!path.isAbsolute(full)) full = path.join(workFolder(), full);
  if (!fmt) fmt = path.extname(full).slice(1).toLowerCase() || 'glb';
  if (!EXPORTS.includes(fmt)) throw new Error(`I can save ${EXPORTS.join(', ')}, not ${fmt}.`);
  if (path.extname(full).toLowerCase() !== `.${fmt}`) full += `.${fmt}`;
  const dir = path.dirname(full);
  if (!isInside(workFolder(), full)) ctx.checkPath(fs.existsSync(dir) ? dir : path.dirname(dir));
  return { full, fmt };
}

async function exportScene(args = {}) {
  if (!fs.existsSync(workshop())) throw new Error('the Blender workshop is empty. Make or import something first (blender_run or blender_import).');
  const { full, fmt } = exportTarget(args);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const result = await runJob({ export: { path: full, format: fmt } });
  if (!result.ok) return report(result, { show: false });
  return `Saved the Blender scene as ${fmt.toUpperCase()}: ${full}`;
}

// Objects you moved in the 3D viewer: [{ name, matrix: [16 numbers] }].
// Returns a short line for the viewer to show.
async function applyEdits(edits) {
  const list = (Array.isArray(edits) ? edits : []).filter((e) => e && typeof e.name === 'string' && Array.isArray(e.matrix) && e.matrix.length === 16 && e.matrix.every(Number.isFinite)).slice(0, 500);
  if (!list.length) throw new Error('nothing was moved');
  if (!fs.existsSync(workshop())) throw new Error('the Blender workshop is empty');
  const result = await runJob({ edits: list.map((e) => ({ name: e.name.slice(0, 200), matrix: e.matrix })) });
  if (!result.ok) throw new Error(result.error || 'Blender could not move them');
  const moved = result.moved || [];
  const warn = (result.warnings || []).join(' ');
  return `Saved to Blender: ${moved.length} object${moved.length === 1 ? '' : 's'} moved${warn ? `. ${warn}` : ''}`;
}

async function openWindow({ path: p } = {}) {
  const b = await findBlender();
  const file = p ? readable(p) : (fs.existsSync(workshop()) ? workshop() : null);
  const child = spawn(b.exe, file ? [file] : [], { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => {});
  child.unref();
  return `Opened Blender ${b.version}${file ? ` with ${file}` : ''}. If you change it there, save it (Ctrl+S) and I can keep working on it.`;
}

module.exports = {
  configure, findBlender, info, run, importFile, exportScene, openWindow, applyEdits,
  codePreview, checkRun, cleanCode, exportTarget, workFolder, RUNNER, IMPORTS, EXPORTS
};
