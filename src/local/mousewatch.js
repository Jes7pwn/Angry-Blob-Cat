// mousewatch.js
// ------------------------------------------------------------
// 🖱️ Tells cat cursor mode when you click or scroll, so the cat can swat, hold on and roll.
//
//   Windows ─ one hidden PowerShell that asks Windows for raw mouse input ─┐
//   Linux   ─ "xinput test-xi2" on the pointer only (if it's installed)   ─┼─► 'down' 'up' 'right' 'middle' 'wheel'
//
// It can only see the mouse: it never asks for the keyboard, and nothing is saved or sent anywhere.
// It listens beside other programs (raw input), so it can't slow down or block your mouse.
// It runs only while the cat is out, and stops by itself if the app is gone.
//
// 🐾 Paw pointer (Windows): the same helper can show a small paw instead of the arrow. Windows keeps
// that until someone puts the arrow back, so the helper always does that before it ends, and
// restoreArrow() does it again when the app starts after a crash.
// ------------------------------------------------------------
const { spawn, execFileSync } = require('child_process');

const SHARED = `
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint what, uint a, IntPtr b, uint c);
  public static void Arrow() { SystemParametersInfo(0x57, 0, IntPtr.Zero, 0); }`; // SPI_SETCURSORS: load the user's own pointers again
const WINDOWS = `
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
public class AbcMouse : NativeWindow {
  [StructLayout(LayoutKind.Sequential)] struct Device { public ushort Page; public ushort Usage; public uint Flags; public IntPtr Target; }
  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterRawInputDevices(Device[] list, uint count, uint size);
  [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint what, byte[] data, ref uint size, uint head);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadImage(IntPtr from, string file, uint kind, int w, int h, uint how);
  [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr cursor, uint which);
  ${SHARED}
  static byte[] data = new byte[256];
  static readonly int Head = 8 + 2 * IntPtr.Size;
  static TextWriter say;
  static void Say(string line) { say.WriteLine(line); say.Flush(); }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0xFF) {
      uint size = (uint)data.Length;
      uint got = GetRawInputData(m.LParam, 0x10000003, data, ref size, (uint)Head);
      if (got != uint.MaxValue && got >= Head + 8) {
        int f = BitConverter.ToUInt16(data, Head + 4);
        if ((f & 0x1) != 0) Say("down");
        if ((f & 0x10) != 0) Say("middle");
        if ((f & 0x4) != 0) Say("right");
        if ((f & 0x2) != 0) Say("up");
        if ((f & 0x400) != 0) Say(BitConverter.ToInt16(data, Head + 6) > 0 ? "wheel -1" : "wheel 1");
      }
    }
    base.WndProc(ref m);
  }
  static void Listen(TextReader orders) {
    string line;
    while ((line = orders.ReadLine()) != null) {
      if (line == "stop") break;
      if (line == "arrow") Arrow();
      if (line.StartsWith("paw ")) {
        IntPtr c = LoadImage(IntPtr.Zero, line.Substring(4), 2, 0, 0, 0x50);
        Say(c != IntPtr.Zero && SetSystemCursor(c, 32512) ? "paw on" : "paw failed");
      }
    }
    Arrow();
    Environment.Exit(0);
  }
  public static void Run() {
    say = new StreamWriter(Console.OpenStandardOutput());
    TextReader orders = new StreamReader(Console.OpenStandardInput(), new System.Text.UTF8Encoding(false));
    AbcMouse w = new AbcMouse();
    CreateParams p = new CreateParams(); p.Parent = new IntPtr(-3);
    w.CreateHandle(p);
    Device d = new Device(); d.Page = 1; d.Usage = 2; d.Flags = 0x100; d.Target = w.Handle;
    if (!RegisterRawInputDevices(new Device[] { d }, 1, (uint)Marshal.SizeOf(typeof(Device)))) throw new Exception("raw input: " + Marshal.GetLastWin32Error());
    Thread t = new Thread(delegate() { Listen(orders); }); t.IsBackground = true; t.Start();
    Say("ready");
    Application.Run();
  }
}
'@
[AbcMouse]::Run()
`;
const RESTORE = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class AbcArrow { ${SHARED} }
'@
[AbcArrow]::Arrow()`;
const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-InputFormat', 'None', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

// One line from the helper ─► [what, direction]
const readLine = (line) => { const m = /^(ready|down|up|right|middle|wheel|paw on|paw failed)(?: (-?1))?\s*$/.exec(line); return m ? [m[1], Number(m[2]) || 0] : null; };

// xinput prints a small block for each event. Buttons 4 and 5 are the wheel.
function readXinput(on) {
  let kind = '';
  return (line) => {
    const type = /^EVENT type \d+ \((\w+)\)/.exec(line);
    if (type) { kind = type[1]; return; }
    const button = /^\s+detail: (\d+)/.exec(line);
    if (!button || !/^RawButton/.test(kind)) return;
    const n = Number(button[1]), press = kind === 'RawButtonPress';
    kind = '';
    if (n === 1) on(press ? 'down' : 'up', 0);
    else if (n === 2 || n === 3) { if (press) on(n === 2 ? 'middle' : 'right', 0); }
    else if (press && (n === 4 || n === 5)) on('wheel', n === 4 ? -1 : 1);
  };
}

function pointerId() {
  const list = execFileSync('xinput', ['list', '--short'], { encoding: 'utf8', timeout: 3000 });
  return /pointer\s+id=(\d+)\s+\[master pointer/.exec(list.replace(/↳/g, ''))?.[1] || /id=(\d+)\s+\[master pointer/.exec(list)?.[1];
}

let child = null;
let paw = '';       // the .cur file showing now ('' = the normal arrow)

function start(on) {
  stop();
  try {
    if (process.platform === 'win32') child = spawn('powershell.exe', psArgs(WINDOWS), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    else if (process.platform === 'linux') child = spawn('xinput', ['test-xi2', '--root', pointerId()], { stdio: ['ignore', 'pipe', 'ignore'] });
    else return false;
  } catch { child = null; return false; } // no xinput: the cat still follows, it just can't see clicks
  const mine = child, handle = process.platform === 'linux' ? readXinput(on) : (line) => { const e = readLine(line); if (e) on(...e); };
  let rest = '';
  mine.stdout.setEncoding('utf8');
  mine.stdout.on('data', (text) => { const lines = (rest + text).split(/\r?\n/); rest = lines.pop(); if (child === mine) lines.forEach(handle); });
  mine.stderr?.on('data', (t) => { if (/error|exception/i.test(String(t))) console.error('[cat cursor]', String(t).slice(0, 300)); });
  mine.stdin?.on('error', () => {});
  mine.on('error', () => { if (child === mine) child = null; });
  mine.on('exit', () => { if (child === mine) child = null; });
  if (paw) setPaw(paw);
  return true;
}

const tell = (line) => { if (child?.stdin?.writable) child.stdin.write(`${line}\n`); };
function setPaw(file) { paw = file || ''; tell(paw ? `paw ${paw}` : 'arrow'); }

function stop() {
  const old = child;
  child = null;
  if (!old) return;
  if (process.platform !== 'win32') { old.kill(); return; }
  try { old.stdin.end('stop\n'); } catch { old.kill(); } // it puts the arrow back, then ends
}

// After a crash: the arrow may still be a paw.
function restoreArrow() {
  if (process.platform !== 'win32') return;
  try { spawn('powershell.exe', psArgs(RESTORE), { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); } catch { /* next time */ }
}

module.exports = { start, stop, setPaw, restoreArrow, readLine, readXinput, running: () => !!child, _child: () => child };
