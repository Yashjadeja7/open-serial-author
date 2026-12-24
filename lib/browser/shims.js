'use strict';
// Small stand-ins for the parts of Node that the app's engine uses, so the same code runs in a browser
// (the web version) without any packages: Buffer, SHA-256/SHA-1 hashing, path, and no-op zlib/fs/os.
// Loaded by the web version's engine (made by bin/build-web.js). Tested against Node in tests/browser.test.js.

// ---------- Buffer: a Uint8Array with the Node methods the engine needs ----------
const te = new TextEncoder();
const td = new TextDecoder();

class Buffer extends Uint8Array {
  static from(v, enc) {
    if (typeof v === 'string') return Buffer.fromString(v, enc || 'utf8');
    if (v instanceof ArrayBuffer) return new Buffer(v);
    if (ArrayBuffer.isView(v) || Array.isArray(v)) { const b = new Buffer(v.length); b.set(v); return b; }
    throw new TypeError('Buffer.from: unsupported value');
  }
  static fromString(s, enc) {
    enc = String(enc).toLowerCase();
    if (enc === 'utf8' || enc === 'utf-8') { const u = te.encode(s); return new Buffer(u.buffer, u.byteOffset, u.length); }
    if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') { const b = new Buffer(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; }
    if (enc === 'hex') { const n = s.length >> 1; const b = new Buffer(n); for (let i = 0; i < n; i++) b[i] = parseInt(s.substr(i * 2, 2), 16); return b; }
    if (enc === 'base64' || enc === 'base64url') {
      let t = s.replace(/[\s=]/g, '').replace(/-/g, '+').replace(/_/g, '/');
      while (t.length % 4) t += '=';
      return Buffer.fromString(atob(t), 'latin1');
    }
    throw new TypeError(`Buffer: unknown encoding ${enc}`);
  }
  static alloc(n, fill = 0) { const b = new Buffer(n); if (fill) b.fill(typeof fill === 'string' ? fill.charCodeAt(0) : fill); return b; }
  static concat(list) {
    const out = new Buffer(list.reduce((s, x) => s + x.length, 0));
    let p = 0;
    for (const x of list) { out.set(x, p); p += x.length; }
    return out;
  }
  static isBuffer(x) { return x instanceof Buffer; }
  static byteLength(s, enc = 'utf8') { return typeof s === 'string' ? Buffer.from(s, enc).length : s.length; }

  toString(enc = 'utf8', start = 0, end = this.length) {
    const v = this.subarray(start, end);
    enc = String(enc).toLowerCase();
    if (enc === 'utf8' || enc === 'utf-8') return td.decode(v);
    if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
      let s = '';
      for (let i = 0; i < v.length; i += 0x8000) s += String.fromCharCode.apply(null, v.subarray(i, i + 0x8000));
      return s;
    }
    if (enc === 'hex') { let s = ''; for (const x of v) s += x.toString(16).padStart(2, '0'); return s; }
    if (enc === 'base64') return btoa(v.toString('latin1'));
    if (enc === 'base64url') return btoa(v.toString('latin1')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    throw new TypeError(`Buffer: unknown encoding ${enc}`);
  }
  toJSON() { return { type: 'Buffer', data: [...this] }; }
  equals(o) { if (this.length !== o.length) return false; for (let i = 0; i < this.length; i++) if (this[i] !== o[i]) return false; return true; }
  indexOf(val, from = 0) {
    if (typeof val === 'number') return super.indexOf(val, from);
    const n = typeof val === 'string' ? Buffer.from(val) : val;
    outer: for (let i = from; i <= this.length - n.length; i++) { for (let j = 0; j < n.length; j++) if (this[i + j] !== n[j]) continue outer; return i; }
    return -1;
  }
  includes(val, from) { return this.indexOf(val, from) !== -1; }
  readUInt16BE(o) { return (this[o] << 8) | this[o + 1]; }
  readUInt16LE(o) { return this[o] | (this[o + 1] << 8); }
  readUInt32BE(o) { return this[o] * 0x1000000 + ((this[o + 1] << 16) | (this[o + 2] << 8) | this[o + 3]); }
  readUInt32LE(o) { return ((this[o] | (this[o + 1] << 8) | (this[o + 2] << 16)) >>> 0) + this[o + 3] * 0x1000000; }
  writeUInt16BE(v, o) { this[o] = v >>> 8; this[o + 1] = v & 0xff; return o + 2; }
  writeUInt16LE(v, o) { this[o] = v & 0xff; this[o + 1] = v >>> 8; return o + 2; }
  writeUInt32BE(v, o) { this[o] = v >>> 24; this[o + 1] = (v >>> 16) & 0xff; this[o + 2] = (v >>> 8) & 0xff; this[o + 3] = v & 0xff; return o + 4; }
  writeUInt32LE(v, o) { this[o] = v & 0xff; this[o + 1] = (v >>> 8) & 0xff; this[o + 2] = (v >>> 16) & 0xff; this[o + 3] = v >>> 24; return o + 4; }
  write(str, offset = 0, enc = 'utf8') { const b = Buffer.from(str, enc).subarray(0, this.length - offset); this.set(b, offset); return b.length; }
}

// ---------- SHA-256 and SHA-1 (synchronous: the browser's built-in versions are async only) ----------
const K256 = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

// Both work on blocks of 64 bytes: the message, then 0x80, zeros, and its length in bits (big-endian, 64-bit).
function eachBlock(msg, words, block) {
  const whole = msg.length & ~63;
  const read = (b, off) => { for (let i = 0; i < 16; i++, off += 4) words[i] = (b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]; };
  for (let off = 0; off < whole; off += 64) { read(msg, off); block(); }
  const rest = msg.length - whole;
  const end = new Uint8Array(rest < 56 ? 64 : 128);
  end.set(msg.subarray(whole));
  end[rest] = 0x80;
  const dv = new DataView(end.buffer);
  dv.setUint32(end.length - 8, Math.floor(msg.length / 0x20000000));
  dv.setUint32(end.length - 4, (msg.length * 8) >>> 0);
  for (let off = 0; off < end.length; off += 64) { read(end, off); block(); }
}
function digestOf(h) {
  const out = new Buffer(h.length * 4);
  h.forEach((x, i) => out.writeUInt32BE(x >>> 0, i * 4));
  return out;
}

function sha256(msg) {
  let h0 = 0x6a09e667; let h1 = 0xbb67ae85; let h2 = 0x3c6ef372; let h3 = 0xa54ff53a; let h4 = 0x510e527f; let h5 = 0x9b05688c; let h6 = 0x1f83d9ab; let h7 = 0x5be0cd19;
  const w = new Int32Array(64);
  eachBlock(msg, w, () => {
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      w[i] = (w[i - 16] + w[i - 7] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
    }
    let a = h0; let b = h1; let c = h2; let d = h3; let e = h4; let f = h5; let g = h6; let h = h7;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  });
  return digestOf([h0, h1, h2, h3, h4, h5, h6, h7]);
}

function sha1(msg) {
  let h0 = 0x67452301; let h1 = 0xefcdab89; let h2 = 0x98badcfe; let h3 = 0x10325476; let h4 = 0xc3d2e1f0;
  const w = new Int32Array(80);
  eachBlock(msg, w, () => {
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h0; let b = h1; let c = h2; let d = h3; let e = h4;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6;
      const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  });
  return digestOf([h0, h1, h2, h3, h4]);
}

const crypto = {
  createHash(alg) {
    const fn = { sha256, sha1 }[alg];
    if (!fn) throw new Error(`Hash ${alg} isn't available in the browser version`);
    const parts = [];
    return {
      update(d) { parts.push(typeof d === 'string' ? Buffer.from(d) : d); return this; },
      digest(enc) { const out = fn(parts.length === 1 ? parts[0] : Buffer.concat(parts)); return enc ? out.toString(enc) : out; },
    };
  },
  randomUUID: () => globalThis.crypto.randomUUID(),
  randomBytes(n) { const b = new Buffer(n); globalThis.crypto.getRandomValues(b); return b; },
};

// ---------- path (forward slashes only) ----------
function normalize(p) {
  const abs = p.startsWith('/');
  const out = [];
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(s);
  }
  const r = (abs ? '/' : '') + out.join('/');
  return r || (abs ? '/' : '.');
}
const path = {
  sep: '/',
  normalize,
  join: (...a) => normalize(a.filter(Boolean).join('/')),
  resolve: (...a) => normalize('/' + a.filter(Boolean).join('/')),
  dirname: (p) => { const i = p.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i); },
  basename: (p, ext) => { let b = p.slice(p.lastIndexOf('/') + 1); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
  extname: (p) => { const b = p.slice(p.lastIndexOf('/') + 1); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
};
path.posix = path;

// ---------- the rest: no compression (ZIPs are stored), no disk ----------
const zlib = {
  deflateRawSync: (d) => Buffer.from(d), // same size as the input, so the ZIP writer stores the file as is
  inflateRawSync: () => { throw new Error('Compressed ZIP files can’t be opened in the browser version'); },
};
const fs = { existsSync: () => false, readFileSync: () => { throw new Error('No files in the browser version'); } };
const os = { tmpdir: () => '/tmp', homedir: () => '/' };

module.exports = { Buffer, crypto, path, zlib, fs, os, sha256, sha1 };
