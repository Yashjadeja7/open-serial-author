'use strict';
// Remove hidden information from pictures before they are published (identity 2.5: author tools MUST).
// Phone and camera pictures often carry the place they were taken (GPS), the device, dates and the
// owner's name. None of that is needed to show the picture, so it is removed. The picture itself
// (its pixels and colour profile) is copied unchanged: nothing is re-compressed.
//
// cleanPicture(name, bytes) -> { bytes, removed: [what was removed], rotated: bool, unsupported: bool }

// ---------- JPEG ----------
// A JPEG is a list of segments. APP1 holds EXIF and XMP; APP13 holds IPTC (captions, names, places);
// COM is a free-text comment. APP0 (JFIF), APP2 with a colour profile and APP14 (colour encoding) stay.
// The picture ends at its end marker. Phones often put more behind it, and point to it from another APP2
// ("MPF"): a second picture with its own EXIF, or the film of a "live" photo. All of that goes.
const JPEG_DROP = new Set([0xe1, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xef, 0xfe]);

// What can come after image data: tables and the next scan of a progressive picture, or the end.
const JPEG_AFTER_PIXELS = new Set([0xc4, 0xd9, 0xda, 0xdb, 0xdc, 0xdd, 0xe0, 0xe2, ...JPEG_DROP]);

// EXIF "orientation" says how to turn the picture. Once removed, a sideways phone photo shows sideways.
function exifOrientation(seg) {
  if (seg.length < 14 || seg.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
  const t = seg.subarray(6);
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  try {
    const ifd = u32(4);
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) return u16(e + 8);
    }
  } catch { /* damaged EXIF: ignore */ }
  return 1;
}

function cleanJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('not a JPEG');
  const out = [b.subarray(0, 2)];
  const removed = new Set();
  let rotated = false;
  let p = 2;
  while (p < b.length) {
    if (b[p] !== 0xff) throw new Error('damaged JPEG');
    const marker = b[p + 1];
    if (marker === 0xff) { p++; continue; } // padding
    if (marker === 0xd9) {
      out.push(b.subarray(p, p + 2));
      if (b.subarray(p + 2).some((x) => x !== 0)) removed.add('a second picture or film behind the photo');
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { out.push(b.subarray(p, p + 2)); p += 2; continue; }
    const len = b.readUInt16BE(p + 2);
    const seg = b.subarray(p, p + 2 + len);
    if (marker === 0xda) { // image data: everything up to a marker that can follow it is pixels
      let q = p + 2 + len;
      while (q < b.length && !(b[q] === 0xff && JPEG_AFTER_PIXELS.has(b[q + 1]))) q++;
      out.push(b.subarray(p, q));
      p = q;
      continue;
    }
    if (marker === 0xe2 && seg.toString('latin1', 4, 16) !== 'ICC_PROFILE\0') { removed.add('APP2'); p += 2 + len; continue; }
    if (JPEG_DROP.has(marker)) {
      const body = seg.subarray(4);
      if (marker === 0xe1 && body.toString('latin1', 0, 6) === 'Exif\0\0') { removed.add('EXIF (camera, dates, location)'); if (exifOrientation(body) !== 1) rotated = true; }
      else if (marker === 0xe1) removed.add('XMP');
      else if (marker === 0xed) removed.add('IPTC');
      else if (marker === 0xfe) removed.add('comment');
      else removed.add(`APP${marker - 0xe0}`);
    } else out.push(seg);
    p += 2 + len;
  }
  return { bytes: Buffer.concat(out), removed: [...removed], rotated };
}

// ---------- PNG ----------
// Chunks: tEXt/zTXt/iTXt are free text (and hold XMP), eXIf is EXIF, tIME is the last edit time.
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
function cleanPng(b) {
  if (!b.subarray(0, 8).equals(PNG_SIG)) throw new Error('not a PNG');
  const out = [PNG_SIG];
  const removed = new Set();
  let p = 8;
  while (p + 8 <= b.length) {
    const len = b.readUInt32BE(p);
    const type = b.toString('latin1', p + 4, p + 8);
    const end = p + 12 + len;
    if (PNG_DROP.has(type)) removed.add(type === 'eXIf' ? 'EXIF (camera, dates, location)' : type === 'tIME' ? 'edit time' : 'text (may include XMP)');
    else out.push(b.subarray(p, end));
    p = end;
    if (type === 'IEND') break;
  }
  return { bytes: Buffer.concat(out), removed: [...removed], rotated: false };
}

// ---------- WebP ----------
// A RIFF file of chunks. "EXIF" and "XMP " are removed, and the VP8X header's flags for them cleared.
function cleanWebp(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') throw new Error('not a WebP');
  const chunks = [];
  const removed = new Set();
  let p = 12;
  while (p + 8 <= b.length) {
    const type = b.toString('latin1', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    const end = p + 8 + size + (size & 1);
    if (type === 'EXIF') removed.add('EXIF (camera, dates, location)');
    else if (type === 'XMP ') removed.add('XMP');
    else chunks.push(Buffer.from(b.subarray(p, end)));
    p = end;
  }
  for (const c of chunks) if (c.toString('latin1', 0, 4) === 'VP8X') c[8] &= ~(0x08 | 0x04); // EXIF and XMP flags
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return { bytes: Buffer.concat([head, body]), removed: [...removed], rotated: false };
}

// ---------- GIF ----------
// Blocks: comment extensions and "XMP Data" application extensions are removed; animation stays.
function skipSubBlocks(b, p) { while (b[p] !== 0) p += b[p] + 1; return p + 1; }
function cleanGif(b) {
  if (!/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) throw new Error('not a GIF');
  const removed = new Set();
  let p = 13;
  if (b[10] & 0x80) p += 3 * 2 ** ((b[10] & 7) + 1); // global colour table
  const out = [b.subarray(0, p)];
  while (p < b.length) {
    const start = p;
    if (b[p] === 0x3b) { out.push(b.subarray(p, p + 1)); break; } // end
    if (b[p] === 0x21) {
      const label = b[p + 1];
      const isXmp = label === 0xff && b[p + 2] === 11 && b.toString('latin1', p + 3, p + 11) === 'XMP Data';
      p = skipSubBlocks(b, p + 2);
      if (label === 0xfe) { removed.add('comment'); continue; }
      if (isXmp) { removed.add('XMP'); continue; }
      out.push(b.subarray(start, p));
      continue;
    }
    if (b[p] === 0x2c) {
      let q = p + 10;
      if (b[p + 9] & 0x80) q += 3 * 2 ** ((b[p + 9] & 7) + 1); // local colour table
      p = skipSubBlocks(b, q + 1); // after the LZW code size
      out.push(b.subarray(start, p));
      continue;
    }
    throw new Error('damaged GIF');
  }
  return { bytes: Buffer.concat(out), removed: [...removed], rotated: false };
}

// ---------- SVG ----------
// <metadata> (often author, licence, dates), comments, and drawing-program attributes that store the
// file's path on the author's computer (which can contain their name).
function cleanSvg(b) {
  const src = b.toString('utf8');
  const removed = new Set();
  let s = src.replace(/<metadata\b[\s\S]*?<\/metadata\s*>|<metadata\b[^>]*\/>/gi, () => { removed.add('metadata'); return ''; });
  s = s.replace(/<!--[\s\S]*?-->/g, () => { removed.add('comments'); return ''; });
  s = s.replace(/\s[\w.-]+:(docname|export-filename|absref|export-xdpi|export-ydpi)\s*=\s*("[^"]*"|'[^']*')/gi, () => { removed.add('file path'); return ''; });
  const active = activeSvg(s);
  if (active) return { bytes: b, removed: [], unsupported: true, reason: `it contains ${active}, which would run or load when someone opens the picture on its own` };
  return { bytes: s === src ? b : Buffer.from(s, 'utf8'), removed: [...removed], rotated: false };
}

// An SVG opened at its own address runs like a web page on the novel's site. Apps show pictures
// safely (text 5.5) and the reference host sandboxes SVG, but a novel published to plain static
// hosting (GitHub Pages can't set headers) would serve it as is. So an SVG that holds code, or loads
// anything from elsewhere, is refused rather than cleaned: stripping is easy to get wrong.
const ACTIVE_SVG = [
  [/<!(ENTITY|DOCTYPE)\b/i, 'a document type declaration'],
  [/<([\w.-]+:)?(script|handler|listener)\b/i, 'a script'],
  [/<([\w.-]+:)?(foreignObject|iframe|embed|object|audio|video)\b/i, 'embedded web content'],
  [/<[^>]*\son[a-z]+\s*=/i, 'an event handler (an “on…” attribute)'],
  [/(java|vb)script\s*:/i, 'a script link'],
  [/\sattributeName\s*=\s*["']\s*([\w.-]+:)?href\b/i, 'an animated link'],
  [/(^|[\s<])([\w.-]+:)?(href|src)\s*=\s*("|')(?!\s*(#|data:image\/(png|jpe?g|gif|webp)[;,]))/i, 'a link to another file or site'],
  [/@import\b|url\((?!\s*["']?\s*#)/i, 'a style that loads another file'],
];
function activeSvg(s) {
  for (const [re, what] of ACTIVE_SVG) if (re.test(s)) return what;
  return null;
}

function cleanPicture(name, bytes) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase();
  try {
    if (ext === 'jpg' || ext === 'jpeg') return cleanJpeg(bytes);
    if (ext === 'png') return cleanPng(bytes);
    if (ext === 'webp') return cleanWebp(bytes);
    if (ext === 'gif') return cleanGif(bytes);
    if (ext === 'svg') return cleanSvg(bytes);
  } catch (e) {
    return { bytes, removed: [], unsupported: true, reason: `the picture looks damaged (${e.message})` };
  }
  // AVIF stores hidden information in a complex layout this app can't safely clean yet.
  return { bytes, removed: [], unsupported: true, reason: 'this kind of picture can’t be cleaned yet' };
}

module.exports = { cleanPicture, cleanJpeg, cleanPng, cleanWebp, cleanGif, cleanSvg, exifOrientation };
