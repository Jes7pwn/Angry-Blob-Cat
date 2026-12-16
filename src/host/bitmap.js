// src/host/bitmap.js
//
// 🖼️ A tiny stand-in for Electron's NativeImage, for screenshots.
//
//   Rust (xcap) ──raw RGBA file──► Bitmap ──resize()──► Bitmap ──toPNG()──► PNG bytes
//
// Electron's resize() and toPNG() answer right away (no await), so both are
// done here in plain JavaScript: an area-average shrink and a PNG writer
// using Node's built-in zlib.
'use strict';

const zlib = require('zlib');

// CRC-32, the checksum every PNG chunk ends with.
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// RGBA pixels → PNG file bytes (filter "none" on every row: simple and fast enough).
function encodePng(width, height, rgba) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // 8 bits per channel
  head[9] = 6; // RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (width * 4 + 1);
    rows[at] = 0;
    rgba.copy(rows, at + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(rows, { level: 6 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// Shrink by averaging every source pixel that falls into each new pixel (sharp text, no moiré).
function shrink(src, sw, sh, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4);
  const fx = sw / dw;
  const fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * fy);
    const y1 = Math.max(y0 + 1, Math.min(sh, Math.floor((y + 1) * fy)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * fx);
      const x1 = Math.max(x0 + 1, Math.min(sw, Math.floor((x + 1) * fx)));
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * sw + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) { r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * dw + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return out;
}

// Grow (rare: only when asked for a bigger picture) by picking the nearest pixel.
function grow(src, sw, sh, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
      src.copy(out, (y * dw + x) * 4, (sy * sw + sx) * 4, (sy * sw + sx) * 4 + 4);
    }
  }
  return out;
}

class Bitmap {
  constructor(width, height, rgba) { this.width = width; this.height = height; this.rgba = rgba; this._png = null; }
  isEmpty() { return !this.width || !this.height; }
  getSize() { return { width: this.width, height: this.height }; }
  getAspectRatio() { return this.height ? this.width / this.height : 1; }
  // Electron: give width, height or both; a missing side keeps the shape.
  resize({ width, height } = {}) {
    if (this.isEmpty()) return this;
    const w = Math.max(1, Math.round(width || (height ? (height * this.width) / this.height : this.width)));
    const h = Math.max(1, Math.round(height || (width ? (width * this.height) / this.width : this.height)));
    if (w === this.width && h === this.height) return this;
    const fn = w <= this.width && h <= this.height ? shrink : grow;
    return new Bitmap(w, h, fn(this.rgba, this.width, this.height, w, h));
  }
  // Fit inside a box, keeping the shape (what desktopCapturer does with thumbnailSize).
  fitInside(box) {
    if (!box?.width || !box?.height || this.isEmpty()) return this;
    const scale = Math.min(1, box.width / this.width, box.height / this.height);
    return scale < 1 ? this.resize({ width: Math.round(this.width * scale), height: Math.round(this.height * scale) }) : this;
  }
  toPNG() { if (!this._png) this._png = encodePng(this.width, this.height, this.rgba); return this._png; }
  toDataURL() { return `data:image/png;base64,${this.toPNG().toString('base64')}`; }
  toBitmap() { return this.rgba; }
  getBitmap() { return this.rgba; }
  setTemplateImage() {}
}

module.exports = { Bitmap, encodePng, crc32 };
