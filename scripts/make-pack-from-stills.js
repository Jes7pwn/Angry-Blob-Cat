// scripts/make-pack-from-stills.js
// Turn a folder of still pictures (idle.png, angry.png, ...) into an animated
// character pack (looping .webp files + pack.json + avatar.png).
//   node scripts/make-pack-from-stills.js "<folder with pictures>" "<output folder>" ["Character name"]
const { animateFolder } = require('../src/pack-animate');

const [inDir, outDir, name] = process.argv.slice(2);
if (!inDir || !outDir) {
  console.log('Usage: node scripts/make-pack-from-stills.js <folder with pictures> <output folder> [name]');
  process.exit(1);
}
animateFolder(inDir, outDir, { name: name || 'My character', onProgress: (i, n, key) => console.log(`${i}/${n} ${key}`) })
  .then((r) => console.log(`Done: ${r.made.length} animations in ${r.out}${r.skipped.length ? ` (ignored: ${r.skipped.join(', ')})` : ''}`))
  .catch((e) => { console.error(e.message); process.exit(1); });
