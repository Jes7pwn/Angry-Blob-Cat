// localmusic.js
// ------------------------------------------------------------
// 🎶 Your own music files on this PC (no internet needed).
//
//   Settings → Services → 🎶 My music → "Choose music folder…"
//
//   play "lofi"            ─► find songs whose folder or file name has "lofi"
//          │                  (Artist\Album\01 Song.mp3 → all three count)
//          ▼
//   now-playing.m3u8       ─► opens in your normal music player
//                             (Windows Media Player, VLC, foobar2000, ...)
//
//   download <link>        ─► yt-dlp saves the audio into <music folder>\Downloads
//                             (asks Yes/No first; yt-dlp.exe is fetched once from
//                             github.com/yt-dlp/yt-dlp the first time)
//
// The music folder is only READ (and Downloads is the only place written).
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const safe = require('./safe-download');

const AUDIO = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|webm|aiff?|alac)$/i;
const PLAYLIST = /\.(m3u8?|pls|wpl|xspf)$/i;
const MAX_FILES = 20000;
const MAX_DEPTH = 6;
const MAX_PLAY = 200;
const SHUFFLE_WORDS = /^(anything|everything|all|random|shuffle|any|some music|my music)$/i;

let getFolder = () => '';
let userData = null;
function configure(opts = {}) {
  if (opts.folder) getFolder = opts.folder;
  if (opts.userData) userData = opts.userData;
}

const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function folder() {
  const f = String(getFolder() || '').trim();
  if (!f) throw new Error('No music folder yet. Choose one in Settings → Services → 🎶 My music.');
  if (!fs.existsSync(f)) throw new Error(`The music folder "${f}" doesn't exist any more. Choose it again in Settings → Services → 🎶 My music.`);
  return f;
}

// ---------- Finding songs ----------

let cache = null; // { root, at, files: [{ full, rel, key }] }
const CACHE_MS = 5 * 60 * 1000;

function scan(root) {
  if (cache && cache.root === root && Date.now() - cache.at < CACHE_MS) return cache.files;
  const files = [];
  const walk = (dir, depth) => {
    if (depth > MAX_DEPTH || files.length >= MAX_FILES) return;
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (it.name.startsWith('.')) continue;
      const full = path.join(dir, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (AUDIO.test(it.name) || PLAYLIST.test(it.name)) {
        const rel = path.relative(root, full);
        files.push({ full, rel, key: norm(rel.replace(/\.[a-z0-9]+$/i, '')), playlist: PLAYLIST.test(it.name) });
      }
      if (files.length >= MAX_FILES) return;
    }
  };
  walk(root, 0);
  files.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
  cache = { root, at: Date.now(), files };
  return files;
}
function forget() { cache = null; }

// "queen bohemian" ─► every song whose path has both words. A playlist file
// whose name matches wins on its own.
function find(query, files) {
  const q = norm(query);
  const songs = files.filter((f) => !f.playlist);
  if (!q || SHUFFLE_WORDS.test(q)) return { songs: shuffle(songs.slice()).slice(0, MAX_PLAY), shuffled: true };
  const words = q.split(' ');
  const hit = (f) => words.every((w) => f.key.includes(w));
  const list = files.find((f) => f.playlist && norm(path.basename(f.rel, path.extname(f.rel))) === q) ||
    files.find((f) => f.playlist && hit(f));
  if (list) return { playlist: list };
  return { songs: songs.filter(hit).slice(0, MAX_PLAY) };
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Opens a file in your normal app (Electron's shell, or a stand-in in tests).
let openPath = async (p) => require('electron').shell.openPath(p);
function setOpener(fn) { openPath = fn; }

async function play({ query = '', shuffle: mix = false } = {}) {
  const root = folder();
  const files = scan(root);
  if (!files.some((f) => !f.playlist)) throw new Error(`There are no music files in ${root} (mp3, m4a, flac, wav, ogg, opus...).`);
  const found = find(query, files);
  if (found.playlist) {
    const err = await openPath(found.playlist.full);
    if (err) throw new Error(err);
    return `Playing your playlist "${path.basename(found.playlist.rel)}".`;
  }
  let songs = found.songs;
  if (!songs.length) {
    const tops = [...new Set(files.map((f) => f.rel.split(/[\\/]/)[0]))].slice(0, 15);
    throw new Error(`Nothing in your music folder matches "${query}". Some of what's there: ${tops.join(', ')}.`);
  }
  if (mix && !found.shuffled) songs = shuffle(songs.slice());
  const out = path.join(userData || root, 'local-music');
  fs.mkdirSync(out, { recursive: true });
  const list = path.join(out, 'now-playing.m3u8');
  fs.writeFileSync(list, `#EXTM3U\n${songs.map((s) => `#EXTINF:-1,${path.basename(s.rel, path.extname(s.rel))}\n${s.full}`).join('\n')}\n`);
  const err = await openPath(list);
  if (err) throw new Error(err);
  const names = songs.slice(0, 3).map((s) => path.basename(s.rel, path.extname(s.rel)));
  return `Playing ${songs.length} song${songs.length > 1 ? 's' : ''} from your music folder${found.shuffled || mix ? ' (shuffled)' : ''}: ${names.join(', ')}${songs.length > 3 ? ', …' : ''}.`;
}

// ---------- ⬇️ Downloads with yt-dlp ----------

const YTDLP_LATEST = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
const YTDLP_FILE = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux';
const UPDATE_DAYS = 14; // YouTube changes often; an old yt-dlp stops working

const ytdlpPath = () => path.join(userData || '.', 'yt-dlp', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const hasYtdlp = () => fs.existsSync(ytdlpPath());
const downloadsDir = () => path.join(folder(), 'Downloads');

function checkUrl(url) {
  const u = String(url || '').trim();
  let parsed;
  try { parsed = new URL(u); } catch { throw new Error('Give a full https:// link to the video or song.'); }
  if (parsed.protocol !== 'https:') throw new Error('Only https:// links can be downloaded.');
  return parsed.toString();
}

function run(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(ytdlpPath(), args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const why = String(stderr || '').split('\n').filter((l) => /ERROR/i.test(l)).pop() || err.message;
        reject(new Error(why.replace(/^ERROR:\s*/i, '').trim()));
      } else resolve(String(stdout));
    });
  });
}

// Get yt-dlp, checked against the list of fingerprints in the same release ("<sha256>  yt-dlp.exe").
// (Its own "-U" update checks that list by itself.)
async function getYtdlp(exe, fetchFn) {
  const res = await fetchFn(`${YTDLP_LATEST}SHA2-256SUMS`);
  if (!res.ok) throw new Error(`Couldn't get yt-dlp's fingerprint (HTTP ${res.status}).`);
  const line = (await res.text()).split(/\r?\n/).map((l) => l.trim().split(/\s+\*?/)).find((l) => l[1] === YTDLP_FILE);
  await safe.download({ url: YTDLP_LATEST + YTDLP_FILE, file: exe, name: 'yt-dlp', sha256: line?.[0], fetchFn });
}

let installing = null;
async function ensureYtdlp(fetchFn = fetch) {
  const exe = ytdlpPath();
  if (fs.existsSync(exe)) {
    const days = (Date.now() - fs.statSync(exe).mtimeMs) / 86400000;
    if (days > UPDATE_DAYS) {
      try { await run(['-U'], 120000); fs.utimesSync(exe, new Date(), new Date()); } catch { /* keep the old one */ }
    }
    return exe;
  }
  if (!installing) {
    installing = (async () => {
      fs.mkdirSync(path.dirname(exe), { recursive: true });
      try { await getYtdlp(exe, fetchFn); } catch (err) {
        if (!err.mismatch) throw err;
        await getYtdlp(exe, fetchFn); // a new release came out between the two downloads? Once more.
      }
      if (process.platform !== 'win32') fs.chmodSync(exe, 0o755);
      return exe;
    })().finally(() => { installing = null; });
  }
  return installing;
}

// The title, so the Yes/No box can show what will be saved.
async function title(url) {
  const out = await run(['--no-playlist', '--skip-download', '--no-warnings', '--print', '%(title)s', checkUrl(url)], 60000);
  return out.trim().split('\n')[0] || '';
}

const titles = new Map(); // link -> title, filled by precheck for the Yes/No box
async function downloadCheck({ url }) {
  checkUrl(url);
  folder();
  if (hasYtdlp()) {
    try { titles.set(String(url).trim(), await title(url)); } catch (err) { throw new Error(`Can't download that link: ${err.message}`); }
  }
}
function downloadPreview({ url }) {
  const t = titles.get(String(url).trim());
  let where = '';
  try { where = downloadsDir(); } catch { /* precheck already said */ }
  return `⬇️ Download the audio${t ? ` of "${t}"` : ''}?\n\n${String(url).trim()}\n\nSaved into: ${where}` +
    (hasYtdlp() ? '' : '\n\nFirst the app downloads yt-dlp (the free download tool, about 18 MB) from github.com/yt-dlp/yt-dlp.') +
    '\n\nOnly download music you have the right to keep.';
}
async function download({ url }) {
  const link = checkUrl(url);
  const dest = downloadsDir();
  fs.mkdirSync(dest, { recursive: true });
  await ensureYtdlp();
  // bestaudio as it comes (m4a when there is one), so ffmpeg isn't needed.
  const out = await run(['--no-playlist', '--no-warnings', '--no-progress', '-f', 'bestaudio[ext=m4a]/bestaudio',
    '-o', path.join(dest, '%(title).150B [%(id)s].%(ext)s'), '--print', 'after_move:filepath', link], 15 * 60 * 1000);
  const file = out.trim().split('\n').pop();
  forget();
  return `Saved "${path.basename(file || '')}" into ${dest}. Say "play ${path.basename(file || '', path.extname(file || '')).replace(/\s*\[[^\]]+\]$/, '')}" to hear it.`;
}

module.exports = { configure, setOpener, folder, scan, find, play, forget, norm, checkUrl, hasYtdlp, ytdlpPath, ensureYtdlp, title, downloadCheck, downloadPreview, download, downloadsDir };
