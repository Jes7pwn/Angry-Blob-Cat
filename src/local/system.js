// system.js
// ------------------------------------------------------------
// 🖥️ Hardware and 🌐 network checks. Everything here only LOOKS;
// nothing changes settings, kills apps or installs anything.
//
//   hardware ─ CPU load + temperature, RAM, GPU (temp, load, VRAM, power, fan:
//              nvidia-smi for NVIDIA, gpu.js for AMD and Intel), drives (space + health), top apps
//   network  ─ adapters/IP/gateway/DNS, Wi-Fi signal, public IP, ping,
//              DNS lookup, port check, traceroute, speed test, open ports
//
// Windows answers through small PowerShell commands. We always pass
// arguments as a list (execFile), never glue your text into a command,
// and host names are checked first, so nothing can sneak in.
// On Linux the answers come from linux-system.js.
// ------------------------------------------------------------

const os = require('os');
const dns = require('dns').promises;
const net = require('net');
const { execFile } = require('child_process');

const isWin = process.platform === 'win32';
const { isLinux } = require('./linux');
const linux = require('./linux-system'); // 🐧 the same checks on Linux
const gpu = require('./gpu'); // 🎮 AMD and Intel cards

// Run a program and return its text output.
function run(file, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) reject(new Error((stderr || err.message).toString().trim().slice(0, 300)));
      else resolve(String(stdout));
    });
  });
}

// Run PowerShell and parse what it prints as JSON (we end scripts with ConvertTo-Json).
async function ps(script, timeout = 20000) {
  if (!isWin) throw new Error('This check needs Windows.');
  // -EncodedCommand (the script as base64 UTF-16) keeps quotes and $ signs exactly as written.
  const full = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`;
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')], timeout);
  const text = out.trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}
const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const gb = (bytes) => `${(Number(bytes) / 1024 ** 3).toFixed(1)} GB`;

// Only plain host names / IPs (letters, digits, dots, dashes, colons).
function checkHost(host) {
  const h = String(host || '').trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '');
  if (!/^[a-z0-9.:-]{1,253}$/i.test(h) || h.startsWith('-')) throw new Error(`"${host}" isn't a valid host name or IP address.`);
  return h;
}

// ======================= 🖥️ HARDWARE =======================

// CPU load: compare the CPU's busy/idle counters 1 second apart.
async function cpuLoad() {
  const snap = () => os.cpus().map((c) => ({ idle: c.times.idle, total: Object.values(c.times).reduce((a, b) => a + b, 0) }));
  const a = snap();
  await new Promise((r) => setTimeout(r, 1000));
  const b = snap();
  const per = b.map((x, i) => 100 - Math.round((100 * (x.idle - a[i].idle)) / Math.max(1, x.total - a[i].total)));
  return { average: Math.round(per.reduce((s, n) => s + n, 0) / per.length), busiestCore: Math.max(...per) };
}

// AMD and Intel cards: the readings Windows or Linux has. What it doesn't know is left out.
function cardReadings(cards) {
  return cards.map((c) => ({
    name: c.name,
    ...(c.temperatureC !== null && { temperatureC: c.temperatureC }),
    ...(c.loadPercent !== null && { loadPercent: c.loadPercent }),
    ...(c.totalBytes && c.usedBytes !== null && { vram: `${(c.usedBytes / 1024 ** 3).toFixed(1)} of ${(c.totalBytes / 1024 ** 3).toFixed(1)} GB` }),
    ...(c.powerW !== null && { power: `${c.powerW} W${c.powerLimitW ? ` of ${c.powerLimitW} W` : ''}` })
  }));
}
// NVIDIA cards through nvidia-smi, which comes with the driver. No NVIDIA card? Then ask gpu.js.
async function gpuInfo() {
  try {
    const out = await run('nvidia-smi', ['--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw,power.limit,fan.speed',
      '--format=csv,noheader,nounits'], 8000);
    return out.trim().split('\n').filter(Boolean).map((line) => {
      const [name, temp, load, used, total, power, limit, fan] = line.split(',').map((x) => x.trim());
      return { name, temperatureC: Number(temp), loadPercent: Number(load), vram: `${(used / 1024).toFixed(1)} of ${(total / 1024).toFixed(1)} GB`,
        power: `${Math.round(power)} W of ${Math.round(limit)} W`, fanPercent: fan === '[N/A]' ? 'n/a' : Number(fan) };
    });
  } catch {
    const cards = cardReadings(await gpu.readCards({ load: true }).catch(() => []));
    return cards.length ? cards : 'No graphics card readings found.';
  }
}

// CPU temperature. Windows has no simple built-in way, so we try, in order:
//   1. LibreHardwareMonitor (free app; most accurate) if it's running
//   2. OpenHardwareMonitor (older version of the same)
//   3. the motherboard's ACPI "thermal zone" (often missing, needs admin)
async function cpuTemps() {
  if (isLinux) return linux.cpuTemps();
  if (!isWin) return 'Needs Windows.';
  for (const ns of ['root/LibreHardwareMonitor', 'root/OpenHardwareMonitor']) {
    try {
      const sensors = list(await ps(`Get-CimInstance -Namespace ${ns} -ClassName Sensor -ErrorAction Stop | ` +
        "Where-Object { $_.SensorType -eq 'Temperature' } | Select-Object Name, Value, Parent | ConvertTo-Json -Compress", 10000));
      if (sensors.length) {
        return { source: ns.split('/')[1], sensors: sensors.slice(0, 16).map((s) => `${s.Name}: ${Math.round(s.Value)} °C`) };
      }
    } catch { /* not running: try the next one */ }
  }
  try {
    const zones = list(await ps('Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ' +
      'Select-Object InstanceName, CurrentTemperature | ConvertTo-Json -Compress', 8000));
    if (zones.length) {
      return { source: 'ACPI thermal zone (rough)', sensors: zones.map((z) => `${z.InstanceName.split('\\').pop()}: ${Math.round(z.CurrentTemperature / 10 - 273.15)} °C`) };
    }
  } catch { /* usually needs admin */ }
  return 'CPU temperature isn\'t available. For it, install the free LibreHardwareMonitor and keep it running (Options → "Run On Windows Startup").';
}

async function hardwareStatus() {
  const [load, gpu, temps] = await Promise.all([cpuLoad(), gpuInfo(), cpuTemps()]);
  const used = os.totalmem() - os.freemem();
  return {
    cpu: { model: os.cpus()[0]?.model?.trim(), cores: os.cpus().length, loadPercent: load.average, busiestCorePercent: load.busiestCore },
    cpuTemperature: temps,
    memory: { used: gb(used), total: gb(os.totalmem()), percent: Math.round((100 * used) / os.totalmem()) },
    gpu,
    upTime: `${Math.floor(os.uptime() / 86400)} d ${Math.floor((os.uptime() % 86400) / 3600)} h`,
    checkedAt: new Date().toLocaleTimeString()
  };
}

async function storage() {
  if (isLinux) return linux.storage();
  if (!isWin) {
    return { note: 'Detailed drive info needs Windows.' };
  }
  const drives = list(await ps('Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ' +
    'Select-Object DeviceID, VolumeName, FileSystem, Size, FreeSpace | ConvertTo-Json -Compress')).map((d) => ({
    drive: d.DeviceID, name: d.VolumeName || '', size: gb(d.Size), free: gb(d.FreeSpace),
    usedPercent: Math.round(100 - (100 * d.FreeSpace) / d.Size)
  }));
  let disks = [];
  try {
    disks = list(await ps('Get-PhysicalDisk | ForEach-Object { $r = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue; ' +
      '[pscustomobject]@{ Name=$_.FriendlyName; Type=[string]$_.MediaType; Bus=[string]$_.BusType; Health=[string]$_.HealthStatus; Size=$_.Size; ' +
      'Temp=$r.Temperature; Wear=$r.Wear; PowerOnHours=$r.PowerOnHours } } | ConvertTo-Json -Compress', 25000)).map((d) => ({
      name: d.Name, type: `${d.Type} ${d.Bus}`.trim(), health: d.Health, size: gb(d.Size),
      temperatureC: d.Temp || 'n/a (may need admin)', wearPercent: d.Wear ?? 'n/a', powerOnHours: d.PowerOnHours ?? 'n/a'
    }));
  } catch (err) {
    disks = `Couldn't read the physical disks: ${err.message}`;
  }
  return { drives, physicalDisks: disks };
}

async function topProcesses({ by = 'memory', count = 8 } = {}) {
  count = Math.min(20, Math.max(3, Number(count) || 8));
  if (isLinux) return { sortedBy: by === 'cpu' ? 'total CPU time' : 'memory', apps: await linux.topProcesses(by, count) };
  if (!isWin) throw new Error('This check needs Windows.');
  const sort = by === 'cpu' ? 'CPU' : 'WorkingSet64';
  const procs = list(await ps(`Get-Process | Sort-Object ${sort} -Descending | Select-Object -First ${count} ` +
    'Name, Id, @{n="RamMB";e={[math]::Round($_.WorkingSet64/1MB)}}, @{n="CpuSeconds";e={[math]::Round($_.CPU,1)}} | ConvertTo-Json -Compress'));
  return { sortedBy: by === 'cpu' ? 'total CPU time' : 'memory', apps: procs.map((p) => `${p.Name} (pid ${p.Id}): ${p.RamMB} MB RAM, ${p.CpuSeconds ?? 0} s CPU`) };
}

// ======================= 🌐 NETWORK =======================

async function networkInfo({ public_ip: publicIp = true } = {}) {
  const info = { adapters: [] };
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    const v4 = addrs.find((a) => a.family === 'IPv4' && !a.internal);
    if (v4) info.adapters.push({ name, ip: v4.address, mac: v4.mac });
  }
  if (isLinux) Object.assign(info, await linux.networkConfig());
  if (isWin) {
    try {
      info.config = list(await ps('Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { ' +
        '[pscustomobject]@{ Adapter=$_.InterfaceAlias; IP=($_.IPv4Address.IPAddress -join ", "); Gateway=$_.IPv4DefaultGateway.NextHop; ' +
        'DNS=($_.DNSServer | Where-Object AddressFamily -eq 2 | ForEach-Object { $_.ServerAddresses }) -join ", " } } | ConvertTo-Json -Compress'));
    } catch { /* keep the basic list */ }
    try {
      const wlan = await run('netsh', ['wlan', 'show', 'interfaces'], 8000);
      const pick = (label) => (new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'mi').exec(wlan) || [])[1]?.trim();
      if (pick('SSID')) {
        info.wifi = { network: pick('SSID'), signal: pick('Signal'), band: pick('Band') || pick('Radio type'), channel: pick('Channel'),
          receiveMbps: pick('Receive rate \\(Mbps\\)'), sendMbps: pick('Transmit rate \\(Mbps\\)') };
      }
    } catch { /* no Wi-Fi adapter */ }
  }
  if (publicIp) {
    try {
      const r = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(5000) });
      info.publicIp = (await r.json()).ip;
    } catch { info.publicIp = 'unknown (offline?)'; }
  }
  return info;
}

async function ping({ host, count = 4 }) {
  const h = checkHost(host);
  count = Math.min(10, Math.max(1, Number(count) || 4));
  const out = await run('ping', isWin ? ['-n', String(count), '-w', '2000', h] : ['-c', String(count), '-W', '2', h], 30000);
  return out.trim().split('\n').slice(-8).join('\n');
}

async function dnsLookup({ host }) {
  const h = checkHost(host);
  const addresses = await dns.lookup(h, { all: true }).catch((err) => { throw new Error(`Couldn't find ${h}: ${err.code || err.message}`); });
  const result = { host: h, addresses: addresses.map((a) => `${a.address} (IPv${a.family})`) };
  try { result.mailServers = (await dns.resolveMx(h)).map((m) => m.exchange); } catch { /* none */ }
  return result;
}

function portCheck({ host, port }) {
  const h = checkHost(host);
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('The port must be a number from 1 to 65535.');
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host: h, port: p });
    const done = (open, why) => { socket.destroy(); resolve(`${h}:${p} is ${open ? `OPEN (answered in ${Date.now() - started} ms)` : `CLOSED or blocked (${why})`}.`); };
    socket.setTimeout(4000, () => done(false, 'no answer in 4 s'));
    socket.on('connect', () => done(true));
    socket.on('error', (err) => done(false, err.code || err.message));
  });
}

async function traceroute({ host }) {
  const h = checkHost(host);
  if (isLinux) return linux.traceroute(h);
  const out = await run(isWin ? 'tracert' : 'traceroute', isWin ? ['-d', '-h', '20', '-w', '800', h] : ['-n', '-m', '20', h], 90000);
  return out.trim();
}

// Download speed (and latency) from Cloudflare's public speed-test server.
async function speedTest() {
  const pings = [];
  for (let i = 0; i < 4; i++) {
    const t = Date.now();
    await fetch('https://speed.cloudflare.com/__down?bytes=0', { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    pings.push(Date.now() - t);
  }
  const bytes = 25 * 1024 * 1024;
  const t = Date.now();
  const res = await fetch(`https://speed.cloudflare.com/__down?bytes=${bytes}`, { signal: AbortSignal.timeout(60000), cache: 'no-store' });
  const got = (await res.arrayBuffer()).byteLength;
  const seconds = (Date.now() - t) / 1000;
  return { download: `${((got * 8) / seconds / 1e6).toFixed(0)} Mbps`, latency: `${Math.min(...pings)} ms`,
    note: `Downloaded ${(got / 1048576).toFixed(0)} MB in ${seconds.toFixed(1)} s from speed.cloudflare.com. Upload isn't tested.` };
}

// Which programs are listening for connections on this PC (good for "is my dev server running?").
async function openPorts() {
  if (isLinux) return linux.openPorts();
  if (!isWin) throw new Error('This check needs Windows.');
  const rows = list(await ps('Get-NetTCPConnection -State Listen | Sort-Object LocalPort -Unique | Select-Object -First 60 LocalAddress, LocalPort, ' +
    '@{n="App";e={(Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).Name}} | ConvertTo-Json -Compress', 25000));
  return rows.map((r) => `port ${r.LocalPort} (${r.LocalAddress === '0.0.0.0' || r.LocalAddress === '::' ? 'whole network' : r.LocalAddress}): ${r.App || '?'}`);
}

module.exports = { cardReadings, runPS: ps, gpuInfo, hardwareStatus, storage, topProcesses, networkInfo, ping, dnsLookup, portCheck, traceroute, speedTest, openPorts, checkHost };
