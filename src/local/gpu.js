// gpu.js
// ------------------------------------------------------------
// 🎮 Which graphics cards are in this PC, and can llama.cpp use them?
// Works for AMD, Intel and NVIDIA.
//
//   listDevices()  llama-server --list-devices ─► what llama.cpp can SEE
//   readCards()    Windows / Linux itself      ─► what is IN the PC (name, memory, load)
//                        │
//                        ▼
//   warning()      a real card in the PC, but llama.cpp sees none?
//                  ─► "Your models run on the CPU…" and how to fix it
//
// Why: llama.cpp comes in kinds, and the wrong kind doesn't fail. It just runs on the CPU:
//
//   CUDA   ─► NVIDIA only
//   Vulkan ─► AMD, NVIDIA or Intel      (this is what winget installs)
//   ROCm   ─► AMD only
//
// Where the numbers come from (everything here only LOOKS):
//   Windows ─ one PowerShell script: Win32_VideoController (which cards), the driver's registry
//             values (total memory) and Windows' own GPU counters (used memory, load)
//   Linux   ─ files in /sys/class/drm (the amdgpu driver fills them in) and lspci for the name
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { cleanEnv } = require('./linux');

const isWin = process.platform === 'win32';
const isLinux = process.platform === 'linux';
const GB = 1024 ** 3;
// Graphics built into a CPU usually get less than this for themselves, so they don't count as "a card".
const BIG = 3 * GB;
const VENDORS = { '10de': 'nvidia', 1002: 'amd', 8086: 'intel' };

function run(file, args, timeout) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: cleanEnv(), ...(path.isAbsolute(file) ? { cwd: path.dirname(file) } : {}) },
      (_err, out, errOut) => resolve({ out: String(out || ''), errOut: String(errOut || '') }));
  });
}

// ---------- What llama.cpp can see ----------
//   Available devices:
//     Vulkan0: AMD Radeon RX 7900 XTX (24560 MiB, 23800 MiB free)
// Returns [{ id, name, totalMiB, freeMiB }], [] for "(none)", or null = can't tell (a very old build).
function parseDevices(text) {
  const s = String(text || '');
  const at = s.search(/^Available devices:/m);
  if (at < 0) return null;
  return [...s.slice(at).matchAll(/^\s+(\S+?): (.+) \((\d+) MiB, (\d+) MiB free\)\s*$/gm)]
    .map((m) => ({ id: m[1], name: m[2], totalMiB: Number(m[3]), freeMiB: Number(m[4]) }));
}
async function listDevices(exe) {
  if (!exe) return null;
  const { out, errOut } = await run(exe, ['--list-devices'], 20000);
  return parseDevices(out) || parseDevices(errOut);
}

// ---------- What is in the PC: Windows ----------
// The GPU counters name a card by its LUID, a number Windows gives it at every start.
// The DirectX registry key says which LUID belongs to which card name.
const WIN_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$total = @{}
Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' | ForEach-Object {
  $m = $_.'HardwareInformation.qwMemorySize'
  if ($_.DriverDesc -and $m) { $total[$_.DriverDesc] = [double]$m }
}
$luids = @{}
Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\DirectX' | ForEach-Object { Get-ItemProperty $_.PSPath } | ForEach-Object {
  if ($_.Description -and $_.AdapterLuid) { $luids[$_.Description] = @($luids[$_.Description]) + @([double]$_.AdapterLuid) | Where-Object { $_ } }
}
$cards = @(Get-CimInstance Win32_VideoController | Where-Object { $_.PNPDeviceID -like 'PCI\\*' } | ForEach-Object {
  @{ name = $_.Name; pnp = $_.PNPDeviceID; total = $total[$_.Name]; luids = @($luids[$_.Name] | Where-Object { $_ }) } })
$mem = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object {
  @{ id = $_.Name; used = [double]$_.DedicatedUsage } })
$load = @()
if (%LOAD%) { $load = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.UtilizationPercentage -gt 0 } | ForEach-Object {
  @{ id = $_.Name; percent = [double]$_.UtilizationPercentage } }) }
@{ cards = $cards; mem = $mem; load = $load } | ConvertTo-Json -Depth 5 -Compress`;

// 54321 ─► "luid_0x00000000_0x0000d431", the way the counters write it.
function luidName(n) {
  const hex = (x) => `0x${x.toString(16).padStart(8, '0')}`;
  return `luid_${hex(Math.floor(n / 2 ** 32))}_${hex(n % 2 ** 32)}`;
}
const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// The script's answer ─► the same list readCards() gives on Linux.
function parseWindows(data) {
  const cards = asList(data?.cards);
  const mem = asList(data?.mem).map((m) => ({ id: String(m.id).toLowerCase(), used: Number(m.used) || 0 }));
  const load = asList(data?.load).map((l) => ({ id: String(l.id).toLowerCase(), percent: Number(l.percent) || 0 }));
  return cards.map((c) => {
    const names = asList(c.luids).map((n) => luidName(Number(n)));
    let mine = (id) => names.some((n) => id.includes(n));
    // Only one card in the PC: every counter is about that card, even when its LUID isn't known.
    if (!mem.some((m) => mine(m.id))) mine = () => cards.length === 1;
    const used = mem.filter((m) => mine(m.id)).map((m) => m.used);
    // Load, like Task Manager: add up the programs per engine (3D, Compute…), show the busiest engine.
    const engines = {};
    for (const l of load.filter((x) => mine(x.id))) {
      const engine = (/(luid_.*)$/.exec(l.id) || [])[1] || l.id; // without the "pid_1234_" in front
      engines[engine] = (engines[engine] || 0) + l.percent;
    }
    return {
      name: String(c.name || 'Graphics card'),
      vendor: VENDORS[(/VEN_([0-9A-F]{4})/i.exec(c.pnp || '') || [])[1]?.toLowerCase()] || '',
      totalBytes: Number(c.total) || 0,
      usedBytes: used.length ? Math.max(...used) : null,
      loadPercent: data?.load && mem.some((m) => mine(m.id)) ? Math.min(100, Math.round(Math.max(0, ...Object.values(engines)))) : null,
      temperatureC: null, powerW: null, powerLimitW: null // Windows has no built-in reading for these
    };
  });
}
async function readWindows(withLoad) {
  const script = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${WIN_SCRIPT.replace('%LOAD%', withLoad ? '$true' : '$false')}`;
  const { out } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], 20000);
  let data;
  try { data = JSON.parse(out.trim()); } catch { throw new Error('Windows did not say which graphics cards are in this PC.'); }
  if (!withLoad) data.load = null;
  return parseWindows(data);
}

// ---------- What is in the PC: Linux ----------
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const num = (f) => { const t = read(f); return t === '' || !Number.isFinite(Number(t)) ? null : Number(t); };
// 03:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 31 [Radeon RX 7900 XTX]" … ─► "Radeon RX 7900 XTX"
function parseLspci(text) {
  const device = [...String(text || '').matchAll(/"([^"]*)"/g)].map((m) => m[1])[2] || '';
  return (/\[([^\]]+)\]\s*$/.exec(device) || [])[1] || device;
}
const names = new Map(); // a card's name never changes: ask lspci once
async function linuxName(slot, vendor) {
  if (!names.has(slot)) {
    const found = parseLspci((await run('lspci', ['-mm', '-s', slot], 5000)).out);
    const brand = { amd: 'AMD', nvidia: 'NVIDIA', intel: 'Intel' }[vendor] || '';
    names.set(slot, [brand, found || 'graphics card'].filter(Boolean).join(' '));
  }
  return names.get(slot);
}
async function readLinux(root = '/sys/class/drm', nameOf = linuxName) {
  let dirs = [];
  try { dirs = fs.readdirSync(root).filter((d) => /^card\d+$/.test(d)).sort(); } catch { return []; }
  const out = [];
  for (const d of dirs) {
    const dev = path.join(root, d, 'device');
    const vendor = VENDORS[read(path.join(dev, 'vendor')).replace(/^0x/, '')] || '';
    if (!vendor) continue; // a virtual screen, not a card
    let slot = d;
    try { slot = path.basename(fs.realpathSync(dev)); } catch { /* keep "card0" */ }
    let hw = '';
    try { hw = path.join(dev, 'hwmon', fs.readdirSync(path.join(dev, 'hwmon'))[0]); } catch { /* no sensors */ }
    const sensor = (...files) => files.map((f) => (hw ? num(path.join(hw, f)) : null)).find((v) => v !== null) ?? null;
    const temp = sensor('temp1_input');
    const power = sensor('power1_average', 'power1_input');
    const limit = sensor('power1_cap');
    out.push({
      name: await nameOf(slot, vendor), vendor,
      totalBytes: num(path.join(dev, 'mem_info_vram_total')) || 0,
      usedBytes: num(path.join(dev, 'mem_info_vram_used')),
      loadPercent: num(path.join(dev, 'gpu_busy_percent')),
      temperatureC: temp === null ? null : Math.round(temp / 1000),
      powerW: power === null ? null : Math.round(power / 1e6),
      powerLimitW: limit === null ? null : Math.round(limit / 1e6)
    });
  }
  return out;
}

// Every graphics card in this PC. null = not known. [] = none found.
async function readCards({ load = false } = {}) {
  if (isWin) return readWindows(load);
  if (isLinux) return readLinux();
  return [];
}

// The card models should run on: the one with the most memory. null = only built-in graphics.
// (NVIDIA's own Linux driver doesn't put its memory size in /sys, so there the brand is enough.)
function bestCard(cards) {
  const big = (cards || []).filter((c) => c.totalBytes >= BIG || (c.vendor === 'nvidia' && !c.totalBytes));
  return big.sort((a, b) => b.totalBytes - a.totalBytes)[0] || null;
}

// ---------- ⚠️ The warning ----------
// '' = fine, or not sure. A wrong warning is worse than none, so every doubt means ''.
//   devices: listDevices()   cards: readCards()   s: settings   flavor: llama-update.js flavorOfExe()
const CHOSEN = /(^|\s)(-ngl|--n-gpu-layers|--gpu-layers|-dev|--device)(\s|=|$)/;
function warning({ devices, cards, s = {}, flavor = {}, linux = isLinux } = {}) {
  if (!devices || devices.length) return '';
  if (s.speed?.device === 'ram') return ''; // you picked "RAM only"
  if (s.llamacpp?.manage === false || CHOSEN.test(s.llamacpp?.extraArgs || '')) return ''; // you run it, or steer it, yourself
  const card = bestCard(cards);
  if (!card) return '';
  const nvidia = card.vendor === 'nvidia';
  const kind = flavor.kind === 'cpu' || !flavor.label ? '' : ` (the ${flavor.label} kind)`;
  const fits = flavor.kind === 'vulkan' || (nvidia ? flavor.kind === 'cuda' : card.vendor === 'amd' && flavor.kind === 'hip');
  let fix;
  if (fits) fix = 'Update your graphics driver and restart the PC.';
  else if (linux) fix = `On Arch or CachyOS run "sudo pacman -S ${nvidia ? 'ggml-cuda' : 'ggml-vulkan'}". Elsewhere, download the "ubuntu-${nvidia ? 'cuda' : 'vulkan'}" llama.cpp from its releases page. Then restart the app.`;
  else fix = 'Run "winget install llama.cpp" in a terminal, empty the llama-server.exe box in 🔧 llama-server setup, then restart the app.';
  return `Your models run on the CPU, which is slow. This llama.cpp${kind} can't see your ${card.name}. ${fix}`;
}

module.exports = { parseDevices, listDevices, luidName, parseWindows, parseLspci, readLinux, readCards, bestCard, warning };
