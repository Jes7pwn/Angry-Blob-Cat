// local/control.js
// ------------------------------------------------------------
// 🖱️ Computer control (Windows): the cat can look at one app, find its buttons
// and boxes, and (only after you say Yes) click, type or press keys there.
//
// Off by default: Settings → Services → 🖱️ Computer control.
//
//   READ ONLY (no pop-up)                    CHANGES THINGS (Yes/No every time)
//   ─────────────────────────────────────   ─────────────────────────────────────
//   window_list      which apps are open     ui_click   click a button / spot
//   window_look      screenshot ONE app      ui_type    type text into a box
//   window_elements  its buttons and boxes   ui_key     press keys (Ctrl+S, Enter…)
//   window_focus     bring an app to front
//
// How a click works, step by step:
//   1. The model calls window_elements to see "Save" (Button) in Notepad.
//   2. It calls ui_click { window: "Notepad", element: "Save" }.
//   3. We find the button's position NOW and show the Yes/No pop-up.
//   4. Yes ─► the red banner appears ─► Notepad comes to the front ─► click.
//   5. The action is written to control-log.txt (time, what, where, result).
//
// 🛑 Stop: press Ctrl + Shift + Backspace (or tray → Stop computer control) at
// any time. The answer stops, and no more control actions run in that answer.
//
// Never: typing into password boxes, or clicking/typing into the cat's own windows.
//
// 🚧 Terminals (Command Prompt, PowerShell, Windows Terminal…): typed text there RUNS.
// One innocent-looking command plus  >  |  &&  ;  can write files anywhere or chain more
// commands, so typing text with those into a terminal is refused (test/fence.test.js
// checks this). Plain commands still need your Yes, with a ⚠️ warning in the pop-up.
// How it talks to Windows: PowerShell + user32.dll + UI Automation (built into Windows).
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { runPS } = require('./system');

let ctx = {
  logFile: () => path.join(require('os').tmpdir(), 'control-log.txt'),
  capture: null,               // (handle, size) => NativeImage of one window (Electron desktopCapturer)
  attachments: null,           // to let the vision model look at a window screenshot
  ownPids: () => [process.pid],// the cat's own processes (never controlled)
  onAction: () => {}           // an action is about to run (show the banner)
};
function configure(c) { ctx = { ...ctx, ...c }; }

const isWin = process.platform === 'win32';
const needWindows = () => { if (!isWin) throw new Error('Computer control works on Windows only.'); };

// ---------- 🛑 Stop ----------
let halted = false;
function halt() { halted = true; }
function newAnswer() { halted = false; }
const checkHalt = () => { if (halted) throw new Error('Stopped: you pressed the Stop hotkey. Do not try again unless the user asks.'); };

// ---------- 📝 Action log ----------
function log(entry) {
  try {
    fs.mkdirSync(path.dirname(ctx.logFile()), { recursive: true });
    fs.appendFileSync(ctx.logFile(), `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  } catch { /* the log must never break an action */ }
}

// ---------- PowerShell helpers ----------
// One C# class with the Windows functions we need. SetProcessDPIAware first, so window
// positions, UI Automation and the mouse all use real screen pixels.
const WIN32 = `
if (-not ('AbcWin' -as [type])) { Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public class AbcWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
}
'@ }
[void][AbcWin]::SetProcessDPIAware()
function Focus-Abc([IntPtr]$h) {
  if ([AbcWin]::IsIconic($h)) { [void][AbcWin]::ShowWindow($h, 9) }
  [AbcWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [AbcWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)  # tap Alt: Windows allows the focus change
  [void][AbcWin]::SetForegroundWindow($h); Start-Sleep -Milliseconds 250
}
`;

// Text for PowerShell, without any quoting problems: base64 → string inside the script.
const psText = (s) => `([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(String(s), 'utf8').toString('base64')}')))`;
const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// ---------- 🪟 Windows ----------
async function windowList() {
  needWindows();
  const rows = list(await runPS(`${WIN32}
$out = New-Object System.Collections.ArrayList
[void][AbcWin]::EnumWindows({ param($h, $l)
  if ([AbcWin]::IsWindowVisible($h)) {
    $len = [AbcWin]::GetWindowTextLength($h)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 1); [void][AbcWin]::GetWindowText($h, $sb, $sb.Capacity)
      $procId = 0; [void][AbcWin]::GetWindowThreadProcessId($h, [ref]$procId)
      $r = New-Object AbcWin+RECT; [void][AbcWin]::GetWindowRect($h, [ref]$r)
      $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
      [void]$out.Add([pscustomobject]@{ handle = [int64]$h; title = $sb.ToString(); app = $p.ProcessName; pid = [int]$procId;
        minimized = [AbcWin]::IsIconic($h); x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top })
    }
  }
  $true
}, [IntPtr]::Zero)
ConvertTo-Json -Compress -InputObject @($out)`, 20000));
  const own = ctx.ownPids();
  return rows.filter((w) => w.title && w.width > 0 && !own.includes(w.pid) && !/^(Program Manager|Windows Input Experience)$/.test(w.title));
}

// "Notepad", "untitled - notepad", "notepad.exe" or a handle number → one window.
async function findWindow(ref) {
  const wins = await windowList();
  const r = String(ref ?? '').trim();
  if (!r) throw new Error('Say which window (its title, app name or handle). Use window_list to see them.');
  const byHandle = /^\d+$/.test(r) && wins.find((w) => String(w.handle) === r);
  if (byHandle) return byHandle;
  const low = r.toLowerCase().replace(/\.exe$/, '');
  const hit = wins.find((w) => w.title.toLowerCase() === low)
    || wins.find((w) => (w.app || '').toLowerCase() === low)
    || wins.find((w) => w.title.toLowerCase().includes(low));
  if (!hit) {
    const own = /angry blob cat/i.test(r) ? ' (The cat never controls its own windows.)' : '';
    throw new Error(`No open window matches "${r}".${own} Open windows: ${wins.slice(0, 15).map((w) => `"${w.title}"`).join(', ')}`);
  }
  return hit;
}

const brief = (w) => ({ handle: w.handle, title: w.title, app: w.app, minimized: w.minimized, size: `${w.width}×${w.height}` });

async function listTool() {
  const wins = await windowList();
  return { windows: wins.map(brief), tip: 'Use the title or handle as "window" in the other tools.' };
}

async function focus({ window }) {
  checkHalt();
  const w = await findWindow(window);
  await runPS(`${WIN32} Focus-Abc ([IntPtr]${w.handle}); 'ok'`, 15000);
  log({ action: 'focus', window: w.title });
  return `Brought "${w.title}" to the front.`;
}

// ---------- 👀 Look at one window ----------
async function look({ window, question = '' }) {
  const w = await findWindow(window);
  if (!ctx.capture) throw new Error('Window screenshots are not available.');
  const shot = await ctx.capture(w.handle, { width: w.width, height: w.height });
  if (!shot || shot.isEmpty()) throw new Error(`Windows didn't give me a picture of "${w.title}" (is it minimized?).`);
  const size = shot.getSize();
  const scale = Math.min(1, 1536 / Math.max(size.width, size.height));
  const small = scale < 1 ? shot.resize({ width: Math.round(size.width * scale), quality: 'best' }) : shot;
  const s = small.getSize();
  const entry = ctx.attachments.addImage({ name: `${w.title}.png`, dataUrl: `data:image/png;base64,${small.toPNG().toString('base64')}`, width: s.width, height: s.height });
  const seen = await ctx.attachments.describeImage(ctx.attachments.get(entry.id),
    question || 'Describe this app window: what is shown, which buttons, menus and text boxes are visible, and any error text (copy it exactly).');
  return {
    window: brief(w),
    screenshot: { id: entry.id, width: s.width, height: s.height },
    whatIsInIt: seen,
    tip: 'To click, prefer window_elements + ui_click with an element name. x/y for ui_click are pixels in this screenshot.'
  };
}

// ---------- 🧱 Buttons, boxes and menus (UI Automation) ----------
const ELEMENT_TYPES = ['Button', 'Edit', 'MenuItem', 'Hyperlink', 'CheckBox', 'RadioButton', 'ComboBox', 'ListItem', 'TabItem', 'Document', 'SplitButton', 'TreeItem', 'MenuBar', 'Menu'];

const ELEMENTS_PS = (handle) => `${WIN32}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]${handle})
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$keep = @(${ELEMENT_TYPES.map((t) => `'${t}'`).join(',')})
$out = New-Object System.Collections.ArrayList
foreach ($e in $all) {
  try {
    $c = $e.Current
    $type = $c.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
    if ($keep -notcontains $type -or $c.IsOffscreen) { continue }
    if (-not $c.Name -and -not $c.AutomationId -and $type -ne 'Edit' -and $type -ne 'Document') { continue }
    $b = $c.BoundingRectangle
    if ($b.IsEmpty -or $b.Width -le 0) { continue }
    [void]$out.Add([pscustomobject]@{ name = $c.Name; type = $type; id = $c.AutomationId; enabled = $c.IsEnabled; password = $c.IsPassword;
      cx = [int]($b.X + $b.Width / 2); cy = [int]($b.Y + $b.Height / 2) })
    if ($out.Count -ge 300) { break }
  } catch { }
}
ConvertTo-Json -Compress -InputObject @($out)`;

async function readElements(w) {
  return list(await runPS(ELEMENTS_PS(w.handle), 30000));
}

async function elements({ window, filter = '' }) {
  needWindows();
  const w = await findWindow(window);
  let els = await readElements(w);
  const f = String(filter).toLowerCase();
  if (f) els = els.filter((e) => `${e.name} ${e.type} ${e.id}`.toLowerCase().includes(f));
  return {
    window: brief(w),
    elements: els.slice(0, 150).map((e) => ({ name: e.name || `(${e.type}${e.id ? ` ${e.id}` : ''})`, type: e.type, id: e.id || undefined,
      ...(e.enabled ? {} : { disabled: true }), ...(e.password ? { password: true } : {}) })),
    more: els.length > 150 ? `${els.length - 150} more; use "filter" to narrow down` : undefined
  };
}

// "Save" → the element whose name (or id) matches best.
function pickElement(els, want) {
  const r = String(want).trim().toLowerCase();
  const name = (e) => String(e.name || '').toLowerCase();
  return els.find((e) => name(e) === r) || els.find((e) => String(e.id || '').toLowerCase() === r)
    || els.find((e) => name(e).startsWith(r)) || els.find((e) => name(e).includes(r)) || null;
}

// Where a click lands, worked out NOW (windows move): element centre, or x/y in the window_look screenshot.
async function resolveTarget({ window, element, x, y }) {
  checkHalt();
  needWindows();
  const w = await findWindow(window);
  if (element) {
    const e = pickElement(await readElements(w), element);
    if (!e) throw new Error(`No button or box called "${element}" in "${w.title}". Use window_elements to see the names.`);
    if (e.enabled === false) throw new Error(`"${e.name}" in "${w.title}" is greyed out (disabled).`);
    return { w, e, px: e.cx, py: e.cy, what: `"${e.name || e.type}" (${e.type})` };
  }
  if (x == null || y == null) throw new Error('Give an element name (best) or x and y from window_look.');
  const scale = Math.min(1, 1536 / Math.max(w.width, w.height));
  const px = Math.round(w.x + Number(x) / scale);
  const py = Math.round(w.y + Number(y) / scale);
  if (px < w.x || py < w.y || px > w.x + w.width || py > w.y + w.height) throw new Error('That spot is outside the window.');
  return { w, px, py, what: `the spot at ${x}, ${y}` };
}

// ---------- 🖱️ Click ----------
async function clickPreview(args) {
  const t = await resolveTarget(args);
  args._target = t;
  const how = args.right ? 'Right-click' : args.double ? 'Double-click' : 'Click';
  return `${how} ${t.what} in "${t.w.title}"?\n\n🛑 Press Ctrl + Shift + Backspace any time to stop.`;
}
async function click(args) {
  checkHalt();
  const t = await resolveTarget(args); // again, in case it moved while you read the pop-up
  ctx.onAction(`Clicking ${t.what} in ${t.w.app || t.w.title}`);
  const [down, up] = args.right ? [0x8, 0x10] : [0x2, 0x4];
  const times = args.double ? 2 : 1;
  await runPS(`${WIN32} Focus-Abc ([IntPtr]${t.w.handle})
[void][AbcWin]::SetCursorPos(${t.px}, ${t.py}); Start-Sleep -Milliseconds 80
for ($i = 0; $i -lt ${times}; $i++) { [AbcWin]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero); [AbcWin]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }
'ok'`, 15000);
  log({ action: 'click', window: t.w.title, target: t.what, x: t.px, y: t.py, right: !!args.right, double: !!args.double });
  return `Clicked ${t.what} in "${t.w.title}".`;
}

// ---------- 🚧 Terminal fence ----------
const TERMINAL_APPS = /^(cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|openconsole|conhost|bash|wsl|mintty|alacritty|wezterm-gui|wezterm|git-bash|hyper|tabby|warp)$/i;
const isTerminal = (w) => TERMINAL_APPS.test(String(w?.app || '')) || /command prompt|powershell|windows terminal/i.test(String(w?.title || ''));
// > >> < (write/read files)  | (pipe)  & && || ; (more commands)  ` $( (run inside)  new lines
const SHELL_TRICKS = /[<>|&;`]|\$\(|\r|\n/;
function checkTerminalText(w, text) {
  if (!isTerminal(w)) return '';
  if (SHELL_TRICKS.test(String(text))) {
    throw new Error('Refused: that text has > | & ; or a new line, and it is going into a terminal, where it would run. ' +
      'Type one plain command at a time, or ask the user to run it themselves.');
  }
  return '\n\n⚠️ This is a TERMINAL: what is typed here RUNS as a command on your PC.';
}

// ---------- ⌨️ Type ----------
// SendKeys treats + ^ % ~ ( ) { } [ ] as commands, so wrap each in {}.
const sendKeysText = (text) => String(text).replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`).replace(/\r?\n/g, '{ENTER}');

async function typePreview(args) {
  checkHalt();
  const w = await findWindow(args.window);
  let into = '';
  if (args.element) {
    const e = pickElement(await readElements(w), args.element);
    if (!e) throw new Error(`No box called "${args.element}" in "${w.title}". Use window_elements to see the names.`);
    if (e.password) throw new Error('That is a password box. The cat never types passwords: please type it yourself.');
    into = ` into "${e.name || e.type}"`;
  }
  const text = String(args.text ?? '');
  if (!text) throw new Error('Nothing to type.');
  const warn = checkTerminalText(w, text);
  const shown = text.length > 300 ? `${text.slice(0, 300)}… (${text.length} characters)` : text;
  return `Type this${into} in "${w.title}"${args.enter ? ', then press Enter' : ''}?\n\n${shown}${warn}\n\n🛑 Press Ctrl + Shift + Backspace any time to stop.`;
}
async function type(args) {
  checkHalt();
  const w = await findWindow(args.window);
  checkTerminalText(w, args.text); // checked again: the window may have changed since the pop-up
  let clickFirst = '';
  if (args.element) {
    const e = pickElement(await readElements(w), args.element);
    if (!e) throw new Error(`No box called "${args.element}" in "${w.title}".`);
    if (e.password) throw new Error('That is a password box. The cat never types passwords.');
    clickFirst = `[void][AbcWin]::SetCursorPos(${e.cx}, ${e.cy}); [AbcWin]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [AbcWin]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 150`;
  }
  ctx.onAction(`Typing in ${w.app || w.title}`);
  const keys = sendKeysText(args.text) + (args.enter ? '{ENTER}' : '');
  await runPS(`${WIN32} Add-Type -AssemblyName System.Windows.Forms
Focus-Abc ([IntPtr]${w.handle})
${clickFirst}
[System.Windows.Forms.SendKeys]::SendWait(${psText(keys)}); 'ok'`, 60000);
  log({ action: 'type', window: w.title, element: args.element || '', characters: String(args.text).length, enter: !!args.enter });
  return `Typed ${String(args.text).length} characters in "${w.title}"${args.enter ? ' and pressed Enter' : ''}.`;
}

// ---------- 🎹 Key combos ----------
// "ctrl+s" → "^s", "alt+f4" → "%{F4}", "enter" → "{ENTER}", "shift+tab" → "+{TAB}"
const NAMED = { enter: 'ENTER', return: 'ENTER', tab: 'TAB', esc: 'ESC', escape: 'ESC', backspace: 'BACKSPACE', delete: 'DELETE', del: 'DELETE',
  up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', home: 'HOME', end: 'END', pageup: 'PGUP', pagedown: 'PGDN', space: ' ', insert: 'INSERT' };
function keysToSendKeys(combo) {
  const parts = String(combo).toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error('No keys given.');
  let mods = '';
  for (const p of parts.slice(0, -1)) {
    if (p === 'ctrl' || p === 'control') mods += '^';
    else if (p === 'alt') mods += '%';
    else if (p === 'shift') mods += '+';
    else if (p === 'win' || p === 'windows') throw new Error('The Windows key can\'t be pressed this way.');
    else throw new Error(`"${p}" isn't Ctrl, Alt or Shift.`);
  }
  const k = parts[parts.length - 1];
  let key;
  if (NAMED[k]) key = NAMED[k] === ' ' ? ' ' : `{${NAMED[k]}}`;
  else if (/^f([1-9]|1[0-2])$/.test(k)) key = `{${k.toUpperCase()}}`;
  else if (/^[a-z0-9]$/.test(k)) key = k;
  else throw new Error(`I don't know the key "${k}".`);
  return mods + key;
}
async function keyPreview(args) {
  checkHalt();
  keysToSendKeys(args.keys);
  const w = await findWindow(args.window);
  const warn = isTerminal(w) ? '\n\n⚠️ This is a TERMINAL: Enter runs whatever is typed there.' : '';
  return `Press ${String(args.keys).toUpperCase()} in "${w.title}"?${warn}\n\n🛑 Press Ctrl + Shift + Backspace any time to stop.`;
}
async function key(args) {
  checkHalt();
  const sk = keysToSendKeys(args.keys);
  const w = await findWindow(args.window);
  ctx.onAction(`Pressing ${args.keys} in ${w.app || w.title}`);
  await runPS(`${WIN32} Add-Type -AssemblyName System.Windows.Forms
Focus-Abc ([IntPtr]${w.handle})
[System.Windows.Forms.SendKeys]::SendWait(${psText(sk)}); 'ok'`, 15000);
  log({ action: 'key', window: w.title, keys: args.keys });
  return `Pressed ${args.keys} in "${w.title}".`;
}

module.exports = {
  configure, halt, newAnswer, listTool, focus, look, elements, clickPreview, click, typePreview, type, keyPreview, key,
  _test: { sendKeysText, keysToSendKeys, pickElement, isTerminal, checkTerminalText }
};
