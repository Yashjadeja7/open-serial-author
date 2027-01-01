'use strict';
// How big a picture is, read from the first bytes of its file: { width, height } in pixels, or null.
// For the picture list of a comic (lib/build.js), so readers' apps can keep its place before it loads.
const ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, to));
const be16 = (b, p) => b[p] * 256 + b[p + 1];
const be32 = (b, p) => be16(b, p) * 65536 + be16(b, p + 2);
const le16 = (b, p) => b[p] + b[p + 1] * 256;
const le24 = (b, p) => le16(b, p) + b[p + 2] * 65536;

function jpeg(b) {
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; } // padding
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
    // "Start of frame", whichever way it was compressed. C4, C8 and CC are tables, not frames.
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [be16(b, p + 7), be16(b, p + 5)];
    if (m === 0xda) return null;
    p += 2 + be16(b, p + 2);
  }
  return null;
}
function webp(b) {
  const kind = ascii(b, 12, 16);
  if (kind === 'VP8X') return [le24(b, 24) + 1, le24(b, 27) + 1];
  if (kind === 'VP8 ') return [le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff];
  if (kind === 'VP8L') return [1 + (le16(b, 21) & 0x3fff), 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10))];
  return null;
}
function svg(b) {
  const tag = /<svg\b[^>]*>/i.exec(Buffer.from(b).toString('utf8').slice(0, 20000));
  if (!tag) return null;
  const px = (name) => { const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, 'i').exec(tag[0]); return m ? Number(m[1]) : 0; };
  const box = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag[0]);
  return px('width') && px('height') ? [px('width'), px('height')] : box ? [Number(box[1]), Number(box[2])] : null;
}

const sizes = new WeakMap(); // each file is read once, however often the comic is built
function sizeOf(bytes) {
  if (sizes.has(bytes)) return sizes.get(bytes);
  const b = bytes;
  const wh = b[0] === 0xff && b[1] === 0xd8 ? jpeg(b)
    : b[0] === 0x89 && ascii(b, 1, 4) === 'PNG' ? [be32(b, 16), be32(b, 20)]
      : ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' ? webp(b)
        : ascii(b, 0, 3) === 'GIF' ? [le16(b, 6), le16(b, 8)] : svg(b);
  const [width, height] = (wh || []).map(Math.round);
  const size = width > 0 && height > 0 && width < 65536 && height < 65536 ? { width, height } : null;
  sizes.set(bytes, size);
  return size;
}

module.exports = { sizeOf };
