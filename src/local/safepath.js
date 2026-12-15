// local/safepath.js
// ------------------------------------------------------------
// Keeps the assistant inside the folders you allowed.
//
// The model sends paths like "Projects/ideas.md". A sneaky path like
// "../../Windows/System32/x" tries to climb OUT of the folder. This
// helper turns the path into a full path and refuses it if it ends up
// outside the allowed folder (also through shortcuts/symlinks).
//
//   allowed:  C:\Users\you\Vault
//   "Notes/a.md"        -> C:\Users\you\Vault\Notes\a.md   ✅
//   "../secret.txt"     -> C:\Users\you\secret.txt          ❌ refused
//
// 🕳️ A new file inside a shortcut folder (a junction/symlink that points OUT):
//   Vault\link  ─► C:\Windows        "link/new.txt" looks inside, but would land in C:\Windows.
//   So for a path that doesn't exist yet, we check the real place of the
//   nearest folder above it that DOES exist.                         ❌ refused
//   (test/fence.test.js tries this and other ways out on every `npm test`.)
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// The real location of `p`, or of the nearest folder above it that exists
// (follows junctions/symlinks). Used to check paths that don't exist yet.
function realNearest(p) {
  let dir = path.resolve(p);
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return fs.realpathSync(dir);
}

// Turn `relPath` into a full path inside `root`, or throw.
// mustExist: also check the real location (follows symlinks).
function resolveInside(root, relPath = '', { mustExist = false } = {}) {
  const rootFull = path.resolve(root);
  const target = path.resolve(rootFull, String(relPath).replace(/^[/\\]+/, ''));
  if (!isInside(rootFull, target)) throw new Error('That path is outside the allowed folder.');
  if (mustExist || fs.existsSync(target)) {
    const real = fs.realpathSync(target);
    if (!isInside(fs.realpathSync(rootFull), real)) throw new Error('That path is outside the allowed folder.');
  } else if (fs.existsSync(rootFull) && !isInside(fs.realpathSync(rootFull), realNearest(target))) {
    // Not there yet: the nearest existing folder above it must really be inside too.
    throw new Error('That path is outside the allowed folder.');
  }
  return target;
}

module.exports = { resolveInside, isInside, realNearest };
