import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; }
function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}
function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}
function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}
function inDiamond(x, y) { return Math.abs(x) * 1.15 + Math.abs(y) * 0.88 < 0.34; }
function inHeart(x, y) {
  const nx = x * 1.18, ny = -y * 1.18 + 0.08;
  const a = nx * nx + ny * ny - 0.24;
  return a * a * a - nx * nx * ny * ny * ny < 0;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2e, 0x4d, 0x3f];
  const bgDark = [0x18, 0x2c, 0x23];
  const cardBack = [0xf2, 0xed, 0xe1];
  const cardFront = [0xfb, 0xf9, 0xf4];
  const border = [0xc9, 0xc0, 0xae];
  const crimson = [0xb8, 0x32, 0x27];
  const gold = [0xd9, 0xa2, 0x26];
  const pine = [0x2e, 0x4d, 0x3f];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const t = Math.min(1, Math.hypot(u - 0.5, v - 0.5) / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.68,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.68,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.68
          ];

          // Canasta stacked 7-card basket motif with Red-3 left, Natural Red Canasta center, Wild Star right
          const cards = [
            { cx: 0.30, cy: 0.54, deg: -20, fill: cardBack, sym: 'red3' },
            { cx: 0.43, cy: 0.49, deg: -6,  fill: cardFront, sym: 'heart' },
            { cx: 0.57, cy: 0.48, deg: 6,   fill: cardFront, sym: 'canasta' },
            { cx: 0.70, cy: 0.54, deg: 20,  fill: cardFront, sym: 'wild' }
          ];
          for (const c of cards) {
            const [lx, ly] = rot(u, v, c.cx, c.cy, c.deg);
            const dSh = roundedRect(lx - 0.012, ly - 0.012, c.cx, c.cy, 0.135, 0.225, 0.028);
            const d = roundedRect(lx, ly, c.cx, c.cy, 0.135, 0.225, 0.028);
            if (dSh < 0 && d >= 0) col = [col[0] * 0.65, col[1] * 0.65, col[2] * 0.65];
            if (d < 0) {
              col = d > -0.009 ? border : c.fill;
              if (c.sym === 'canasta' && d < -0.018 && d > -0.032) col = crimson;
              if (c.sym === 'wild' && d < -0.018 && d > -0.032) col = gold;
              if (c.sym === 'red3' && inDiamond((lx - c.cx) / 0.24, (ly - c.cy) / 0.24)) col = crimson;
              if (c.sym === 'heart' && inHeart((lx - c.cx) / 0.22, (ly - c.cy) / 0.22)) col = crimson;
              if (c.sym === 'canasta') {
                // Bold horizontal red-and-gold Canasta ribbon band
                if (Math.abs(ly - c.cy) < 0.05 && Math.abs(lx - c.cx) < 0.095) col = crimson;
                if (Math.abs(ly - c.cy) < 0.022 && Math.abs(lx - c.cx) < 0.072) col = gold;
              }
              if (c.sym === 'wild') {
                const rad = Math.hypot(lx - c.cx, ly - c.cy);
                if (rad < 0.058) col = gold;
                if (rad < 0.028) col = pine;
              }
            }
          }
          // Subtle bottom crimson+gold basket bar symbolizing the 7-card Red Canasta (+500)
          if (Math.abs(u - 0.5) < 0.28 && v > 0.78 && v < 0.84) col = crimson;
          if (Math.abs(u - 0.5) < 0.18 && v > 0.798 && v < 0.822) col = gold;

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) writeFileSync(`icons/app-${n}.png`, renderPNG(n));
console.log('Generated canasta icons: 180, 192, 512');
