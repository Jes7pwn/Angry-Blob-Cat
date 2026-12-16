// scripts/tauri-stage.js
// ------------------------------------------------------------
// 🦀 Gets the files ready for the Tauri preview installer (Stage 1 of the Rust plan).
//
//   build/tauri-stage/
//     app/    src/, assets/, package.json + the npm packages the app needs at run time
//     node/   node.exe (Windows) — the CI downloads it; locally this folder may stay empty
//     blank/  an empty page Tauri needs to build (every real window is opened by main.js)
//
//   node scripts/tauri-stage.js           full copy (what the installer needs)
//   node scripts/tauri-stage.js --empty   just the folders, so `cargo build` works while developing
//
// It leaves out the same big unused files as the Electron build (package.json → build.files).
// ------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const STAGE = path.join(ROOT, 'build', 'tauri-stage');
const APP = path.join(STAGE, 'app');

function reset(dir) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); }

// Things in node_modules the app never loads (same list as package.json build.files, plus source maps).
const DROP = [
  'onnxruntime-node',
  'onnxruntime-web/lib',
  'pdfjs-dist/build', 'pdfjs-dist/web', 'pdfjs-dist/image_decoders', 'pdfjs-dist/types',
  '@huggingface/transformers/src', '@huggingface/transformers/types',
  'three/src', 'three/build/three.cjs', 'three/build/three.tsl.js', 'three/build/three.webgpu.js', 'three/build/three.webgpu.nodes.js',
  'electron', 'electron-builder', '@tauri-apps'
];
function prune(nm) {
  for (const rel of DROP) fs.rmSync(path.join(nm, rel), { recursive: true, force: true });
  // transformers: only the one bundle the voice input uses
  const tdist = path.join(nm, '@huggingface/transformers/dist');
  if (fs.existsSync(tdist)) for (const f of fs.readdirSync(tdist)) if (f !== 'transformers.min.js') fs.rmSync(path.join(tdist, f), { recursive: true, force: true });
  // onnxruntime-web: only the wasm files the voice input loads
  const odist = path.join(nm, 'onnxruntime-web/dist');
  if (fs.existsSync(odist)) for (const f of fs.readdirSync(odist)) if (!f.startsWith('ort-wasm-simd-threaded.asyncify.')) fs.rmSync(path.join(odist, f), { recursive: true, force: true });
  // source maps nobody reads
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.map')) fs.rmSync(p, { force: true });
    }
  };
  walk(nm);
}

function main() {
  const empty = process.argv.includes('--empty');
  fs.mkdirSync(path.join(STAGE, 'blank'), { recursive: true });
  fs.writeFileSync(path.join(STAGE, 'blank', 'index.html'), '<!doctype html><title>Angry Blob Cat</title>');
  fs.mkdirSync(path.join(STAGE, 'node'), { recursive: true });
  if (empty) {
    fs.mkdirSync(APP, { recursive: true });
    fs.writeFileSync(path.join(APP, '.keep'), '');
    if (!fs.readdirSync(path.join(STAGE, 'node')).length) fs.writeFileSync(path.join(STAGE, 'node', '.keep'), '');
    console.log('Made the empty stage folders.');
    return;
  }
  reset(APP);
  for (const item of ['src', 'assets', 'package.json', 'package-lock.json']) fs.cpSync(path.join(ROOT, item), path.join(APP, item), { recursive: true });
  // Only the packages the app needs to run (no Electron, no build tools).
  execSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: APP, stdio: 'inherit' });
  prune(path.join(APP, 'node_modules'));
  fs.rmSync(path.join(APP, 'package-lock.json'), { force: true });
  console.log(`Staged the app in ${path.relative(ROOT, APP)}.`);
}

main();
