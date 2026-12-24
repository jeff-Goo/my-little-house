// make-icon.mjs - paints the storybook icon and writes house.ico (16 to 256 px, PNG inside). Node's own modules only.
//   node desktop/win/make-icon.mjs [output.ico]
// The same twilight, cream walls, golden windows and seven-coloured round window as desktop/mac/make-icon.swift, with
// snow. Each size is painted for itself; the small ones have fewer and larger shapes instead of a shrunken picture.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SIZES = [16, 32, 48, 64, 128, 256];

// MARK: painting. The canvas is 1024 x 1024 with y down; a shape is a test for one point.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const gradient = (stops, t) => {
  for (let i = 1; i < stops.length; i++) {
    const [at, colour] = stops[i], [from, before] = stops[i - 1];
    if (t <= at) return mix(before, colour, clamp((t - from) / (at - from), 0, 1));
  }
  return stops.at(-1)[1];
};
const inEllipse = (x, y, cx, cy, rx, ry = rx) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
/// Distance to a rounded rectangle's edge, negative inside.
const roundRect = (x, y, left, top, right, bottom, r) => {
  const dx = Math.abs(x - (left + right) / 2) - (right - left) / 2 + r;
  const dy = Math.abs(y - (top + bottom) / 2) - (bottom - top) / 2 + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
/// Distance to a doorway with a round top, negative inside.
const arch = (x, y, cx, spring, r, bottom) => (y < spring ? Math.hypot(x - cx, y - spring) - r : Math.max(Math.abs(x - cx) - r, y - bottom));

const SKY = [[0, [28, 22, 54]], [0.42, [74, 44, 88]], [0.78, [196, 114, 96]], [1, [248, 198, 134]]];
const SNOW = [[0, [255, 255, 255]], [1, [205, 217, 240]]];
const LIGHT = [[0, [255, 247, 206]], [1, [255, 184, 82]]];
const RAINBOW = [[255, 107, 107], [255, 169, 77], [255, 224, 102], [105, 219, 124], [77, 171, 247], [116, 143, 252], [218, 119, 242]];
const WOOD = [128, 70, 48], GOLD = [255, 214, 140];
const STARS = [[220, 214, 9], [330, 150, 6], [168, 372, 6], [430, 196, 5], [850, 410, 7], [606, 158, 6]];
const FLAKES = [[150, 520, 11], [250, 330, 9], [876, 560, 11], [800, 300, 9], [186, 676, 9], [846, 700, 10], [640, 252, 8]];

const roofTop = x => 262 + Math.abs(x - 512) * 0.78;

/// The colour of one point as [r, g, b], or null outside the tile.
function paint(px, py, size) {
  const small = size <= 32, tiny = size <= 16;
  const edge = small ? 8 : 40;
  const tile = roundRect(px, py, edge, edge, 1024 - edge, 1024 - edge, small ? 190 : 208);
  if (tile > 0) return null;

  let c = gradient(SKY, (py - edge) / (1024 - 2 * edge));
  const over = (colour, alpha = 1) => { c = alpha >= 1 ? colour : mix(c, colour, alpha); };

  if (!small) {
    for (const [sx, sy, r] of STARS) if (inEllipse(px, py, sx, sy, r)) over([255, 244, 214], 0.95);
    if (inEllipse(px, py, 772, 226, 58) && !inEllipse(px, py, 800, 208, 52)) over([255, 232, 168]);
  }

  // Small icons: the house comes closer.
  const zoom = tiny ? 1.36 : small ? 1.26 : 1.06;
  const x = 512 + (px - 512) / zoom, y = (small ? 560 : 580) + (py - (small ? 540 : 580)) / zoom;

  // The light around the house, then the snowy hills it stands on.
  over([255, 210, 128], 0.6 * clamp(1 - Math.hypot(x - 512, (y - 590) * 1.1) / 400, 0, 1));
  if (inEllipse(x, y, 250, 1010, 640, 270)) over([150, 160, 205]);
  if (inEllipse(x, y, 700, 1030, 720, 270)) over(gradient(SNOW, (y - 760) / 260));

  // Chimney, behind the roof.
  if (!tiny) {
    if (x > 308 && x < 374 && y > 262 && y < 440) over([142, 62, 58]);
    if (roundRect(x, y, 296, 236, 386, 282, 22) < 0) over([250, 252, 255]);
  }

  // Walls with a shade under the eaves, and the wooden sill in the snow.
  if (roundRect(x, y, 276, 440, 748, 812, 14) < 0) {
    over(gradient([[0, [214, 180, 158]], [0.3, [250, 236, 214]], [1, [255, 226, 184]]], (y - 480) / 200));
  }
  if (roundRect(x, y, 262, 786, 762, 822, 12) < 0) over([116, 74, 54]);

  // Roof: terracotta, under a thick cap of snow with a soft, uneven lower edge.
  const down = y - roofTop(x), aside = Math.abs(x - 512);
  if (down > 0 && y < 508 && aside < 312) over(gradient([[0, [196, 82, 70]], [1, [150, 52, 56]]], (y - 300) / 200));
  if (!small && y >= 498 && y < 512 && aside < 314) over(GOLD);
  const drift = (small ? 70 : 62) + (small ? 0 : 15 * Math.sin(x / 21) + 8 * Math.sin(x / 9 + 1));
  const ends = clamp((336 - aside) / 30, 0, 1);       // rounded at the eaves
  if (aside < 336 && down > -34 * Math.sqrt(ends) && down < drift * Math.sqrt(ends)) over(gradient(SNOW, clamp((down + 34) / (drift + 34), 0, 1) ** 1.6));

  const bars = (cx, cy, w) => Math.abs(x - cx) < w || Math.abs(y - cy) < w;
  if (small) {
    // One great golden window.
    const half = tiny ? 96 : 112, top = tiny ? 556 : 540, bottom = tiny ? 748 : 762;
    const d = roundRect(x, y, 512 - half, top, 512 + half, bottom, 26);
    if (d < (tiny ? 46 : 24)) over(WOOD);
    if (d < 0) over(gradient(LIGHT, (y - top) / (bottom - top)));
    if (d < 0 && !tiny && bars(512, (top + bottom) / 2, 13)) over(WOOD);
    return c;
  }

  // The round window of the seven doors, in the gable.
  const eye = Math.hypot(x - 512, y - 422);
  if (eye < 60) over(GOLD);
  if (eye < 48) over(RAINBOW[clamp(Math.floor((x - 464) / (96 / 7)), 0, 6)]);

  // The door and two windows, all lit.
  const door = arch(x, y, 512, 632, 68, 786);
  if (door < 0) over([255, 200, 110], 0.5);
  if (door < 6) over(WOOD);
  if (door < -9) over(gradient(LIGHT, (y - 570) / 216));
  if (inEllipse(x, y, 548, 700, 9)) over(WOOD);
  for (const cx of [362, 662]) {
    const pane = roundRect(x, y, cx - 48, 580, cx + 48, 700, 14);
    if (pane < 40) over([255, 206, 120], 0.45 * (1 - Math.max(pane, 0) / 40));
    if (pane < 8) over(WOOD);
    if (pane < -3) over(gradient(LIGHT, (y - 580) / 120));
    if (pane < -3 && bars(cx, 640, size >= 128 ? 5 : 8)) over(WOOD);
    if (roundRect(x, y, cx - 62, 698, cx + 62, 722, 12) < 0) over([250, 252, 255]);
  }

  // Snow against the wall, and snow in the air.
  if (inEllipse(x, y, 330, 842, 150, 42) || inEllipse(x, y, 706, 846, 160, 46)) over(gradient(SNOW, (y - 800) / 220));
  for (const [fx, fy, r] of FLAKES) if (inEllipse(px, py, fx, fy, size >= 128 ? r : r * 1.6)) over([255, 255, 255], 0.9);

  if (tile > -13) over(GOLD, 0.5);
  return c;
}

/// RGBA, each pixel the mean of n x n points.
function render(size) {
  const n = size >= 128 ? 5 : 10, step = 1024 / size, out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, hits = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const c = paint((px + (i + 0.5) / n) * step, (py + (j + 0.5) / n) * step, size);
          if (c) { r += c[0]; g += c[1]; b += c[2]; hits++; }
        }
      }
      if (hits) out.set([r / hits, g / hits, b / hits, (hits / (n * n)) * 255].map(v => clamp(Math.round(v), 0, 255)), (py * size + px) * 4);
    }
  }
  return out;
}

// MARK: files

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = bytes => {
  let c = 0xFFFFFFFF;
  for (const b of bytes) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
};
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function png(size, rgba) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);                       // 8 bits, RGBA
  const stride = size * 4, rows = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    const at = y * (stride + 1);
    rows[at] = y ? 2 : 0;                             // each row as the difference to the one above
    for (let i = 0; i < stride; i++) rows[at + 1 + i] = rgba[y * stride + i] - (y ? rgba[(y - 1) * stride + i] : 0);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);                           // an icon, not a cursor
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = size % 256;             // 0 stands for 256
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(image => image.data)]);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(process.argv[2] ?? path.join(here, 'house.ico'));
const file = ico(SIZES.map(size => ({ size, data: png(size, render(size)) })));
fs.writeFileSync(target, file);
console.log(`Painted ${SIZES.join(', ')} px into ${target} (${Math.round(file.length / 1024)} KB)`);
