// secrets.js
// ------------------------------------------------------------
// 🔐 The ONE place where keys, tokens and sign-ins are saved.
//
//   you paste a key ─► save('github-token.bin', key)
//                        │  Windows: locked with DPAPI (your Windows login)
//                        │  Linux:   locked with KWallet or GNOME Keyring
//                        ▼
//                      <app data>/github-token.bin   (unreadable without your login)
//
//   the app needs it ─► read('github-token.bin') ─► the key, in memory only
//
// The rule (AGENTS.md, checked by test/secrets.test.js):
//   - A secret never goes into settings.json, a log, a .txt/.json file or localStorage.
//   - No other file calls safeStorage. Use save() and read() from here.
//
// 🐧 Linux without a keyring has nothing to lock with. Then the file is plain text that only
// your user can open, Settings shows a warning, and it's locked by itself once a keyring exists.
// Windows always has DPAPI: if that ever fails, nothing is saved (an error, not plain text).
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
let electron = null;
try { electron = require('electron'); } catch { /* plain Node.js */ }

const fileOf = (name) => (path.isAbsolute(name) ? name : path.join(electron.app.getPath('userData'), name));
const isLocked = (buf) => /^v1[01]$/.test(buf.subarray(0, 3).toString('latin1')); // how Chromium marks locked data

// Can this PC lock things right now? (Only after the app's "ready" event.)
function strong() {
  try { return electron?.safeStorage?.isEncryptionAvailable() === true; } catch { return false; }
}

// Write everything to a side file first, then swap it in: a crash never leaves half a file.
function writeWhole(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
  try { fs.renameSync(`${file}.tmp`, file); } catch (err) { remove(`${file}.tmp`); throw err; }
}

function save(name, text) {
  const file = fileOf(name);
  if (!text) { remove(name); return; }
  if (strong()) { writeWhole(file, electron.safeStorage.encryptString(String(text))); return; }
  if (process.platform !== 'linux') throw new Error('Windows\' encryption isn\'t available right now, so the key was not saved. Restart the app and try again.');
  writeWhole(file, String(text));
}

// The secret, or '' (nothing saved, or it was locked by another PC or user).
function read(name) {
  let buf;
  try { buf = fs.readFileSync(fileOf(name)); } catch { return ''; }
  if (isLocked(buf)) {
    try { return strong() ? electron.safeStorage.decryptString(buf) : ''; } catch { return ''; }
  }
  // Plain text from a time without a keyring: lock it now if we can.
  const text = buf.toString('utf8');
  if (strong()) { try { save(name, text); } catch { /* next time */ } }
  return text;
}

const has = (name) => fs.existsSync(fileOf(name));

// Delete a file, writing zeros over it first (an SSD may still keep an old copy somewhere).
function remove(name) {
  const file = fileOf(name);
  try { fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size), { flag: 'r+' }); } catch { /* not there */ }
  try { fs.unlinkSync(file); } catch { /* not there */ }
}

// 📦 Older versions kept some secrets in readable files. Save the text here, check that it can be
// read back, and only then delete the old file.
function moveIn(oldFile, name, text) {
  save(name, text);
  if (read(name) !== text) throw new Error('the locked copy could not be read back');
  remove(oldFile);
}

// 🍪 Saved website sign-ins (cookies) are locked by a build switch (package.json → electronFuses),
// but that only covers cookies written from then on. Write each one again so old ones are locked too.
// → true when it's done, false when this window system has no cookie list (the Tauri preview).
async function relockCookies(ses) {
  const jar = ses?.cookies;
  if (typeof jar?.get !== 'function') return false;
  for (const c of await jar.get({})) {
    if (c.session) continue; // never written to disk
    const url = `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`;
    const { name, value, path: p, secure, httpOnly, sameSite, expirationDate } = c;
    try {
      await jar.set({ url, name, value, path: p, secure, httpOnly, sameSite, expirationDate, ...(c.hostOnly ? {} : { domain: c.domain }) });
    } catch { await jar.remove(url, name); } // can't be locked: better signed out than readable
  }
  await jar.flushStore();
  return true;
}

module.exports = { strong, save, read, has, remove, moveIn, writeWhole, relockCookies };
