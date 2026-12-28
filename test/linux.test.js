// 🐧 The Linux version: finding apps, the X11 switch, login start, screenshots, hardware and
// network answers, and which llama.cpp the updater may touch. No desktop needed: program
// output is pasted in, folders are made up. Works on Windows too (nothing real is started).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const linux = require('../src/local/linux');
const sys = require('../src/local/linux-system');
const up = require('../src/local/llama-update');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `abc-${name}-`));
const entry = (name, more = '') => `[Desktop Entry]\nType=Application\nName=${name}\nName[de]=Anders\nExec=x\n${more}\n[Desktop Action new]\nName=New Window\n`;

test('restarts as X11 only on Wayland with XWayland, and only once', () => {
  const env = { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':1' };
  const ask = (e, argv = ['app']) => linux.needsX11({ env: e, argv, platform: 'linux' });
  assert.strictEqual(ask(env), true);
  assert.strictEqual(ask(env, ['app', linux.X11_FLAG]), false, 'already restarted: no loop');
  assert.strictEqual(ask({ DISPLAY: ':0' }), false, 'an X11 desktop');
  assert.strictEqual(ask({ WAYLAND_DISPLAY: 'wayland-0' }), false, 'no XWayland');
  assert.strictEqual(ask({ ...env, ABC_WAYLAND: '1' }), false, 'asked for native Wayland');
  assert.strictEqual(linux.needsX11({ env, argv: [], platform: 'win32' }), false);
});

test('finds apps by name, job, nickname and part of a name', () => {
  const mine = tmp('mine'); const shared = tmp('shared');
  const put = (dir, id, text) => fs.writeFileSync(path.join(dir, `${id}.desktop`), text);
  put(shared, 'org.kde.kate', entry('Kate'));
  put(shared, 'org.kde.dolphin', entry('Dolphin'));
  put(shared, 'firefox', entry('Firefox', 'GenericName=Web Browser'));
  put(shared, 'firefox-dev', entry('Firefox Developer Edition'));
  put(shared, 'code-oss', entry('Visual Studio Code'));
  put(shared, 'secret', entry('Secret Helper', 'NoDisplay=true'));
  put(shared, 'discord', entry('Discord'));
  put(mine, 'discord', entry('Discord', 'Comment=my own copy'));
  const apps = linux.listApps([mine, shared]);
  const find = (n) => linux.findApp(n, apps);
  assert.strictEqual(find('firefox').name, 'Firefox');
  assert.strictEqual(find('web browser').name, 'Firefox');
  assert.strictEqual(find('Notepad').name, 'Kate');
  assert.strictEqual(find('file explorer').name, 'Dolphin');
  assert.strictEqual(find('vs code').name, 'Visual Studio Code');
  assert.strictEqual(find('developer firefox').name, 'Firefox Developer Edition');
  assert.ok(find('discord').target.startsWith(mine), 'your own version of an app wins');
  assert.throws(() => find('secret helper'), /couldn't find/);
  assert.throws(() => find('photoshop'), /couldn't find an app called "photoshop"/);
});

test('start at login writes a safe .desktop file, and turning it off removes it', () => {
  const file = path.join(tmp('auto'), 'autostart', 'cat.desktop');
  linux.setAutostart(true, { file, exe: '/home/me/My Apps/100% $cat.AppImage' });
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('Exec="/home/me/My Apps/100%% \\\\$cat.AppImage" --ozone-platform=x11 --hidden'), text);
  linux.setAutostart(false, { file });
  assert.ok(!fs.existsSync(file));
  linux.setAutostart(false, { file }); // off twice is fine
});

test('other programs don\'t get the AppImage\'s own folders', () => {
  const env = linux.cleanEnv({ APPDIR: '/tmp/.mount_abc', APPIMAGE: '/x', PATH: '/tmp/.mount_abc/bin:/usr/bin', LD_LIBRARY_PATH: '/tmp/.mount_abc/usr/lib', HOME: '/home/me' });
  assert.deepStrictEqual(env, { PATH: '/usr/bin', HOME: '/home/me' });
});

test('screenshot: tries each tool, and cleans up when there is none', async () => {
  const dir = tmp('shots');
  const tried = [];
  const file = await linux.screenshot(dir, async (cmd, args) => {
    tried.push(cmd);
    if (cmd !== 'grim') throw new Error('not installed');
    fs.writeFileSync(args.at(-1), 'png');
  });
  assert.deepStrictEqual(tried, ['spectacle', 'grim']);
  assert.ok(fs.existsSync(file));
  const empty = tmp('none');
  assert.strictEqual(await linux.screenshot(empty, async () => { throw new Error('no'); }), '');
  assert.deepStrictEqual(fs.readdirSync(empty), []);
});

test('cuts one screen out of the all-screens picture, also when it is scaled', () => {
  const left = { bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const right = { bounds: { x: 1920, y: 0, width: 2560, height: 1440 } };
  assert.deepStrictEqual(linux.cropFor(right, [left, right], { width: 4480, height: 1440 }), { x: 1920, y: 0, width: 2560, height: 1440 });
  assert.deepStrictEqual(linux.cropFor(left, [left, right], { width: 8960, height: 2880 }), { x: 0, y: 0, width: 3840, height: 2160 });
});

test('names the Linux you run', () => {
  assert.strictEqual(linux.distroName('NAME="CachyOS Linux"\nPRETTY_NAME="CachyOS"\nID=cachyos'), 'CachyOS');
  assert.strictEqual(linux.distroName(''), 'Linux');
});

test('CPU temperature from the sensor files', () => {
  const root = tmp('hwmon');
  const chip = (dir, files) => { fs.mkdirSync(path.join(root, dir)); for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(root, dir, f), `${v}\n`); };
  chip('hwmon0', { name: 'nvme', temp1_input: 41850, temp1_label: 'Composite' });
  chip('hwmon1', { name: 'k10temp', temp1_input: 54250, temp1_label: 'Tctl' });
  assert.deepStrictEqual(sys.cpuTemps(root), { source: 'k10temp', sensors: ['Tctl: 54 °C'] });
  assert.match(sys.cpuTemps(path.join(root, 'nope')), /isn't available/);
});

test('btrfs: one drive with many folders is listed once', () => {
  const g = 1024 ** 3;
  const drives = sys.parseDf(`Filesystem Type 1B-blocks Used Avail Mounted on
dev devtmpfs 100 0 100 /dev
/dev/nvme0n1p2 btrfs ${1000 * g} ${250 * g} ${750 * g} /home
/dev/nvme0n1p2 btrfs ${1000 * g} ${250 * g} ${750 * g} /
/dev/nvme0n1p1 vfat ${2 * g} ${g} ${g} /boot
/dev/sda1 ntfs3 ${10 * g} ${g} ${9 * g} /mnt/My Games\n`);
  assert.deepStrictEqual(drives.map((d) => [d.folder, d.usedPercent]), [['/', 25], ['/boot', 50], ['/mnt/My Games', 10]]);
});

test('reads lsblk, ps, nmcli and ss', () => {
  assert.deepStrictEqual(sys.parseLsblk(JSON.stringify({ blockdevices: [
    { name: 'nvme0n1', model: 'Samsung SSD 990', size: 1024 ** 3, rota: false, tran: 'nvme', type: 'disk' },
    { name: 'zram0', model: null, size: 9, rota: false, tran: null, type: 'disk' }] })),
  [{ name: 'Samsung SSD 990', type: 'SSD NVME', size: '1.0 GB' }]);
  assert.deepStrictEqual(sys.parsePs('   812 2097152  340 llama-server\n    90   1024    2 Web Content\n'),
    ['llama-server (pid 812): 2048 MB RAM, 340 s CPU', 'Web Content (pid 90): 1 MB RAM, 2 s CPU']);
  assert.deepStrictEqual(sys.parseWifi('no:Other:40:1:2412 MHz:130 Mbit/s\nyes:Cat\\:Net:82:36:5180 MHz:540 Mbit/s'),
    { network: 'Cat:Net', signal: '82%', channel: '36', band: '5180 MHz', speed: '540 Mbit/s' });
  assert.deepStrictEqual(sys.parseSs(`LISTEN 0 512 127.0.0.1:9931 0.0.0.0:* users:(("llama-server",pid=812,fd=3))
LISTEN 0 128 0.0.0.0:22 0.0.0.0:*
LISTEN 0 128 [::]:22 [::]:*`), ['port 22 (whole network): ? (another user\'s program)', 'port 9931 (127.0.0.1): llama-server']);
});

test('llama.cpp updates on Linux: the right download, and hands off pacman\'s and your own builds', { skip: process.platform === 'win32' }, () => {
  const names = ['llama-b12939-bin-ubuntu-x64.tar.gz', 'llama-b12939-bin-ubuntu-arm64.tar.gz', 'llama-b12939-bin-ubuntu-vulkan-x64.tar.gz',
    'llama-b12939-bin-ubuntu-cuda-12.8-x64.tar.gz', 'cudart-llama-b12939-bin-ubuntu-cuda-12.8-x64.tar.gz',
    'llama-b12939-bin-ubuntu-cuda-13.5-x64.tar.gz', 'cudart-llama-b12939-bin-ubuntu-cuda-13.5-x64.tar.gz', 'llama-b12939-bin-win-cuda-13.5-x64.zip',
    'llama-b12939-bin-ubuntu-rocm-10.0-x64.tar.gz'];
  const rel = { assets: names.map((name) => ({ name, browser_download_url: name })) };
  const pick = (files) => up.assetsFor(rel, up.flavorOf(files))?.map((a) => a.name);
  assert.deepStrictEqual(pick(['libggml-base.so', 'libggml-cuda.so', 'libcublas.so.13']), [names[5], names[6]]);
  assert.deepStrictEqual(pick(['libggml-cuda.so', 'libcudart.so.12']), [names[3], names[4]]);
  assert.deepStrictEqual(pick(['libggml-vulkan.so']), [names[2]]);
  assert.deepStrictEqual(pick(['libggml-base.so', 'libggml-hip.so']), [names[8]]);
  assert.deepStrictEqual(pick(['libggml-base.so', 'libggml-cpu-zen4.so']), [names[0]]);

  assert.match(up.managedBy('/usr/bin/llama-server', { linux: true }), /pacman -Syu/);
  const dir = tmp('llama');
  const exe = path.join(dir, 'llama-server');
  fs.writeFileSync(exe, '');
  assert.match(up.managedBy(exe, { linux: true }), /built it yourself/);
  fs.writeFileSync(path.join(dir, 'libggml-base.so'), '');
  assert.strictEqual(up.managedBy(exe, { linux: true }), '', 'a download from llama.cpp: the app may update it');
});
