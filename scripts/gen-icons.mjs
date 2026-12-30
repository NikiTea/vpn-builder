import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Minimal CRC32 table for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function encodeIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...pngBuffers.map((p) => p.png)]);
}

// Same crisp geometric shield renderer as src/main/appIcon.ts
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function sdRoundedBox(x, y, hx, hy, r) {
  const qx = Math.abs(x) - (hx - r);
  const qy = Math.abs(y) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}
function sdShield(nx, ny) {
  const ax = Math.abs(nx);
  const topY = -0.52 + 0.14 * ax * ax;
  const topDist = topY - ny;
  const t = clamp01((ny + 0.04) / 0.66);
  const halfW = ny <= -0.04 ? lerp(0.52, 0.49, clamp01((ny + 0.52) / 0.48)) : 0.49 * Math.pow(1 - t, 0.72);
  const sideDist = ax - halfW;
  const bottomDist = ny - 0.62;
  const d = Math.max(topDist, sideDist, bottomDist);
  if (topDist > -0.10 && sideDist > -0.10) {
    const ox = Math.max(sideDist + 0.08, 0);
    const oy = Math.max(topDist + 0.08, 0);
    return Math.hypot(ox, oy) - 0.08;
  }
  return d;
}

function renderRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 2.0 / size;
  for (let py = 0; py < size; py++) {
    const ny = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const nx = ((px + 0.5) / size) * 2 - 1;
      const boxDist = sdRoundedBox(nx, ny, 0.90, 0.90, 0.44);
      const a = clamp01(0.5 - boxDist / aa);
      const gradT = clamp01((-ny * 0.75 + nx * 0.25 + 1.0) / 2.0);
      let r = lerp(11, 24, gradT);
      let g = lerp(16, 40, gradT);
      let b = lerp(30, 74, gradT);
      const centerGlow = Math.max(0, 1 - Math.hypot(nx, ny + 0.04) / 0.88);
      const glow2 = centerGlow * centerGlow;
      r = lerp(r, 34, glow2 * 0.34);
      g = lerp(g, 165, glow2 * 0.36);
      b = lerp(b, 240, glow2 * 0.48);
      if (boxDist < 0 && boxDist > -0.055) {
        const rim = clamp01(1 - Math.abs(boxDist + 0.025) / 0.028);
        const topHighlight = clamp01((-ny + 0.6) / 1.4);
        r = lerp(r, 180, rim * (0.14 + 0.20 * topHighlight));
        g = lerp(g, 210, rim * (0.16 + 0.22 * topHighlight));
        b = lerp(b, 245, rim * (0.20 + 0.24 * topHighlight));
      }
      const shieldMask = clamp01(0.5 - sdShield(nx, ny) / (aa * 1.15));
      if (shieldMask > 0) {
        const vDist = Math.min(
          distToSegment(nx, ny, -0.23, -0.17, 0.0, 0.22),
          distToSegment(nx, ny, 0.0, 0.22, 0.23, -0.17)
        );
        const vStroke = size <= 20 ? 0.115 : 0.092;
        const vCut = clamp01(0.5 - (vDist - vStroke) / (aa * 1.1));
        const sgT = clamp01((ny + 0.52) / 1.15);
        const sr = lerp(252, 206, sgT);
        const sg = lerp(254, 224, sgT);
        const sb = lerp(255, 246, sgT);
        r = lerp(r, lerp(sr, 13, vCut * 0.94), shieldMask);
        g = lerp(g, lerp(sg, 20, vCut * 0.94), shieldMask);
        b = lerp(b, lerp(sb, 34, vCut * 0.94), shieldMask);
      }
      const off = (py * size + px) * 4;
      buf[off] = Math.round(r);
      buf[off + 1] = Math.round(g);
      buf[off + 2] = Math.round(b);
      buf[off + 3] = Math.round(a * 255);
    }
  }
  return buf;
}

const buildDir = path.resolve(process.cwd(), 'build');
fs.mkdirSync(buildDir, { recursive: true });

const png512 = encodePng(512, 512, renderRgba(512));
fs.writeFileSync(path.join(buildDir, 'icon.png'), png512);

const icoSizes = [16, 24, 32, 48, 64, 256];
const icoPngs = icoSizes.map((size) => ({ size, png: encodePng(size, size, renderRgba(size)) }));
fs.writeFileSync(path.join(buildDir, 'icon.ico'), encodeIco(icoPngs));

console.log(`Generated build/icon.png (${(png512.length / 1024).toFixed(1)} KB) and build/icon.ico (${icoSizes.join('/')} px)`);
