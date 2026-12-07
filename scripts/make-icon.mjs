/*
 * Genera media/icon.png (256×256): tarjetas de izquierda a derecha unidas por flechas, como la vista.
 * Sin dependencias: dibuja con formas por distancia, suaviza con 4×4 muestras por píxel y codifica el PNG con zlib.
 *   node scripts/make-icon.mjs
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 256;
const SS = 4;

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];
const BG = hex('#1b1f2a');
const BODY = hex('#2a3040');
const LINE = hex('#5c6478');
const ARROW = hex('#9aa3b5');
const PURPLE = hex('#b180d7');
const BLUE = hex('#75beff');
const ORANGE = hex('#ee9d28');

const inRound = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const segDist = (x, y, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
};
const inTri = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
  const s = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
  const d1 = s(x, y, ax, ay, bx, by), d2 = s(x, y, bx, by, cx, cy), d3 = s(x, y, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

// tarjetas: [x0, y0, x1, y1, color]
const W = 58, H = 50;
const cards = [
  [22, 103, 22 + W, 103 + H, PURPLE],
  [99, 50, 99 + W, 50 + H, PURPLE],
  [99, 156, 99 + W, 156 + H, BLUE],
  [176, 103, 176 + W, 103 + H, ORANGE],
];
// flechas: de borde derecho a borde izquierdo (sin tocar la punta)
const arrows = [
  [80, 128, 99, 75],
  [80, 128, 99, 181],
  [157, 75, 176, 128],
  [157, 181, 176, 128],
];

function arrowHit(x, y) {
  for (const [ax, ay, bx, by] of arrows) {
    const len = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / len, uy = (by - ay) / len;
    const head = 11;
    const hx = bx - ux * head, hy = by - uy * head;
    if (segDist(x, y, ax, ay, hx, hy) <= 2.6) return true;
    if (inTri(x, y, [bx, by], [hx - uy * 6.5, hy + ux * 6.5], [hx + uy * 6.5, hy - ux * 6.5])) return true;
  }
  return false;
}

function sample(x, y) {
  if (!inRound(x, y, 0, 0, S, S, 52)) return [0, 0, 0, 0];
  for (const [x0, y0, x1, y1, c] of cards) {
    if (!inRound(x, y, x0, y0, x1, y1, 8)) continue;
    if (!inRound(x, y, x0 + 3, y0 + 3, x1 - 3, y1 - 3, 5)) return c; // borde
    if (y < y0 + 15) return c; // cabecera
    // dos «líneas de código»
    if (inRound(x, y, x0 + 9, y0 + 22, x1 - 14, y0 + 28, 3)) return LINE;
    if (inRound(x, y, x0 + 9, y0 + 34, x1 - 24, y0 + 40, 3)) return LINE;
    return BODY;
  }
  if (arrowHit(x, y)) return ARROW;
  return BG;
}

const raw = Buffer.alloc(S * (S * 4 + 1));
for (let py = 0; py < S; py++) {
  raw[py * (S * 4 + 1)] = 0;
  for (let px = 0; px < S; px++) {
    const acc = [0, 0, 0, 0];
    for (let sy = 0; sy < SS; sy++)
      for (let sx = 0; sx < SS; sx++) {
        const c = sample(px + (sx + 0.5) / SS, py + (sy + 0.5) / SS);
        const a = c[3] / 255;
        acc[0] += c[0] * a;
        acc[1] += c[1] * a;
        acc[2] += c[2] * a;
        acc[3] += a;
      }
    const o = py * (S * 4 + 1) + 1 + px * 4;
    const a = acc[3];
    raw[o] = a ? Math.round(acc[0] / a) : 0;
    raw[o + 1] = a ? Math.round(acc[1] / a) : 0;
    raw[o + 2] = a ? Math.round(acc[2] / a) : 0;
    raw[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8; // bits
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(root, 'media/icon.png');
fs.writeFileSync(out, png);
console.log(`media/icon.png (${S}×${S}, ${png.length} bytes)`);
