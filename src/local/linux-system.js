// local/linux-system.js
// ------------------------------------------------------------
// 🐧 The Linux half of system.js: the same questions, asked in Linux's own way.
// Like there, everything only LOOKS. Nothing is changed and nothing needs admin rights.
//
//   CPU temperature ─ /sys/class/hwmon   (k10temp = AMD, coretemp = Intel)
//   drives          ─ df + lsblk         (btrfs shows one drive many times: we show it once)
//   busy apps       ─ ps
//   network         ─ ip, nmcli, ss, tracepath
//
// Each "parse" function takes the program's text and gives back data, so the tests can
// check them without needing that hardware.
// ------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { run } = require('./linux');

const gb = (bytes) => `${(Number(bytes) / 1024 ** 3).toFixed(1)} GB`;
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };

// Every temperature sensor: [{ chip: 'k10temp', name: 'Tctl', celsius: 54 }]
function sensors(root = '/sys/class/hwmon') {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return out; }
  for (const d of dirs) {
    const dir = path.join(root, d);
    const chip = read(path.join(dir, 'name'));
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^temp\d+_input$/.test(f)).sort(); } catch { continue; }
    for (const f of files) {
      const raw = read(path.join(dir, f));
      if (raw) out.push({ chip, name: read(path.join(dir, f.replace('_input', '_label'))) || chip, celsius: Math.round(Number(raw) / 1000) });
    }
  }
  return out;
}
const CPU_CHIPS = /^(k10temp|zenpower|coretemp|cpu_thermal)$/;
function cpuTemps(root) {
  const all = sensors(root).filter((s) => CPU_CHIPS.test(s.chip));
  if (!all.length) return 'CPU temperature isn\'t available. Install lm_sensors and run "sudo sensors-detect" once, then restart.';
  return { source: all[0].chip, sensors: all.slice(0, 16).map((s) => `${s.name}: ${s.celsius} °C`) };
}

// df → one row per real drive. A btrfs drive is listed once per subvolume (/, /home, /var/log…):
// keep the shortest folder name.
function parseDf(text) {
  const byDrive = new Map();
  for (const line of text.trim().split('\n').slice(1)) {
    const m = /^(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line.trim());
    if (!m || !m[1].startsWith('/dev/') || /^\/dev\/loop/.test(m[1])) continue;
    const [, drive, fileSystem, size, used, free, mount] = m;
    const old = byDrive.get(drive);
    if (old && old.folder.length <= mount.length) continue;
    byDrive.set(drive, { drive, folder: mount, fileSystem, size: gb(size), free: gb(free), usedPercent: Math.round((100 * used) / Math.max(1, Number(used) + Number(free))) });
  }
  return [...byDrive.values()];
}
function parseLsblk(text) {
  return (JSON.parse(text).blockdevices || []).filter((d) => d.type === 'disk' && !/^(zram|loop)/.test(d.name)).map((d) => ({
    name: (d.model || d.name).trim(), type: `${d.rota === true || d.rota === '1' ? 'HDD' : 'SSD'} ${String(d.tran || '').toUpperCase()}`.trim(), size: gb(d.size)
  }));
}
async function storage() {
  const drives = parseDf(await run('df', ['-B1', '--output=source,fstype,size,used,avail,target']));
  let physicalDisks;
  try { physicalDisks = parseLsblk(await run('lsblk', ['-J', '-b', '-d', '-o', 'NAME,MODEL,SIZE,ROTA,TRAN,TYPE'])); } catch (err) { physicalDisks = `Couldn't read the physical disks: ${err.message}`; }
  const driveTemperatures = sensors().filter((s) => /^(nvme|drivetemp)$/.test(s.chip) && /composite|drivetemp/i.test(s.name)).map((s) => `${s.chip}: ${s.celsius} °C`);
  return { drives, physicalDisks, driveTemperatures, note: 'Drive health needs admin rights: in a terminal, "sudo smartctl -H /dev/nvme0" (package smartmontools).' };
}

function parsePs(text) {
  return text.trim().split('\n').filter(Boolean).map((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(l);
    return m && `${m[4].trim()} (pid ${m[1]}): ${Math.round(Number(m[2]) / 1024)} MB RAM, ${m[3]} s CPU`;
  }).filter(Boolean);
}
async function topProcesses(by, count) {
  const out = await run('ps', ['-eo', 'pid=,rss=,cputimes=,comm=', `--sort=${by === 'cpu' ? '-cputimes' : '-rss'}`]);
  return parsePs(out).slice(0, count);
}

// nmcli's short format: fields split by ":", and a real ":" inside a name is written "\:".
function parseWifi(text) {
  for (const line of text.split('\n')) {
    const f = line.split(/(?<!\\):/).map((x) => x.replace(/\\(.)/g, '$1'));
    if (f[0] === 'yes') return { network: f[1], signal: `${f[2]}%`, channel: f[3], band: f[4], speed: f[5] };
  }
  return null;
}
async function networkConfig() {
  const info = {};
  try {
    const dns = [...read('/etc/resolv.conf').matchAll(/^nameserver\s+(\S+)/gm)].map((m) => m[1]).join(', ');
    info.config = JSON.parse(await run('ip', ['-j', 'route', 'show', 'default'])).map((r) => ({ Adapter: r.dev, Gateway: r.gateway, DNS: dns }));
  } catch { /* keep the basic list */ }
  try {
    const wifi = parseWifi(await run('nmcli', ['-t', '-f', 'ACTIVE,SSID,SIGNAL,CHAN,FREQ,RATE', 'device', 'wifi', 'list', '--rescan', 'no']));
    if (wifi) info.wifi = wifi;
  } catch { /* no Wi-Fi, or no NetworkManager */ }
  return info;
}

// ss -Hltnp:  LISTEN 0 4096 127.0.0.1:9931 0.0.0.0:* users:(("llama-server",pid=812,fd=3))
function parseSs(text) {
  const seen = new Map();
  for (const line of text.trim().split('\n')) {
    const f = line.trim().split(/\s+/);
    const m = /^(.*):(\d+)$/.exec(f[3] || '');
    if (!m || seen.has(m[2])) continue;
    const where = m[1].replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    seen.set(m[2], `port ${m[2]} (${['0.0.0.0', '*', '::'].includes(where) ? 'whole network' : where}): ${(/\(\("([^"]+)"/.exec(line) || [])[1] || '? (another user\'s program)'}`);
  }
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).slice(0, 60).map(([, v]) => v);
}
const openPorts = async () => parseSs(await run('ss', ['-Hltnp']));

// tracepath is part of every Arch install and needs no admin rights; traceroute often isn't installed.
async function traceroute(host) {
  try { return (await run('tracepath', ['-n', '-m', '20', host], { timeout: 90000 })).trim(); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  return (await run('traceroute', ['-n', '-m', '20', host], { timeout: 90000 })).trim();
}

module.exports = { sensors, cpuTemps, storage, topProcesses, networkConfig, openPorts, traceroute, parseDf, parseLsblk, parsePs, parseWifi, parseSs };
