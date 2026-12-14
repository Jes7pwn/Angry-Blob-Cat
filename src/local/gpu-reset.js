// gpu-reset.js
// ------------------------------------------------------------
// 🛠️ Recover after the NVIDIA driver crashes.
//
//   Quick tip first: Win + Ctrl + Shift + B resets the graphics driver
//   (Windows built-in). Use this when that isn't enough.
//
//   resetNvidiaDriver()
//     app (you) ──► UAC pop-up ──► reset-nvidia-driver.ps1 (admin)
//                                   ├─ pnputil /restart-device <GPU>
//                                   │    (fallback: disable + enable)
//                                   └─ waits for nvidia-smi
//     app (you) ──► restarts your Local AI as you (not admin):
//                    llama.cpp ─► llama-server again (main.js)   Ollama ─► waits for :11434
//
//   copyToDesktop()  puts the .ps1 + a double-click .cmd on your Desktop,
//                    for when the app itself is frozen.
// ------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const isWin = process.platform === 'win32';

// In the installed app our files sit inside app.asar, which PowerShell can't
// read. package.json "asarUnpack" puts real copies in app.asar.unpacked.
const scriptPath = (name) => path.join(__dirname, name).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(file, args, timeout) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || stderr || '') }));
  });
}

// Exit codes from the .ps1 (see the bottom of that file).
const EXIT = {
  0: 'The NVIDIA driver was restarted.',
  1: 'Cancelled. Nothing was changed.',
  2: 'No NVIDIA graphics card was found in Device Manager. Nothing was changed.',
  3: 'Windows would not restart the graphics card. Restart the PC.',
  4: 'The driver was restarted, but Windows wants a reboot to finish.',
  5: 'Admin rights were not given (the Windows pop-up was closed or said No), so nothing was changed.'
};

// Stop Ollama and start it again as the normal user, then wait until it answers.
async function restartOllama(ollamaUrl = 'http://127.0.0.1:11434') {
  await run('taskkill', ['/IM', 'ollama app.exe', '/F'], 10000);
  await run('taskkill', ['/IM', 'ollama.exe', '/F'], 10000);
  await sleep(1500);
  const tray = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama app.exe');
  const [exe, args] = fs.existsSync(tray) ? [tray, []] : ['ollama', ['serve']];
  try {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* checked below */ }
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try {
      const r = await fetch(`${ollamaUrl.replace(/\/$/, '')}/api/version`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* not up yet */ }
  }
  return false;
}

// restartAi: optional function that restarts the Local AI and returns a sentence about it
// (main.js passes one that knows about llama.cpp). Without it, Ollama is restarted.
async function resetNvidiaDriver({ ollamaUrl, restartAi } = {}) {
  if (!isWin) throw new Error('Resetting the NVIDIA driver needs Windows.');
  const ps1 = scriptPath('reset-nvidia-driver.ps1');
  if (!fs.existsSync(ps1)) throw new Error(`The reset script is missing: ${ps1}`);
  const log = path.join(os.tmpdir(), `abc-gpu-reset-${Date.now()}.txt`);

  // The script asks Windows for admin itself (UAC pop-up), waits, and passes back its exit code.
  const { code } = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1,
    '-Yes', '-SkipOllama', '-LogPath', log], 120000);
  let details = '';
  try { details = fs.readFileSync(log, 'utf8').trim(); fs.unlinkSync(log); } catch { /* no log (cancelled early) */ }

  const result = { result: EXIT[code] || `The reset script stopped with code ${code}.`, details };
  if (code === 0 || code === 4) {
    result.ai = restartAi ? await restartAi() : (await restartOllama(ollamaUrl))
      ? 'Ollama restarted. Models will load on the GPU the next time they are used.'
      : 'Ollama did not come back within 30 seconds. Start it from the Start menu.';
  }
  return result;
}

// Copy the script + a double-click launcher to the Desktop.
// (main.js passes Electron's desktop path, which follows OneDrive moves.)
function copyToDesktop(desktop = path.join(os.homedir(), 'Desktop')) {
  for (const name of ['reset-nvidia-driver.ps1', 'reset-nvidia-driver.cmd']) {
    fs.copyFileSync(scriptPath(name), path.join(desktop, name));
  }
  return path.join(desktop, 'reset-nvidia-driver.cmd');
}

module.exports = { resetNvidiaDriver, restartOllama, copyToDesktop };
