// updater.js
// ------------------------------------------------------------
// Checks GitHub Releases for a newer version and installs it.
//
//   on start + every 4 hours
//        |
//        v
//   ask GitHub: "what's the newest version?"   (reads latest.yml on the Release)
//        |
//        +-- same as mine  -> "You're up to date"
//        |
//        +-- newer         -> download it quietly in the background
//                                 |
//                                 v
//                         show "Update now" button
//                                 |
//                       you click it -> app closes, installs, reopens
//                       (Linux package: asks for your password, then pacman installs it)
//
// Uses the "electron-updater" package. Where to look is set in
// package.json under "build" -> "publish".
// Only works in the installed version, not with "npm start".
// ------------------------------------------------------------

const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

const CHECK_EVERY = 4 * 60 * 60 * 1000; // 4 hours, in milliseconds

let send = () => {};             // function that tells the windows what's happening
let current = { state: 'idle' }; // the latest status, so Settings can show it when opened

function report(status) {
  current = status;
  send(status);
}

function init(sendStatus) {
  send = sendStatus;
  autoUpdater.autoDownload = true;          // download as soon as an update is found
  // If you quit without clicking, install then. Not for the Linux package: pacman needs your
  // password, and a password box right after "Quit" would be a nasty surprise.
  autoUpdater.autoInstallOnAppQuit = process.platform !== 'linux' || !!process.env.APPIMAGE;

  autoUpdater.on('checking-for-update', () => report({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => report({ state: 'none' }));
  autoUpdater.on('update-available', (info) => report({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) =>
    report({ state: 'downloading', version: current.version, percent: Math.round(p.percent) })
  );
  autoUpdater.on('update-downloaded', (info) => report({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => report({ state: 'error', message: friendly(err) }));

  if (app.isPackaged) {
    setTimeout(check, 10 * 1000); // first check 10 seconds after start
    setInterval(check, CHECK_EVERY);
  }
}

function friendly(err) {
  const msg = String(err?.message || err);
  if (/404|not found/i.test(msg)) return 'No releases found yet (or the repo is private).';
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|net::/i.test(msg)) return 'Couldn\'t reach GitHub. Check your internet.';
  return msg.split('\n')[0];
}

async function check() {
  if (!app.isPackaged) {
    report({ state: 'dev', message: 'Updates only work in the installed version.' });
    return current;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    report({ state: 'error', message: friendly(err) });
  }
  return current;
}

// Close the app, run the new installer silently, and reopen.
function installNow() {
  if (current.state === 'ready') autoUpdater.quitAndInstall(true, true);
}

function status() {
  return { ...current, version: current.version, appVersion: app.getVersion() };
}

module.exports = { init, check, installNow, status };
