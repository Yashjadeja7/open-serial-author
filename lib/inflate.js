'use strict';
// Reading ZIP files (Word .docx and .epub are ZIP files) in plain JavaScript, so the web version can
// open them too: a DEFLATE decoder (RFC 1951, after the well-known "puff" design) and a reader for the
// ZIP's central directory. Made for files nobody vouches for:
//   - every entry stops with an error past its own limit, and all entries together past a total, so a
//     small "zip bomb" can't fill the memory;
//   - only the entries asked for are decompressed;
//   - names with "..", absolute paths, encrypted entries and ZIP64 are refused.

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const fail = (message) => Object.assign(new Error(message), { status: 400 });

// Canonical Huffman code from code lengths: counts per length and symbols in code order.
function table(lengths) {
  const counts = new Uint16Array(16);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  for (let s = 0; s < lengths.length; s++) if (lengths[s]) symbols[offs[lengths[s]]++] = s;
  return { counts, symbols };
}
let FIXED = null;
function fixed() {
  if (!FIXED) {
    const l = new Uint8Array(288);
    l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
    FIXED = [table(l), table(new Uint8Array(30).fill(5))];
  }
  return FIXED;
}

// Decompress raw DEFLATE data; more than `maxOut` bytes is an error.
function inflateRaw(src, maxOut) {
  let pos = 0;
  let buf = 0;
  let cnt = 0;
  let out = new Uint8Array(Math.min(maxOut, Math.max(1024, src.length * 3)));
  let len = 0;
  const bits = (n) => {
    while (cnt < n) {
      if (pos >= src.length) throw fail('This file is damaged: its compressed data ends too soon.');
      buf |= src[pos++] << cnt;
      cnt += 8;
    }
    const v = buf & ((1 << n) - 1);
    buf >>>= n;
    cnt -= n;
    return v;
  };
  const room = (n) => {
    if (len + n > maxOut) throw fail('This file unpacks to far more than a manuscript could be, so it wasn’t opened.');
    if (len + n <= out.length) return;
    let size = out.length * 2;
    while (size < len + n) size *= 2;
    const bigger = new Uint8Array(Math.min(size, maxOut));
    bigger.set(out.subarray(0, len));
    out = bigger;
  };
  const decode = (t) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let l = 1; l < 16; l++) {
      code |= bits(1);
      const c = t.counts[l];
      if (code - c < first) return t.symbols[index + (code - first)];
      index += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    throw fail('This file is damaged (a bad compressed code).');
  };
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      buf = 0; // the rest of this byte
      cnt = 0;
      if (pos + 4 > src.length) throw fail('This file is damaged: its compressed data ends too soon.');
      const n = src[pos] | (src[pos + 1] << 8);
      if ((n ^ 0xffff) !== (src[pos + 2] | (src[pos + 3] << 8))) throw fail('This file is damaged (a bad stored block).');
      pos += 4;
      if (pos + n > src.length) throw fail('This file is damaged: its compressed data ends too soon.');
      room(n);
      out.set(src.subarray(pos, pos + n), len);
      len += n;
      pos += n;
      continue;
    }
    let lit;
    let dist;
    if (type === 1) [lit, dist] = fixed();
    else if (type === 2) {
      const nlen = bits(5) + 257;
      const ndist = bits(5) + 1;
      const ncode = bits(4) + 4;
      const cl = new Uint8Array(19);
      for (let i = 0; i < ncode; i++) cl[ORDER[i]] = bits(3);
      const clt = table(cl);
      const lengths = new Uint8Array(nlen + ndist);
      for (let i = 0; i < nlen + ndist;) {
        const sym = decode(clt);
        if (sym < 16) { lengths[i++] = sym; continue; }
        let rep = 0;
        let val = 0;
        if (sym === 16) {
          if (!i) throw fail('This file is damaged (a repeat with nothing before it).');
          val = lengths[i - 1];
          rep = 3 + bits(2);
        } else if (sym === 17) rep = 3 + bits(3);
        else rep = 11 + bits(7);
        if (i + rep > nlen + ndist) throw fail('This file is damaged (too many code lengths).');
        lengths.fill(val, i, i + rep);
        i += rep;
      }
      if (!lengths[256]) throw fail('This file is damaged (no end-of-block code).');
      lit = table(lengths.subarray(0, nlen));
      dist = table(lengths.subarray(nlen));
    } else throw fail('This file is damaged (an unknown block type).');
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) { room(1); out[len++] = sym; continue; }
      if (sym === 256) break;
      const li = sym - 257;
      if (li >= 29) throw fail('This file is damaged (a bad length).');
      const n = LBASE[li] + bits(LEXT[li]);
      const di = decode(dist);
      if (di >= 30) throw fail('This file is damaged (a bad distance).');
      const d = DBASE[di] + bits(DEXT[di]);
      if (d > len) throw fail('This file is damaged (it points before its start).');
      room(n);
      for (let k = 0; k < n; k++, len++) out[len] = out[len - d];
    }
  }
  return out.subarray(0, len);
}

// The entries of a ZIP file, read from its central directory. get(name) decompresses one entry.
const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
function openZip(bytes, { maxEntries = 5000, maxEntry = 32 * 1024 * 1024, maxTotal = 64 * 1024 * 1024 } = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (u32(b, i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw fail('This isn’t a ZIP-based file (or it is damaged).');
  const count = u16(b, end + 10);
  const cdOffset = u32(b, end + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw fail('This file uses a ZIP format this app can’t read (ZIP64).');
  if (count > maxEntries) throw fail('This file holds too many parts to be a manuscript.');
  const entries = new Map();
  const decoder = new TextDecoder('utf-8');
  let p = cdOffset;
  for (let k = 0; k < count; k++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw fail('This file is damaged (its table of contents is broken).');
    const flags = u16(b, p + 8);
    const method = u16(b, p + 10);
    const compSize = u32(b, p + 20);
    const size = u32(b, p + 24);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = decoder.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (/(^|\/)\.\.(\/|$)|^\/|\\|\0/.test(name)) continue; // never trust a path out of the archive
    entries.set(name, { name, flags, method, compSize, size, local });
  }
  let total = 0;
  return {
    names: () => [...entries.keys()],
    has: (name) => entries.has(name),
    get(name) {
      const e = entries.get(name);
      if (!e) return null;
      if (e.flags & 1) throw fail('This file is password-protected. Save a copy without a password and try again.');
      if (e.local + 30 > b.length || u32(b, e.local) !== 0x04034b50) throw fail('This file is damaged (a part is missing).');
      const start = e.local + 30 + u16(b, e.local + 26) + u16(b, e.local + 28);
      const data = b.subarray(start, start + e.compSize);
      if (data.length < e.compSize) throw fail('This file is damaged: it ends too soon.');
      const limit = Math.min(maxEntry, maxTotal - total);
      let out;
      if (e.method === 0) {
        if (data.length > limit) throw fail('This file unpacks to far more than a manuscript could be, so it wasn’t opened.');
        out = data;
      } else if (e.method === 8) out = inflateRaw(data, limit);
      else throw fail('This file uses a kind of compression this app can’t read.');
      total += out.length;
      return out;
    },
  };
}

module.exports = { inflateRaw, openZip };
