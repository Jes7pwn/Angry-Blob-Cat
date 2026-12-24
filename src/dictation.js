// dictation.js
// ------------------------------------------------------------
// Turns on Windows' own dictation (the same as pressing Win+H).
//
//   🎤 click ─► chat box gets focus ─► we "press" Win+H for you
//            ─► Windows listens and types your words into the box
//
// Electron can't press the Windows key by itself, so we ask
// PowerShell to do it with a tiny bit of Windows code (keybd_event).
// The command is sent "encoded" (base64) so no quotes can get mixed up.
// ------------------------------------------------------------

const { execFile } = require('child_process');

const SCRIPT = `
Add-Type -Namespace AngryBlob -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, int flags, int extra);'
[AngryBlob.Keys]::keybd_event(0x5B, 0, 0, 0)   # Windows key down
[AngryBlob.Keys]::keybd_event(0x48, 0, 0, 0)   # H down
[AngryBlob.Keys]::keybd_event(0x48, 0, 2, 0)   # H up
[AngryBlob.Keys]::keybd_event(0x5B, 0, 2, 0)   # Windows key up
`;

function pressWinH() {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('Windows dictation only works on Windows. Pick Whisper in Settings → Sound → Voice input.'));
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 15000 },
      (err) => (err ? reject(new Error('Couldn\'t start Windows dictation. Press Win+H yourself.')) : resolve()));
  });
}

module.exports = { pressWinH };
