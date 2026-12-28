// llama-update.js
// ------------------------------------------------------------
// 🔄 Is there a newer llama.cpp? And a safe one-click update.
//
// llama.cpp publishes a new build many times a day ("b7412", "b7413", …).
// Brand-new builds are sometimes broken, so by default we only offer a build
// that has been out for a few days ("Only builds at least N days old").
//
//   your llama-server.exe --version ─► "version: 7412 (3e4bb4c1)"  ─► b7412
//   GitHub: ggml-org/llama.cpp releases ─► newest build that is
//        • at least N days old
//        • has a Windows zip of the SAME kind as yours (CUDA 13, CUDA 12, Vulkan, CPU…)
//
//   [Update] ─► download the zip(s) into <llama.cpp folder>\_update
//            ─► unzip them there (Windows' own tar.exe opens .zip files)
//            ─► stop llama-server (chat + memory search)
//            ─► copy every file it replaces into <llama.cpp folder>\_backup\b7412
//            ─► copy the new files over, start llama-server again, check its version
//            ─► something went wrong? the old files go back by themselves
//   [Undo last update] ─► the files in _backup go back
//
// Installed with winget? Then winget owns the folder: we only tell you
// "winget upgrade llama.cpp" (copying files into it would confuse winget).
//
// 🐧 Linux: the same steps with llama.cpp's "ubuntu" .tar.gz downloads. Installed with pacman
// (/usr/bin/llama-server)? Then pacman owns it and updates it with the rest of your system.
// Built it yourself? Then we leave it alone too (see managedBy).
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

// llama.cpp ships 10-20 builds a day, so one page (100) is only about a week: we read up to 3.
const RELEASES_URL = 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=100';
const MAX_PAGES = 3;
const PAGE_URL = 'https://github.com/ggml-org/llama.cpp/releases';
const DAY = 24 * 60 * 60 * 1000;
const isLinux = process.platform === 'linux';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Which build do you have? ----------
//   newer: "version: 1.2.0 (build 10897, commit 3e4bb4c1)"   ─► 10897
//   older: "version: 7412 (3e4bb4c1)"  or  "… b7412 …"       ─► 7412   (0 = can't tell)
function parseBuild(text) {
  const s = String(text || '');
  const m = /\(build\s+(\d{3,7})\b/i.exec(s) || /version:\s*(\d{3,7})\s*\(/i.exec(s) || /\bb(\d{3,7})\b/.exec(s);
  return m ? Number(m[1]) : 0;
}
// The line we show when the build number can't be read, so it can be fixed.
const versionLine = (text) => (String(text || '').split(/\r?\n/).find((l) => /version|build/i.test(l)) || '').trim().slice(0, 120);

function runVersion(exe) {
  return new Promise((resolve) => {
    execFile(exe, ['--version'], { timeout: 20000, windowsHide: true, cwd: path.dirname(exe) },
      (_err, out, errOut) => resolve(`${out || ''}\n${errOut || ''}`));
  });
}
async function installedBuild(exe, run = runVersion) {
  return (await installedInfo(exe, run)).build;
}
async function installedInfo(exe, run = runVersion) {
  if (!exe || !fs.existsSync(exe)) return { build: 0, line: '' };
  const out = await run(exe);
  return { build: parseBuild(out), line: versionLine(out) };
}

// ---------- Which kind of llama.cpp is it? ----------
// The DLLs next to llama-server.exe say which Windows zip it came from.
//   cublas64_13.dll ─► CUDA 13     cublas64_12.dll ─► CUDA 12
//   ggml-vulkan.dll ─► Vulkan      ggml-hip.dll ─► ROCm (AMD)     ggml-sycl.dll ─► Intel (SYCL)
//   none of these   ─► CPU only
// On Linux the same parts are called libggml-cuda.so, libggml-vulkan.so…
function flavorOf(files) {
  const has = (re) => files.some((f) => re.test(f));
  if (files.some((f) => /^libggml.*\.so/.test(f))) {
    if (has(/^libggml-cuda\.so/)) {
      const major = has(/^lib(cublas|cudart)\.so\.12/) ? 12 : 13;
      return { os: 'linux', kind: 'cuda', major, label: `CUDA ${major} (NVIDIA)` };
    }
    if (has(/^libggml-vulkan\.so/)) return { os: 'linux', kind: 'vulkan', label: 'Vulkan' };
    if (has(/^libggml-hip\.so/)) return { os: 'linux', kind: 'hip', label: 'ROCm (AMD)' };
    if (has(/^libggml-(sycl|openvino)\.so/)) return { os: 'linux', kind: 'other', label: 'Intel' };
    return { os: 'linux', kind: 'cpu', label: 'CPU only' };
  }
  if (has(/^ggml-cuda\.dll$/i) || has(/^cublas64_\d+\.dll$/i)) {
    if (has(/^(cublas|cudart)64_12\.dll$/i)) return { kind: 'cuda', major: 12, label: 'CUDA 12 (NVIDIA)' };
    return { kind: 'cuda', major: 13, label: 'CUDA 13 (NVIDIA)' };
  }
  if (has(/^ggml-vulkan\.dll$/i)) return { kind: 'vulkan', label: 'Vulkan' };
  if (has(/^ggml-hip\.dll$/i)) return { kind: 'hip', label: 'ROCm (AMD)' };
  if (has(/^ggml-sycl\.dll$/i)) return { kind: 'sycl', label: 'Intel (SYCL)' };
  return { kind: 'cpu', label: 'CPU only' };
}
// Both CUDA 12 and CUDA 13 DLLs in one folder (an update unzipped over another kind)?
// Then ggml-cuda.dll itself says which one it loads ("cublas64_12.dll" is written inside it).
function cudaMajorInside(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = 4 * 1024 * 1024;
    const buf = Buffer.alloc(size + 64);
    let carry = 0;
    for (let pos = 0; ; pos += size) {
      const n = fs.readSync(fd, buf, carry, size, pos);
      if (!n) return 0;
      const m = /cublas64_(1[0-9])\.dll/i.exec(buf.toString('latin1', 0, carry + n));
      if (m) return Number(m[1]);
      buf.copy(buf, 0, carry + n - 32, carry + n); // keep the end: a name may cross two chunks
      carry = 32;
    }
  } catch { return 0; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function flavorOfFolder(dir, devices) {
  let files = [];
  try { files = withoutUnused(fs.readdirSync(dir), devices); } catch { return flavorOf([]); }
  const fl = flavorOf(files);
  const both = files.some((f) => /^cublas64_12\.dll$/i.test(f)) && files.some((f) => /^cublas64_13\.dll$/i.test(f));
  if (fl.kind === 'cuda' && both) {
    const major = cudaMajorInside(path.join(dir, 'ggml-cuda.dll'));
    if (major === 12 || major === 13) return { kind: 'cuda', major, label: `CUDA ${major} (NVIDIA)` };
  }
  return fl;
}

// Two kinds in one folder (a Vulkan zip unzipped over a CUDA one)? The files can't say which one
// works, but llama.cpp can: it only lists the cards it can really use ("Vulkan0", "CUDA0", "ROCm0").
// devices = gpu.js listDevices(). Not known, or nothing listed ─► judge by the files alone.
const FILE_OF = { cuda: /^(lib)?ggml-cuda\.(dll|so)|^(cublas|cudart)64_\d+\.dll$/i, hip: /^(lib)?ggml-hip\.(dll|so)/i, vulkan: /^(lib)?ggml-vulkan\.(dll|so)/i };
const ID_OF = { cuda: /^CUDA/, hip: /^ROCm/, vulkan: /^Vulkan/ };
function withoutUnused(files, devices) {
  const kinds = Object.keys(FILE_OF).filter((k) => files.some((f) => FILE_OF[k].test(f)));
  const used = kinds.filter((k) => (devices || []).some((d) => ID_OF[k].test(d.id)));
  if (kinds.length < 2 || !used.length) return files;
  return files.filter((f) => !kinds.some((k) => k !== used[0] && FILE_OF[k].test(f)));
}

// The kind of THIS llama-server. winget puts only a link in its Links folder, without the files
// next to it, so follow it. (winget always installs the Vulkan kind.)
function flavorOfExe(exe, devices) {
  let real = exe;
  try { real = fs.realpathSync(exe); } catch { /* gone: judge by its name */ }
  const fl = flavorOfFolder(path.dirname(real), devices);
  return fl.kind === 'cpu' && isWinget(exe) ? { kind: 'vulkan', label: 'Vulkan' } : fl;
}

// winget keeps its copy under …\WinGet\Packages\… and links it from …\WinGet\Links.
const isWinget = (exe) => /[\\/]WinGet[\\/](Packages|Links)[\\/]/i.test(String(exe || ''));

// Does something else look after this llama.cpp? Returns the sentence to show, or ''.
//   Windows: winget      Linux: pacman (anything in /usr except /usr/local), or a build of your own
//   (llama.cpp's own downloads always have the libggml….so files next to llama-server)
function managedBy(exe, { linux = isLinux } = {}) {
  if (isWinget(exe)) return 'It was installed with winget: run "winget upgrade llama.cpp" in a terminal.';
  if (!linux || !exe || /\.exe$/i.test(exe)) return '';
  let real = exe;
  try { real = fs.realpathSync(exe); } catch { /* gone: judge by its name */ }
  if (/^\/usr\/(?!local\/)/.test(real)) return 'pacman installed it, so it updates with your system: run "sudo pacman -Syu" in a terminal.';
  let files = [];
  try { files = fs.readdirSync(path.dirname(real)); } catch { /* not readable */ }
  if (fs.existsSync(path.join(path.dirname(real), '..', 'CMakeCache.txt')) || !files.some((f) => /^libggml.*\.so/.test(f))) {
    return 'You built it yourself, so update it the way you built it (git pull, then build again).';
  }
  return '';
}

// ---------- Which download fits? ----------
// Release file names (from llama.cpp's release workflow):
//   llama-b7412-bin-win-cuda-13.5-x64.zip   +   cudart-llama-bin-win-cuda-13.5-x64.zip (the CUDA DLLs)
//   llama-b7412-bin-win-vulkan-x64.zip      llama-b7412-bin-win-cpu-x64.zip
// Returns [{ name, url, size }] (one or two files), or null when that build has none for you.
function assetsFor(release, flavor) {
  const list = (release?.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size || 0 }));
  const find = (re) => list.find((a) => re.test(a.name));
  // Linux: llama-b12939-bin-ubuntu-cuda-13.5-x64.tar.gz + cudart-llama-b12939-bin-ubuntu-cuda-13.5-x64.tar.gz
  if (flavor.os === 'linux') {
    const middle = { cuda: `cuda-${flavor.major}(\\.\\d+)*-`, vulkan: 'vulkan-', hip: 'rocm-[\\d.]+-', cpu: '' }[flavor.kind];
    const main = middle !== undefined && find(new RegExp(`^llama-b\\d+-bin-ubuntu-${middle}x64\\.tar\\.gz$`));
    if (!main) return null;
    const rt = flavor.kind === 'cuda' && list.find((a) => a.name === `cudart-${main.name}`);
    return rt ? [main, rt] : [main];
  }
  if (flavor.kind === 'cuda') {
    const main = find(new RegExp(`^llama-b\\d+-bin-win-cuda-${flavor.major}(\\.\\d+)*-x64\\.zip$`, 'i'));
    if (!main) return null;
    const ver = /cuda-([\d.]+)-x64/i.exec(main.name)[1];
    const rt = list.find((a) => a.name.toLowerCase() === `cudart-llama-bin-win-cuda-${ver}-x64.zip`);
    return rt ? [main, rt] : [main];
  }
  const re = {
    vulkan: /^llama-b\d+-bin-win-vulkan-x64\.zip$/i,
    hip: /^llama-b\d+-bin-win-(hip|rocm)\b.*\.zip$/i,
    sycl: /^llama-b\d+-bin-win-sycl-x64\.zip$/i,
    cpu: /^llama-b\d+-bin-win-cpu-x64\.zip$/i
  }[flavor.kind];
  const main = re && find(re);
  return main ? [main] : null;
}

// The newest build that is old enough and has your kind of zip.
// Also returns the very newest one, so we can say "newer ones exist but are too fresh".
function pickRelease(releases, { flavor, minAgeDays = 3, now = Date.now() } = {}) {
  const usable = (releases || [])
    .filter((r) => r && !r.draft && !r.prerelease && /^b\d+$/.test(r.tag_name || ''))
    .map((r) => ({ build: Number(r.tag_name.slice(1)), tag: r.tag_name, date: r.published_at || r.created_at || '', url: r.html_url || PAGE_URL, assets: assetsFor(r, flavor) }))
    .filter((r) => r.assets)
    .sort((a, b) => b.build - a.build);
  const cutoff = now - Math.max(0, Number(minAgeDays) || 0) * DAY;
  const pick = usable.find((r) => Date.parse(r.date) <= cutoff) || null;
  return { pick, freshest: usable[0] || null };
}

async function fetchPage(fetchFn, page) {
  const res = await fetchFn(page > 1 ? `${RELEASES_URL}&page=${page}` : RELEASES_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'angry-blob-cat' },
    signal: AbortSignal.timeout(20000)
  });
  if (res.status === 403 || res.status === 429) throw new Error('GitHub says "too many checks" right now. Try again in an hour.');
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return res.json();
}
// Pages until one release is old enough for the "N days old" rule (or MAX_PAGES).
async function fetchReleases(fetchFn = fetch, { minAgeDays = 0, now = Date.now() } = {}) {
  const cutoff = now - Math.max(0, Number(minAgeDays) || 0) * DAY;
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await fetchPage(fetchFn, page);
    if (!Array.isArray(list) || !list.length) break;
    all.push(...list);
    if (list.some((r) => Date.parse(r.published_at || r.created_at || '') <= cutoff) || list.length < 100) break;
  }
  return all;
}

const shortDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
const ageDays = (iso, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));

// ---------- 🔎 The check ----------
// Returns { ok, exe, folder, installed, flavor, latest, freshest, newer, winget, message }.
// llama-server's own answer, for when --version can't be read: GET /props ─► "build_info": "b10931-9f2e1a7c".
async function buildFromServer(url, fetchFn = fetch) {
  if (!url) return 0;
  try {
    const res = await fetchFn(`${String(url).replace(/\/+$/, '')}/props`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return 0;
    return parseBuild(String((await res.json()).build_info || ''));
  } catch { return 0; }
}

async function check({ exe, serverUrl = '', minAgeDays = 3, fetchFn, run, devices = null, now = Date.now() } = {}) {
  if (!exe) return { ok: false, message: 'llama-server was not found, so there is nothing to compare.' };
  const folder = path.dirname(exe);
  const flavor = flavorOfExe(exe, devices);
  const info = await installedInfo(exe, run);
  const installed = info.build || await buildFromServer(serverUrl, fetchFn);
  const line = info.line;
  const managed = managedBy(exe);
  const winget = !!managed; // the window hides its Update button when this is true
  // 🐧 pacman or your own build: GitHub's downloads don't apply, so don't even ask.
  if (managed && isLinux) return { ok: true, exe, folder, installed, flavor, winget, latest: null, freshest: null, newer: false, checkedAt: new Date(now).toISOString(), message: `You have ${installed ? `b${installed}` : line || 'llama.cpp'}. ${managed}` };
  let releases;
  try { releases = await fetchReleases(fetchFn, { minAgeDays, now }); } catch (err) {
    return { ok: false, exe, folder, installed, flavor, winget, message: `Could not check for updates: ${err.message}` };
  }
  const { pick, freshest } = pickRelease(releases, { flavor, minAgeDays, now });
  const newer = !!(pick && installed && pick.build > installed);
  const base = { ok: true, exe, folder, installed, flavor, winget, latest: pick, freshest, newer, checkedAt: new Date(now).toISOString() };
  const yours = installed ? `b${installed}` : 'an unknown build';
  const unread = !installed && line ? ` (llama-server says "${line}")` : '';
  if (!pick) return { ...base, message: `You have ${yours}${unread}. No ${flavor.label} build is ${minAgeDays}+ days old in the last ${MAX_PAGES * 100} releases.` };
  if (!installed) return { ...base, newer: true, message: `Could not read your build number${line ? ` (it says "${line}")` : ''}. The newest ${minAgeDays}+ day old build is ${pick.tag} (${shortDate(pick.date)}).` };
  if (!newer) {
    const fresher = freshest && freshest.build > installed ? ` Newer builds exist (${freshest.tag}, ${ageDays(freshest.date, now)} days old) but are newer than your ${minAgeDays}-day rule.` : '';
    return { ...base, message: `✅ You have ${yours}, up to date.${fresher}` };
  }
  const how = managed ? ` ${managed}` : '';
  return { ...base, message: `🔄 ${pick.tag} is out (${shortDate(pick.date)}, ${ageDays(pick.date, now)} days old). You have ${yours}.${how}` };
}

// ---------- 💾 Backup bookkeeping ----------
const backupRoot = (folder) => path.join(folder, '_backup');
function readBackup(folder) {
  try {
    const dirs = fs.readdirSync(backupRoot(folder)).filter((d) => fs.existsSync(path.join(backupRoot(folder), d, 'backup.json')));
    if (!dirs.length) return null;
    const dir = path.join(backupRoot(folder), dirs.sort().pop());
    return { dir, ...JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8')) };
  } catch { return null; }
}

// Every file under dir, as paths relative to it ("llama-server.exe", "sub\\x.dll").
function listFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...listFiles(dir, r)); else out.push(r);
  }
  return out;
}

// Windows keeps a file locked for a moment after its program ends: try a few times.
async function copyWithRetry(from, to, tries = 12) {
  for (let i = 0; ; i++) {
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      return;
    } catch (err) {
      if (i >= tries - 1 || !['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw err;
      await sleep(500);
    }
  }
}

// The zip's files may sit in one top folder ("llama-b7412-bin-win-…\llama-server.exe"): use that folder.
function newFilesRoot(dir) {
  if (fs.existsSync(path.join(dir, 'llama-server.exe')) || fs.existsSync(path.join(dir, 'llama-server'))) return dir;
  const subs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
  for (const s of subs) {
    const p = path.join(dir, s.name);
    if (fs.existsSync(path.join(p, 'llama-server.exe')) || fs.existsSync(path.join(p, 'llama-server'))) return p;
  }
  return '';
}

// Windows 10+ has tar.exe, which also opens .zip files (the same trick the Piper voice install uses).
function extractZip(zip, dest) {
  if (/\.tar\.gz$/.test(zip)) {
    return new Promise((resolve, reject) =>
      execFile('tar', ['-xzf', zip, '-C', dest], { timeout: 5 * 60 * 1000 }, (err) => (err ? reject(new Error(`Could not unpack ${path.basename(zip)}: ${err.message}`)) : resolve())));
  }
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'unzip';
  const args = process.platform === 'win32' ? ['-xf', zip, '-C', dest] : ['-o', '-q', zip, '-d', dest];
  return new Promise((resolve, reject) =>
    execFile(tar, args, { windowsHide: true, timeout: 5 * 60 * 1000 }, (err) => (err ? reject(new Error(`Could not unzip ${path.basename(zip)}: ${err.message}`)) : resolve())));
}

async function download(asset, file, fetchFn, onProgress) {
  const res = await fetchFn(asset.url, { headers: { 'User-Agent': 'angry-blob-cat' } });
  if (!res.ok) throw new Error(`Download of ${asset.name} failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get('content-length')) || asset.size || 0;
  const out = fs.createWriteStream(file);
  let got = 0;
  let last = -1;
  try {
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      got += chunk.length;
      const pct = total ? Math.floor((got / total) * 100) : 0;
      if (pct !== last) { last = pct; onProgress(asset.name, pct); }
    }
  } finally {
    await new Promise((resolve) => out.end(resolve));
  }
}

// ---------- ⬆️ The update ----------
// opts: { exe, latest (from check), installed, stopServers(), startServers(), fetchFn, extract, onProgress(text) }
// Returns { ok, from, to, message }.
let busy = null;
function update(opts) {
  if (!busy) busy = doUpdate(opts).finally(() => { busy = null; });
  return busy;
}
const isBusy = () => !!busy;

async function doUpdate({ exe, latest, installed = 0, stopServers = async () => {}, startServers = async () => {},
  fetchFn = fetch, extract = extractZip, run, onProgress = () => {}, serverUrl = '', serverWaits = 45, waitMs = 2000 }) {
  if (!exe || !fs.existsSync(exe)) throw new Error('llama-server was not found.');
  if (isWinget(exe)) throw new Error('This llama.cpp was installed with winget. Run "winget upgrade llama.cpp" in a terminal instead.');
  if (managedBy(exe)) throw new Error(`Not updated. ${managedBy(exe)}`);
  if (!latest?.assets?.length) throw new Error('No download was picked. Click "Check now" first.');
  const folder = path.dirname(exe);
  const exeName = path.basename(exe);
  const work = path.join(folder, '_update');
  fs.rmSync(work, { recursive: true, force: true });
  const unpacked = path.join(work, 'new');
  fs.mkdirSync(unpacked, { recursive: true }); // also tells us early if the folder is read-only

  // 1. Download and unzip next to the old files (nothing is replaced yet).
  for (const a of latest.assets) {
    const file = path.join(work, a.name);
    await download(a, file, fetchFn, (name, pct) => onProgress(`📥 Downloading ${name}: ${pct}%`));
    onProgress(`📦 Unzipping ${a.name}…`);
    await extract(file, unpacked);
  }
  const root = newFilesRoot(unpacked);
  if (!root) throw new Error('The download has no llama-server in it. Nothing was changed.');
  const files = listFiles(root);

  // 2. Stop llama-server, so Windows lets us replace its files.
  onProgress('⏹️ Stopping llama-server…');
  await stopServers();

  // 3. Back up what gets replaced (only the newest backup is kept), then copy.
  const from = installed;
  fs.rmSync(backupRoot(folder), { recursive: true, force: true });
  const bdir = path.join(backupRoot(folder), `b${from || 'old'}`);
  fs.mkdirSync(bdir, { recursive: true });
  const replaced = files.filter((f) => fs.existsSync(path.join(folder, f)));
  const added = files.filter((f) => !replaced.includes(f));
  onProgress(`💾 Backing up ${replaced.length} files…`);
  for (const f of replaced) await copyWithRetry(path.join(folder, f), path.join(bdir, f));
  fs.writeFileSync(path.join(bdir, 'backup.json'), JSON.stringify({ from, to: latest.build, date: new Date().toISOString(), replaced, added }, null, 2));

  onProgress(`🔄 Installing ${latest.tag}…`);
  try {
    for (const f of files) await copyWithRetry(path.join(root, f), path.join(folder, f));
  } catch (err) {
    await restoreFiles(folder, bdir, replaced, added);
    await startServers();
    throw new Error(`Could not replace the files (${err.message}). Your old llama.cpp is back.`);
  }
  fs.rmSync(work, { recursive: true, force: true });

  // 4. Make sure the new one runs, then start it again.
  onProgress('🔎 Checking the new llama-server…');
  const now = await installedBuild(path.join(folder, exeName), run);
  if (latest.build && now && now !== latest.build) {
    await restoreFiles(folder, bdir, replaced, added);
    await startServers();
    throw new Error(`The new llama-server reports b${now}, not ${latest.tag}. Your old llama.cpp is back.`);
  }
  onProgress('▶️ Starting llama-server…');
  await startServers();
  let to = now;
  if (!to) {
    // --version printed nothing we can read: ask the running server instead (it answers once it has started).
    onProgress('🔎 Waiting for the new llama-server to answer…');
    for (let i = 0; i < serverWaits && !to; i++) {
      to = await buildFromServer(serverUrl, fetchFn);
      if (!to) await sleep(waitMs);
    }
  }
  if (!to) {
    await stopServers();
    await restoreFiles(folder, bdir, replaced, added);
    await startServers();
    throw new Error('The new llama-server did not start (missing DLL?). Your old llama.cpp is back.');
  }
  return { ok: true, from, to, message: `✅ Updated llama.cpp ${from ? `b${from}` : ''} → b${to}. "Undo last update" puts the old one back.` };
}

async function restoreFiles(folder, bdir, replaced, added) {
  for (const f of added) { try { fs.rmSync(path.join(folder, f), { force: true }); } catch { /* still locked: harmless extra file */ } }
  for (const f of replaced) await copyWithRetry(path.join(bdir, f), path.join(folder, f));
}

// ---------- ↩️ Undo ----------
async function rollback({ exe, stopServers = async () => {}, startServers = async () => {}, run } = {}) {
  if (!exe) throw new Error('llama-server was not found.');
  const folder = path.dirname(exe);
  const b = readBackup(folder);
  if (!b) throw new Error('There is no backup to go back to.');
  await stopServers();
  await restoreFiles(folder, b.dir, b.replaced || [], b.added || []);
  fs.rmSync(backupRoot(folder), { recursive: true, force: true });
  await startServers();
  const now = await installedBuild(exe, run);
  return { ok: true, to: now, message: `↩️ Back on llama.cpp ${now ? `b${now}` : 'the old build'}.` };
}

const backupInfo = (exe) => {
  if (!exe) return null;
  const b = readBackup(path.dirname(exe));
  return b ? { from: b.from, to: b.to, date: b.date } : null;
};

module.exports = {
  RELEASES_URL, PAGE_URL, parseBuild, installedBuild, flavorOf, flavorOfFolder, flavorOfExe, isWinget, managedBy, assetsFor, pickRelease,
  fetchReleases, check, cudaMajorInside, buildFromServer, update, isBusy, rollback, backupInfo, newFilesRoot, listFiles
};
