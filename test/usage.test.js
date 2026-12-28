// test/usage.test.js
// 📊 The memory chip, tray/taskbar hover text and the 📥 taskbar download bar.
const test = require('node:test');
const assert = require('node:assert');
const usage = require('../src/local/usage');

const models = [
  { name: 'UD-IQ4_XS', capabilities: ['completion', 'tools', 'vision'], status: 'loaded' },
  { name: 'embeddinggemma', capabilities: ['embedding'], status: 'loaded' },
  { name: 'Qwen3-8B', capabilities: ['completion'], status: 'unloaded' },
  { name: 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL', capabilities: ['completion'], status: 'downloading', progress: { done: 3e9, total: 6e9 } }
];
const fakeVram = async () => ({ name: 'NVIDIA GeForce RTX 3090', usedGB: 21.3, totalGB: 24 });

test('the snapshot lists loaded chat models, downloads, RAM and VRAM', async () => {
  const snap = await usage.snapshot(models, fakeVram);
  assert.deepStrictEqual(snap.loaded, ['UD-IQ4_XS']); // the memory-search model isn't counted as a chat model
  assert.strictEqual(snap.memoryModel, true);
  assert.deepStrictEqual(snap.downloads, [{ name: 'unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL', done: 3e9, total: 6e9 }]);
  assert.ok(snap.ram.totalGB > 0 && snap.ram.usedGB > 0);
  assert.strictEqual(usage.downloadFraction(snap), 0.5);
  const tip = usage.tooltip(snap);
  assert.match(tip, /^Angry Blob Cat\nRAM [\d.]+\/[\d.]+ GB · VRAM 21\.3\/24 GB\nLoaded: UD-IQ4_XS\nDownloading 50%$/);
  assert.ok(tip.length <= 127); // Windows cuts tray tooltips at 127 characters
});

test('no graphics card, nothing loaded, nothing downloading', async () => {
  const snap = await usage.snapshot([], async () => null);
  assert.strictEqual(snap.vram, null);
  assert.strictEqual(usage.downloadFraction(snap), -1); // taskbar bar off
  assert.match(usage.tooltip(snap), /No chat model loaded/);
  assert.doesNotMatch(usage.memLine(snap), /VRAM/);
});

test('long names are shortened and long tooltips cut', async () => {
  assert.strictEqual(usage.shortName('unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL'), 'Qwen3.5-9B');
  assert.strictEqual(usage.shortName('UD-IQ4_XS'), 'UD-IQ4_XS');
  const many = Array.from({ length: 10 }, (_, i) => ({ name: `org/Very-Long-Model-Name-${i}-GGUF:Q4`, status: 'loaded', capabilities: [] }));
  assert.ok(usage.tooltip(await usage.snapshot(many, fakeVram)).length <= 127);
  // A download whose size isn't known yet: "busy" bar.
  assert.strictEqual(usage.downloadFraction(await usage.snapshot([{ name: 'a/b', status: 'downloading' }], fakeVram)), 2);
});
