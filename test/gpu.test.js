// test/gpu.test.js
// 🎮 AMD, Intel and NVIDIA cards: what llama.cpp can see, what is in the PC, and the
// "your models run on the CPU" warning. The cards here are made up; on Windows the last
// test also runs the real PowerShell script (GitHub does that on every pull request).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const gpu = require('../src/local/gpu');
const usage = require('../src/local/usage');
const system = require('../src/local/system');
const up = require('../src/local/llama-update');

const GB = 1024 ** 3;
const XTX = { name: 'AMD Radeon RX 7900 XTX', vendor: 'amd', totalBytes: 24 * GB, usedBytes: 6 * GB, loadPercent: 12, temperatureC: null, powerW: null, powerLimitW: null };
const IGPU = { ...XTX, name: 'AMD Radeon(TM) Graphics', totalBytes: 0.5 * GB };
const RTX = { ...XTX, name: 'NVIDIA GeForce RTX 3090', vendor: 'nvidia' };
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `abc-gpu-${name}-`));

test('reads llama-server --list-devices', () => {
  // The format of common_print_available_devices() in llama.cpp, December 2026.
  assert.deepStrictEqual(gpu.parseDevices('load_backend: loaded Vulkan backend\nAvailable devices:\n  Vulkan0: AMD Radeon RX 9070 XT (RADV GFX1201) (16304 MiB, 15800 MiB free)\r\n  Vulkan1: AMD Radeon(TM) Graphics (512 MiB, 400 MiB free)\n'),
    [{ id: 'Vulkan0', name: 'AMD Radeon RX 9070 XT (RADV GFX1201)', totalMiB: 16304, freeMiB: 15800 }, { id: 'Vulkan1', name: 'AMD Radeon(TM) Graphics', totalMiB: 512, freeMiB: 400 }]);
  assert.deepStrictEqual(gpu.parseDevices('Available devices:\n  (none)\n'), []);
  assert.strictEqual(gpu.parseDevices('error: invalid argument: --list-devices'), null); // can't tell
});

test('warns when a card is there but llama.cpp sees none, and says how to fix it', () => {
  const CUDA = { kind: 'cuda', major: 13, label: 'CUDA 13 (NVIDIA)' };
  const amd = gpu.warning({ devices: [], cards: [IGPU, XTX], flavor: CUDA, linux: false });
  assert.match(amd, /run on the CPU.*CUDA 13 \(NVIDIA\).*RX 7900 XTX.*winget install llama\.cpp/);
  assert.match(gpu.warning({ devices: [], cards: [XTX], flavor: { kind: 'cpu', label: 'CPU only' }, linux: true }), /ggml-vulkan/);
  assert.match(gpu.warning({ devices: [], cards: [RTX], flavor: { kind: 'cpu', label: 'CPU only' }, linux: true }), /ggml-cuda/);
  for (const flavor of [{ kind: 'vulkan', label: 'Vulkan' }, { kind: 'hip', label: 'ROCm (AMD)' }]) {
    assert.match(gpu.warning({ devices: [], cards: [XTX], flavor }), /Update your graphics driver/);
  }
});

test('says nothing when all is well, or when it can\'t be sure', () => {
  const quiet = (x) => assert.strictEqual(gpu.warning({ devices: [], cards: [XTX], ...x }), '');
  quiet({ devices: [{ id: 'Vulkan0' }] });
  quiet({ devices: null });               // an old llama.cpp without --list-devices
  quiet({ cards: [IGPU] });               // only the graphics built into the CPU
  quiet({ cards: [] });
  quiet({ s: { speed: { device: 'ram' } } });
  quiet({ s: { llamacpp: { manage: false } } });
  for (const extraArgs of ['-ngl 0', '--device none', '--fit on --n-gpu-layers=0']) quiet({ s: { llamacpp: { extraArgs } } });
});

test('Windows: matches the counters to the right card', () => {
  assert.strictEqual(gpu.luidName(0xD431), 'luid_0x00000000_0x0000d431');
  const data = {
    cards: [{ name: 'AMD Radeon(TM) Graphics', pnp: 'PCI\\VEN_1002&DEV_164E', total: 0.5 * GB, luids: [0x1111] },
      { name: 'AMD Radeon RX 7900 XTX', pnp: 'PCI\\VEN_1002&DEV_744C', total: 24 * GB, luids: [0xD431] }],
    mem: [{ id: 'luid_0x00000000_0x00001111_phys_0', used: 0.4 * GB }, { id: 'luid_0x00000000_0x0000D431_phys_0', used: 20 * GB }],
    load: [{ id: 'pid_10_luid_0x00000000_0x0000D431_phys_0_eng_1_engtype_Compute', percent: 40 },
      { id: 'pid_11_luid_0x00000000_0x0000D431_phys_0_eng_1_engtype_Compute', percent: 30 },
      { id: 'pid_10_luid_0x00000000_0x0000D431_phys_0_eng_0_engtype_3D', percent: 5 }]
  };
  const card = gpu.bestCard(gpu.parseWindows(data));
  assert.deepStrictEqual([card.name, card.vendor, card.usedBytes, card.loadPercent], ['AMD Radeon RX 7900 XTX', 'amd', 20 * GB, 70]);
  // LUIDs unknown: fine with one card, and never a guess with two.
  const [one] = gpu.parseWindows({ cards: { ...data.cards[1], luids: null }, mem: data.mem[1], load: [] });
  assert.deepStrictEqual([one.usedBytes, one.loadPercent], [20 * GB, 0]);
  assert.strictEqual(gpu.parseWindows({ ...data, cards: data.cards.map((c) => ({ ...c, luids: [] })) })[1].usedBytes, null);
});

test('Linux: reads the amdgpu driver\'s files', async () => {
  const root = tmp('drm');
  const put = (f, v) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), `${v}\n`); };
  for (const [f, v] of Object.entries({ vendor: '0x1002', mem_info_vram_total: 24 * GB, mem_info_vram_used: 6 * GB, gpu_busy_percent: 12,
    'hwmon/hwmon3/temp1_input': 51000, 'hwmon/hwmon3/power1_average': 88000000, 'hwmon/hwmon3/power1_cap': 339000000 })) put(`card1/device/${f}`, v);
  put('card1-DP-1/status', 'connected'); // a screen, not a card
  put('card0/device/vendor', '0x1234');  // a virtual screen
  assert.deepStrictEqual(await gpu.readLinux(root, async () => XTX.name), [{ ...XTX, temperatureC: 51, powerW: 88, powerLimitW: 339 }]);
  assert.deepStrictEqual(await gpu.readLinux(path.join(root, 'nope')), []);
  assert.strictEqual(gpu.parseLspci('03:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 31 [Radeon RX 7900 XT/7900 XTX]" -rc8 "XFX" "Device 7901"'), 'Radeon RX 7900 XT/7900 XTX');
});

test('the memory chip and the hardware check show an AMD card', async () => {
  assert.deepStrictEqual(await usage.readOther(async () => [IGPU, XTX], 1), { name: XTX.name, usedGB: 6, totalGB: 24 });
  assert.strictEqual(await usage.readOther(async () => [IGPU], 1e9), null);
  assert.deepStrictEqual(system.cardReadings([XTX]), [{ name: XTX.name, loadPercent: 12, vram: '6.0 of 24.0 GB' }]);
});

test('two kinds of llama.cpp in one folder: the one that sees a card decides the update', () => {
  const dir = tmp('mixed');
  for (const f of ['llama-server.exe', 'ggml-cuda.dll', 'cublas64_13.dll', 'ggml-vulkan.dll']) fs.writeFileSync(path.join(dir, f), '');
  const exe = path.join(dir, 'llama-server.exe');
  const kind = (...ids) => up.flavorOfExe(exe, ids.map((id) => ({ id }))).kind;
  assert.strictEqual(kind('Vulkan0'), 'vulkan');         // AMD
  assert.strictEqual(kind('CUDA0', 'Vulkan0'), 'cuda');  // NVIDIA: both work, CUDA is faster
  assert.strictEqual(kind(), 'cuda');                    // nothing known: as before
  assert.strictEqual(up.flavorOfExe('C:\\Users\\D\\AppData\\Local\\Microsoft\\WinGet\\Links\\llama-server.exe').kind, 'vulkan');
});

test('Windows: the real script runs and answers', { skip: process.platform !== 'win32' && 'Windows only' }, async (t) => {
  const cards = await gpu.readCards({ load: true });
  t.diagnostic(JSON.stringify(cards));
  assert.ok(Array.isArray(cards));
  for (const c of cards) assert.ok(c.name && c.totalBytes >= 0);
});
