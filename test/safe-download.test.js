// 🔏 Downloaded programs are only used when their fingerprint (SHA-256) is right:
// src/local/safe-download.js, and how Piper and yt-dlp use it. No network.
// (llama.cpp's own cases are in llama-update.test.js.)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const safe = require('../src/local/safe-download');
const piper = require('../src/local/piper');
const music = require('../src/local/localmusic');

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'safe-dl-'));
const program = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux';

test('the right fingerprint: the file is there, with progress', async () => {
  const file = path.join(tmp(), 'tool.zip');
  const pct = [];
  await safe.download({ url: 'https://dl/tool.zip', file, name: 'tool.zip', sha256: `sha256:${sha('good').toUpperCase()}`,
    fetchFn: async () => new Response('good', { headers: { 'content-length': '4' } }), onProgress: (p) => pct.push(p) });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'good');
  assert.strictEqual(pct.at(-1), 100);
});

test('a wrong or missing fingerprint, or a broken download, leaves nothing behind', async () => {
  const dir = tmp();
  const file = path.join(dir, 'tool.zip');
  const go = (sha256, fetchFn) => safe.download({ url: 'https://dl/tool.zip', file, name: 'tool.zip', sha256, fetchFn });
  await assert.rejects(go(sha('good'), async () => new Response('evil')), (e) => e.mismatch && /doesn't match/.test(e.message));
  let asked = 0;
  for (const none of ['', null, undefined, 'sha512:abc', 'abc']) await assert.rejects(go(none, async () => { asked++; return new Response('x'); }), /no fingerprint/);
  assert.strictEqual(asked, 0, 'without a fingerprint nothing is even downloaded');
  await assert.rejects(go(sha('good'), async () => new Response('', { status: 404 })), /HTTP 404/);
  const cut = new ReadableStream({ start(c) { c.enqueue(Buffer.from('go')); setTimeout(() => c.error(new Error('connection lost')), 5); } });
  await assert.rejects(go(sha('good'), async () => new Response(cut)), /connection lost/);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('Piper: a swapped engine is never unpacked', async () => {
  const dir = tmp();
  piper.configure(dir);
  await assert.rejects(piper.install(() => {}, async () => new Response('not piper')), /doesn't match/);
  assert.strictEqual(piper.status({}).engine, false);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'piper', 'engine')), []);
});

test('yt-dlp: checked against its release\'s list; one more try when a new release came out in between', async () => {
  const setup = () => { const dir = tmp(); music.configure({ userData: dir }); return dir; };
  const fake = (sums, files) => {
    const n = { sums: 0, file: 0 };
    const fetchFn = async (url) => (url.endsWith('SHA2-256SUMS')
      ? new Response(`${sha('other')}  yt-dlp\n${sums[Math.min(n.sums++, sums.length - 1)]}  ${program}\n${sha('zip')}  ${program}.zip\n`)
      : new Response(files[Math.min(n.file++, files.length - 1)]));
    return { n, fetchFn };
  };
  setup();
  const ok = fake([sha('v2')], ['v2']);
  assert.strictEqual(fs.readFileSync(await music.ensureYtdlp(ok.fetchFn), 'utf8'), 'v2');
  setup();
  const race = fake([sha('v1'), sha('v2')], ['v2']);
  assert.strictEqual(fs.readFileSync(await music.ensureYtdlp(race.fetchFn), 'utf8'), 'v2');
  setup();
  const bad = fake([sha('v1')], ['evil']);
  await assert.rejects(music.ensureYtdlp(bad.fetchFn), /doesn't match/);
  assert.strictEqual(bad.n.file, 2);
  assert.strictEqual(music.hasYtdlp(), false);
  setup();
  await assert.rejects(music.ensureYtdlp(async () => new Response('a list without our file')), /no fingerprint/);
});
