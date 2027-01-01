// 🔄 llama.cpp update check: build numbers, which zip fits, the "N days old" rule,
// and the update itself (backup, copy, undo, roll back on a bad build). No network:
// GitHub, the download and the unzip are fakes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const up = require('../src/local/llama-update');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-23T12:00:00Z');
const daysAgo = (n) => new Date(NOW - n * DAY).toISOString();

// The fingerprint of the pretend download (fakeFetch answers 'zip' for every file).
const ZIP_SHA = `sha256:${require('crypto').createHash('sha256').update('zip').digest('hex')}`;

// A GitHub release with the usual Windows files.
function release(build, ageDays, extra = {}) {
  const names = [`llama-b${build}-bin-win-cuda-12.4-x64.zip`, `llama-b${build}-bin-win-cuda-13.5-x64.zip`,
    'cudart-llama-bin-win-cuda-12.4-x64.zip', 'cudart-llama-bin-win-cuda-13.5-x64.zip',
    `llama-b${build}-bin-win-vulkan-x64.zip`, `llama-b${build}-bin-win-cpu-x64.zip`, `llama-b${build}-bin-ubuntu-x64.tar.gz`];
  return { tag_name: `b${build}`, published_at: daysAgo(ageDays), html_url: `https://example/b${build}`, draft: false, prerelease: false,
    assets: names.map((n) => ({ name: n, browser_download_url: `https://dl/${n}`, size: 10, digest: ZIP_SHA })), ...extra };
}
const CUDA13 = { kind: 'cuda', major: 13, label: 'CUDA 13 (NVIDIA)' };

test('reads the build number from llama-server --version', () => {
  assert.strictEqual(up.parseBuild('ggml_cuda_init: found 1 CUDA devices\nversion: 7412 (3e4bb4c1)\nbuilt with MSVC'), 7412);
  assert.strictEqual(up.parseBuild('llama.cpp b10897'), 10897);
  assert.strictEqual(up.parseBuild('nothing here'), 0);
  // The format of December 2026 builds (seen in David's llama-common.dll): "version: %s (build %d, commit %s)".
  assert.strictEqual(up.parseBuild('version: 1.4.0 (build 10931, commit 9f2e1a7c)'), 10931);
  assert.strictEqual(up.parseBuild('version: 2026.12.21 (build 10931, commit 9f2e1a7c)'), 10931);
});

test('knows which kind of llama.cpp is in the folder', () => {
  // David's D:\llama.cpp (checked 2026-12-16): CUDA 13 DLLs.
  assert.deepStrictEqual(up.flavorOf(['cublas64_13.dll', 'cudart64_13.dll', 'ggml-cuda.dll', 'llama-server.exe']), CUDA13);
  assert.strictEqual(up.flavorOf(['ggml-cuda.dll', 'cublas64_12.dll']).major, 12);
  assert.strictEqual(up.flavorOf(['ggml-vulkan.dll']).kind, 'vulkan');
  assert.strictEqual(up.flavorOf(['llama-server.exe', 'ggml-cpu-zen4.dll']).kind, 'cpu');
});

test('spots a winget install', () => {
  assert.ok(up.isWinget('C:\\Users\\D\\AppData\\Local\\Microsoft\\WinGet\\Links\\llama-server.exe'));
  assert.ok(!up.isWinget('D:\\llama.cpp\\llama-server.exe'));
});

test('picks the matching zip plus its CUDA DLLs', () => {
  const a = up.assetsFor(release(7460, 5), CUDA13).map((x) => x.name);
  assert.deepStrictEqual(a, ['llama-b7460-bin-win-cuda-13.5-x64.zip', 'cudart-llama-bin-win-cuda-13.5-x64.zip']);
  assert.deepStrictEqual(up.assetsFor(release(7460, 5), { kind: 'vulkan' }).map((x) => x.name), ['llama-b7460-bin-win-vulkan-x64.zip']);
  assert.strictEqual(up.assetsFor({ assets: [] }, CUDA13), null);
});

test('skips builds newer than the "N days old" rule, drafts and pre-releases', () => {
  const rels = [release(7480, 0), release(7470, 1), release(7465, 2, { prerelease: true }), release(7460, 4), release(7450, 9)];
  const { pick, freshest } = up.pickRelease(rels, { flavor: CUDA13, minAgeDays: 3, now: NOW });
  assert.strictEqual(pick.build, 7460);
  assert.strictEqual(freshest.build, 7480);
  assert.strictEqual(up.pickRelease(rels, { flavor: CUDA13, minAgeDays: 0, now: NOW }).pick.build, 7480);
});

// A pretend llama.cpp folder with a pretend llama-server (its "version" lives in a text file).
function fakeInstall(build) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llama-upd-'));
  const exe = path.join(dir, 'llama-server.exe');
  fs.writeFileSync(exe, `version: ${build} (old)`);
  fs.writeFileSync(path.join(dir, 'ggml-cuda.dll'), 'old cuda');
  fs.writeFileSync(path.join(dir, 'cublas64_13.dll'), 'old cublas');
  fs.writeFileSync(path.join(dir, 'my-notes.txt'), 'keep me');
  return { dir, exe };
}
const run = async (exe) => fs.readFileSync(exe, 'utf8'); // "llama-server --version"
const fakeFetch = (releases) => async (url) => {
  if (url === up.RELEASES_URL) return { ok: true, status: 200, json: async () => releases };
  if (url.startsWith(up.RELEASES_URL)) return { ok: true, status: 200, json: async () => [] };
  return { ok: true, status: 200, headers: { get: () => '4' }, body: [Buffer.from('zip')] };
};
// "Unzip": the main zip holds llama-server + ggml-cuda + a brand-new DLL; cudart holds cublas.
const fakeExtract = (build, reportBuild = build) => async (zip, dest) => {
  if (/cudart/.test(zip)) { fs.writeFileSync(path.join(dest, 'cublas64_13.dll'), 'new cublas'); return; }
  fs.writeFileSync(path.join(dest, 'llama-server.exe'), `version: ${reportBuild} (new)`);
  fs.writeFileSync(path.join(dest, 'ggml-cuda.dll'), 'new cuda');
  fs.writeFileSync(path.join(dest, 'ggml-new.dll'), 'brand new');
};

test('check says what is out and what you have', async () => {
  const { exe } = fakeInstall(7412);
  const r = await up.check({ exe, minAgeDays: 3, fetchFn: fakeFetch([release(7480, 0), release(7460, 4)]), run, now: NOW });
  assert.ok(r.ok && r.newer);
  assert.strictEqual(r.installed, 7412);
  assert.strictEqual(r.latest.build, 7460);
  assert.match(r.message, /b7460 is out .*You have b7412/);
  const same = await up.check({ exe, minAgeDays: 3, fetchFn: fakeFetch([release(7480, 0), release(7412, 8)]), run, now: NOW });
  assert.ok(!same.newer);
  assert.match(same.message, /up to date\. Newer builds exist \(b7480, 0 days old\)/);
});

test('a GitHub error is a message, not a crash', async () => {
  const { exe } = fakeInstall(7412);
  const r = await up.check({ exe, fetchFn: async () => ({ ok: false, status: 403 }), run, now: NOW });
  assert.ok(!r.ok);
  assert.match(r.message, /too many checks/);
});

test('update backs up, replaces, restarts, and undo puts the old files back', async () => {
  const { dir, exe } = fakeInstall(7412);
  const latest = up.pickRelease([release(7460, 4)], { flavor: CUDA13, now: NOW }).pick;
  const calls = [];
  const r = await up.update({ exe, latest, installed: 7412, fetchFn: fakeFetch([]), extract: fakeExtract(7460), run,
    stopServers: async () => calls.push('stop'), startServers: async () => calls.push('start') });
  assert.ok(r.ok);
  assert.strictEqual(r.to, 7460);
  assert.deepStrictEqual(calls, ['stop', 'start']);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ggml-cuda.dll'), 'utf8'), 'new cuda');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'cublas64_13.dll'), 'utf8'), 'new cublas');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'my-notes.txt'), 'utf8'), 'keep me');
  assert.ok(!fs.existsSync(path.join(dir, '_update')), 'the download folder is cleaned up');
  assert.deepStrictEqual(up.backupInfo(exe).from, 7412);

  const back = await up.rollback({ exe, run });
  assert.strictEqual(back.to, 7412);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ggml-cuda.dll'), 'utf8'), 'old cuda');
  assert.ok(!fs.existsSync(path.join(dir, 'ggml-new.dll')), 'files the update added are removed');
  assert.strictEqual(up.backupInfo(exe), null);
});

test('a build that reports the wrong version is rolled back by itself', async () => {
  const { dir, exe } = fakeInstall(7412);
  const latest = up.pickRelease([release(7460, 4)], { flavor: CUDA13, now: NOW }).pick;
  await assert.rejects(up.update({ exe, latest, installed: 7412, fetchFn: fakeFetch([]), extract: fakeExtract(7460, 9999), run }),
    /reports b9999, not b7460\. Your old llama\.cpp is back/);
  assert.strictEqual(fs.readFileSync(exe, 'utf8'), 'version: 7412 (old)');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ggml-cuda.dll'), 'utf8'), 'old cuda');
  assert.ok(!fs.existsSync(path.join(dir, 'ggml-new.dll')));
});

test('a download without llama-server changes nothing', async () => {
  const { dir, exe } = fakeInstall(7412);
  const latest = up.pickRelease([release(7460, 4)], { flavor: CUDA13, now: NOW }).pick;
  let stopped = false;
  await assert.rejects(up.update({ exe, latest, fetchFn: fakeFetch([]), extract: async () => {}, run, stopServers: async () => { stopped = true; } }),
    /no llama-server in it/);
  assert.ok(!stopped, 'llama-server keeps running');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ggml-cuda.dll'), 'utf8'), 'old cuda');
});

test('a download with a wrong or missing fingerprint changes nothing', async () => {
  for (const [digest, says] of [[`sha256:${'0'.repeat(64)}`, /doesn't match/], [null, /Check now/]]) {
    const { dir, exe } = fakeInstall(7412);
    const rel = release(7460, 4);
    for (const a of rel.assets) a.digest = digest;
    const latest = up.pickRelease([rel], { flavor: CUDA13, now: NOW }).pick;
    const did = [];
    await assert.rejects(up.update({ exe, latest, installed: 7412, fetchFn: fakeFetch([]), run,
      extract: async () => did.push('unzip'), stopServers: async () => did.push('stop') }), says);
    assert.deepStrictEqual(did, [], 'not unzipped, and llama-server keeps running');
    assert.strictEqual(fs.readFileSync(exe, 'utf8'), 'version: 7412 (old)');
  }
});

test('a winget install is never touched', async () => {
  const links = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'llama-wg-')), 'WinGet', 'Links');
  fs.mkdirSync(links, { recursive: true });
  const exe = path.join(links, 'llama-server.exe');
  fs.writeFileSync(exe, 'version: 7412');
  await assert.rejects(up.update({ exe, latest: { assets: [{}] } }), /winget upgrade llama\.cpp/);
});

test('reads more pages when the first 100 builds are all too new', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => release(8000 - i, 1)); // a busy day: 100 builds, all 1 day old
  const page2 = [release(7899, 4), release(7898, 5)];
  const asked = [];
  const fetchFn = async (url) => {
    asked.push(url);
    const list = url === up.RELEASES_URL ? page1 : /page=2$/.test(url) ? page2 : [];
    return { ok: true, status: 200, json: async () => list };
  };
  const rels = await up.fetchReleases(fetchFn, { minAgeDays: 3, now: NOW });
  assert.strictEqual(asked.length, 2, 'stops once a page has an old enough build');
  assert.strictEqual(up.pickRelease(rels, { flavor: CUDA13, minAgeDays: 3, now: NOW }).pick.build, 7899);
});

test('with CUDA 12 and 13 DLLs side by side, ggml-cuda.dll decides', () => {
  // David's folder (2026-12-23): a CUDA 12.4 zip unzipped over a CUDA 13 one.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llama-mix-'));
  for (const f of ['cublas64_12.dll', 'cublas64_13.dll', 'cudart64_12.dll', 'cudart64_13.dll']) fs.writeFileSync(path.join(dir, f), 'x');
  const pad = Buffer.alloc(4 * 1024 * 1024 - 5, 0); // the name crosses the 4 MB read boundary
  fs.writeFileSync(path.join(dir, 'ggml-cuda.dll'), Buffer.concat([pad, Buffer.from('cublas64_13.dll\0cudart64_13.dll')]));
  assert.strictEqual(up.flavorOfFolder(dir).major, 13);
  fs.writeFileSync(path.join(dir, 'ggml-cuda.dll'), Buffer.from('MZ....cublas64_12.dll'));
  assert.strictEqual(up.flavorOfFolder(dir).major, 12);
});

test('an unreadable version says what llama-server printed', async () => {
  const { exe } = fakeInstall(7412);
  fs.writeFileSync(exe, 'version: dev (commit 9f2e1a7c)');
  const r = await up.check({ exe, minAgeDays: 3, fetchFn: fakeFetch([release(7460, 4)]), run, now: NOW });
  assert.match(r.message, /Could not read your build number \(it says "version: dev \(commit 9f2e1a7c\)"\)/);
});

test('falls back to the running llama-server when --version says nothing useful', async () => {
  const { exe } = fakeInstall(7412);
  fs.writeFileSync(exe, '');
  const fetchFn = async (url) => (url.endsWith('/props')
    ? { ok: true, status: 200, json: async () => ({ build_info: 'b7412-3e4bb4c1' }) }
    : fakeFetch([release(7460, 4)])(url));
  const r = await up.check({ exe, serverUrl: 'http://127.0.0.1:9931', minAgeDays: 3, fetchFn, run, now: NOW });
  assert.strictEqual(r.installed, 7412);
  assert.ok(r.newer);
});

test('update checks the running server when --version is unreadable, and rolls back if it never answers', async () => {
  const { dir, exe } = fakeInstall(7412);
  const latest = up.pickRelease([release(7460, 4)], { flavor: CUDA13, now: NOW }).pick;
  const silent = async () => ''; // --version says nothing
  let up7460 = true;
  const fetchFn = async (url) => (url.endsWith('/props')
    ? { ok: up7460, status: up7460 ? 200 : 503, json: async () => ({ build_info: 'b7460-abc' }) }
    : fakeFetch([])(url));
  const r = await up.update({ exe, latest, installed: 7412, fetchFn, extract: fakeExtract(7460), run: silent, serverUrl: 'http://x', waitMs: 1 });
  assert.strictEqual(r.to, 7460);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'ggml-cuda.dll'), 'utf8'), 'new cuda');

  const second = fakeInstall(7412);
  up7460 = false;
  await assert.rejects(up.update({ exe: second.exe, latest, installed: 7412, fetchFn, extract: fakeExtract(7460), run: silent, serverUrl: 'http://x', serverWaits: 3, waitMs: 1 }),
    /did not start .*old llama\.cpp is back/);
  assert.strictEqual(fs.readFileSync(path.join(second.dir, 'ggml-cuda.dll'), 'utf8'), 'old cuda');
});
