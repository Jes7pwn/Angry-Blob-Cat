// test/tauri-shim.test.js
// Pieces of the Tauri preview's pretend Electron (src/host) that need no Rust.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { Bitmap, crc32 } = require('../src/host/bitmap');
const shim = require('../src/host/electron-shim');

// Read a PNG back: size from IHDR, pixels from IDAT (filter 0 rows only, which is what we write).
function readPng(buf) {
  assert.deepStrictEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8; let width = 0; let height = 0; const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('ascii', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    assert.strictEqual(buf.readUInt32BE(at + 8 + len), crc32(buf.subarray(at + 4, at + 8 + len)), `${type} checksum`);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) raw.copy(rgba, y * width * 4, y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1));
  return { width, height, rgba };
}

test('screenshots: a picture shrinks by averaging and saves as a real PNG', () => {
  // 4×2: left half red, right half blue.
  const px = Buffer.alloc(4 * 2 * 4);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) px.set(x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * 4 + x) * 4);
  const img = new Bitmap(4, 2, px);
  const small = img.resize({ width: 2 });
  assert.deepStrictEqual(small.getSize(), { width: 2, height: 1 });
  const png = readPng(small.toPNG());
  assert.deepStrictEqual([...png.rgba], [255, 0, 0, 255, 0, 0, 255, 255]);
  assert.deepStrictEqual(img.fitInside({ width: 1, height: 1 }).getSize(), { width: 1, height: 1 });
  assert.strictEqual(img.fitInside({ width: 100, height: 100 }), img); // never grows
  assert.match(img.toDataURL(), /^data:image\/png;base64,/);
});

test('page schemes: main.js answers abc3d:// requests through protocol.handle', async () => {
  const ses = shim.session.fromPartition('preview3d-test');
  assert.strictEqual(shim.session.fromPartition('preview3d-test'), ses); // same partition, same session
  ses.protocol.handle('abc3d', async (request) => {
    const url = new URL(request.url);
    if (request.method === 'POST') return new Response(JSON.stringify({ got: await request.text() }), { headers: { 'content-type': 'application/json' } });
    return url.pathname === '/viewer.html' ? new Response('<p>hi</p>', { headers: { 'content-type': 'text/html' } }) : new Response('no', { status: 404 });
  });
  const page = await shim._protocolRequest({ method: 'GET', url: 'abc3d://app/viewer.html', headers: {} });
  assert.strictEqual(page.status, 200);
  assert.strictEqual(page.headers['content-type'], 'text/html');
  assert.strictEqual(Buffer.from(page.body, 'base64').toString(), '<p>hi</p>');
  const post = await shim._protocolRequest({ method: 'POST', url: 'abc3d://app/edits/x', headers: {}, body: Buffer.from('moved').toString('base64') });
  assert.deepStrictEqual(JSON.parse(Buffer.from(post.body, 'base64')), { got: 'moved' });
  assert.strictEqual((await shim._protocolRequest({ method: 'GET', url: 'nope://x/y' })).status, 404);
  // The music window's "look like Chrome" call works, and unknown session calls don't crash.
  ses.setUserAgent('Test UA');
  assert.strictEqual(ses.getUserAgent(), 'Test UA');
  assert.doesNotThrow(() => ses.someFutureThing());
});
