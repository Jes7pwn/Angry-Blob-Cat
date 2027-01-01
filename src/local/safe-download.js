// local/safe-download.js
// ------------------------------------------------------------
// 🔏 Downloads a program and checks its fingerprint (SHA-256) before anyone may use it.
//
//   the publisher says: "this file's fingerprint is 4ecf26…"
//        │
//        ▼
//   download ─► file.part ─► work out the fingerprint while it streams in
//                                 │
//                    same ────────┴──────── different (or none known)
//                     │                        │
//                     ▼                        ▼
//              rename to file            delete it, stop with an error
//
// Where each fingerprint comes from:
//   llama.cpp  GitHub's release list ("digest")          src/local/llama-update.js
//   Piper      written in our code (its version is fixed) src/local/piper.js
//   yt-dlp     the SHA2-256SUMS file of its release       src/local/localmusic.js
//
// This catches damaged or swapped files. It can't help if the publisher's own account is hacked,
// because then the fingerprint is changed too.
// ------------------------------------------------------------

const fs = require('fs');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

// "sha256:ABC…" or "abc…" ─► 64 small letters/digits, or '' when it isn't a SHA-256.
function cleanSha256(text) {
  const m = /^(?:sha256:)?([0-9a-f]{64})$/i.exec(String(text || '').trim());
  return m ? m[1].toLowerCase() : '';
}

// onProgress(percent) is called when the whole number changes.
async function download({ url, file, name, sha256, size = 0, headers = {}, fetchFn = fetch, onProgress = () => {} }) {
  const want = cleanSha256(sha256);
  if (!want) throw new Error(`There is no fingerprint to check ${name} with, so it was not downloaded.`);
  const res = await fetchFn(url, { headers });
  if (!res.ok) throw new Error(`Download of ${name} failed (HTTP ${res.status}).`);
  const total = Number(res.headers?.get('content-length')) || size;
  const hash = crypto.createHash('sha256');
  let got = 0;
  let last = -1;
  const watch = new Transform({
    transform(chunk, _enc, next) {
      hash.update(chunk);
      got += chunk.length;
      const pct = total ? Math.floor((got / total) * 100) : 0;
      if (pct !== last) { last = pct; onProgress(pct); }
      next(null, chunk);
    }
  });
  const part = `${file}.part`;
  try {
    await pipeline(Readable.from(res.body), watch, fs.createWriteStream(part));
    if (hash.digest('hex') !== want) {
      throw Object.assign(new Error(`${name} doesn't match its publisher's fingerprint, so it was deleted and not used. Try again later.`), { mismatch: true });
    }
    fs.renameSync(part, file);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
}

module.exports = { download, cleanSha256 };
