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
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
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
  }
  return target;
}

module.exports = { resolveInside, isInside };
