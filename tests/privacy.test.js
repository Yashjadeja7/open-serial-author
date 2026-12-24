'use strict';
// Identity and rights (spec/7-identity-and-rights.md): hidden picture details, time zone, licence,
// rights contact, chapter summaries and fan-work links.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanPicture, cleanJpeg, cleanPng, cleanWebp, cleanGif, cleanSvg } = require('../lib/images');
const { crc32, readZip } = require('../lib/zip');
const { prepare } = require('../lib/publish');
const { exampleStore, readJson } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';
const NOVEL = 'cartographers-fox.example/novel.json';
const GPS = 'GPS 12.9716N 77.5946E';
const hasSecret = (b) => b.includes(Buffer.from('12.9716')) || b.includes(Buffer.from('Exif')) || b.includes(Buffer.from('Asha'));

// ---------- picture files with hidden details ----------

const seg = (marker, body) => { const h = Buffer.alloc(4); h[0] = 0xff; h[1] = marker; h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
function jpegWithGps({ orientation = 6 } = {}) {
  // EXIF: a TIFF block with orientation and a pointer to a GPS section holding the location.
  const tiff = Buffer.alloc(38);
  tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt16LE(0x8825, 22); tiff.writeUInt16LE(4, 24); tiff.writeUInt32LE(1, 26); tiff.writeUInt32LE(38, 30);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from(GPS)]);
  const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><City>Bengaluru 12.9716</City></x:xmpmeta>');
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0x56, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')), seg(0xe1, exif), seg(0xe1, xmp), seg(0xe2, Buffer.from('ICC_PROFILE\0colour')), seg(0xfe, Buffer.from('Taken by Asha')), sos]);
}
const chunk = (type, data) => { const t = Buffer.from(type, 'latin1'); const h = Buffer.alloc(4); h.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([h, t, data, c]); };
const pngWithGps = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', Buffer.alloc(13, 1)), chunk('tEXt', Buffer.from('Author\0Asha')), chunk('eXIf', Buffer.from(`MM${GPS}`)),
  chunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<City>12.9716</City>')), chunk('tIME', Buffer.alloc(7)), chunk('IDAT', Buffer.from('pixels')), chunk('IEND', Buffer.alloc(0))]);
function webpWithGps() {
  const riff = (type, data) => { const h = Buffer.alloc(8); h.write(type, 0, 'latin1'); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x0c; // EXIF + XMP flags
  const body = Buffer.concat([riff('VP8X', vp8x), riff('VP8 ', Buffer.from('frame')), riff('EXIF', Buffer.from(`Exif ${GPS}`)), riff('XMP ', Buffer.from('<City>12.9716</City>'))]);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(4 + body.length, 4); head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}
const gifWithGps = () => Buffer.concat([
  Buffer.from('GIF89a', 'latin1'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0]), Buffer.alloc(6), // screen + 2-colour table
  Buffer.from([0x21, 0xfe, 4]), Buffer.from('Asha'), Buffer.from([0]), // comment
  Buffer.from([0x21, 0xff, 11]), Buffer.from('XMP DataXMP'), Buffer.from([7]), Buffer.from('12.9716'), Buffer.from([0]), // XMP
  Buffer.from([0x21, 0xf9, 4, 0, 0, 0, 0, 0]), // animation control: kept
  Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0, 0x3b])]);
const svgWithGps = () => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="x" sodipodi:docname="C:\\Users\\asha\\cover.svg"><!-- drawn at home --><metadata><rdf:RDF><dc:creator>Asha 12.9716</dc:creator></rdf:RDF></metadata><rect width="10" height="10"/></svg>`);

// ---------- each format ----------

test('JPEG: EXIF (with GPS), XMP and comments removed; image data and colour profile kept', async () => {
  const src = jpegWithGps();
  const r = cleanJpeg(src);
  assert.ok(hasSecret(src));
  assert.ok(!hasSecret(r.bytes));
  assert.ok(r.bytes.includes(Buffer.from('JFIF')) && r.bytes.includes(Buffer.from('ICC_PROFILE')));
  assert.ok(r.bytes.subarray(-15).equals(src.subarray(-15)), 'scan data untouched');
  assert.equal(r.rotated, true, 'sideways photo is flagged');
  assert.equal(cleanJpeg(jpegWithGps({ orientation: 1 })).rotated, false);
  assert.ok(cleanJpeg(r.bytes).bytes.equals(r.bytes), 'cleaning twice changes nothing');
});

test('JPEG: what phones put behind the photo goes too: a second picture with its own place, or a film', async () => {
  const mpf = seg(0xe2, Buffer.from('MPF\0II*\0the second picture is over there'));
  const one = jpegWithGps();
  const withMpf = Buffer.concat([one.subarray(0, 2), mpf, one.subarray(2)]);
  const clean = cleanJpeg(one).bytes;
  for (const behind of [jpegWithGps(), Buffer.from(`\0\0\0\x18ftypmp42${GPS}`)]) {
    const r = cleanJpeg(Buffer.concat([withMpf, behind]));
    assert.ok(!hasSecret(r.bytes));
    assert.ok(r.bytes.equals(clean), 'only the photo itself is left');
    assert.ok(r.removed.includes('a second picture or film behind the photo'));
  }
  assert.ok(!cleanJpeg(Buffer.concat([one, Buffer.alloc(40)])).removed.some((x) => /second/.test(x)), 'empty space at the end is nothing to speak of');
  // A progressive photo has several rounds of pixels, with tables and sometimes a comment between them.
  const scan = (...px) => Buffer.concat([seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from(px)]);
  const table = seg(0xc4, Buffer.alloc(20));
  const rounds = (between) => Buffer.concat([Buffer.from([0xff, 0xd8]), scan(1, 0xff, 0, 0xff, 0xd3, 2), between, table, scan(3, 4), Buffer.from([0xff, 0xd9])]);
  assert.ok(cleanJpeg(rounds(seg(0xfe, Buffer.from('Asha')))).bytes.equals(rounds(Buffer.alloc(0))));
  const torn = one.subarray(0, -2); // a download that broke off: what is there stays as it is
  assert.ok(cleanJpeg(torn).bytes.equals(clean.subarray(0, -2)));
});

test('PNG: text, EXIF, XMP and time chunks removed; remaining chunks intact', async () => {
  const r = cleanPng(pngWithGps());
  assert.ok(!hasSecret(r.bytes));
  const types = [];
  for (let p = 8; p < r.bytes.length;) {
    const len = r.bytes.readUInt32BE(p);
    types.push(r.bytes.toString('latin1', p + 4, p + 8));
    assert.equal(r.bytes.readUInt32BE(p + 8 + len), crc32(r.bytes.subarray(p + 4, p + 8 + len)), 'checksum still valid');
    p += 12 + len;
  }
  assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
});

test('WebP: EXIF and XMP chunks removed, their flags cleared, file size updated', async () => {
  const r = cleanWebp(webpWithGps());
  assert.ok(!hasSecret(r.bytes));
  assert.equal(r.bytes.readUInt32LE(4), r.bytes.length - 8);
  assert.equal(r.bytes[20] & 0x0c, 0, 'VP8X flags cleared');
  assert.ok(r.bytes.includes(Buffer.from('frame')));
});

test('GIF: comments and XMP removed, animation and picture kept', async () => {
  const src = gifWithGps();
  const r = cleanGif(src);
  assert.ok(!hasSecret(r.bytes));
  assert.ok(r.bytes.includes(Buffer.from([0x21, 0xf9])), 'animation control kept');
  assert.equal(r.bytes[r.bytes.length - 1], 0x3b);
});

test('SVG: metadata, comments and file paths removed; drawing kept', async () => {
  const r = cleanSvg(svgWithGps()).bytes.toString();
  assert.ok(!/metadata|12\.9716|asha|<!--/i.test(r), r);
  assert.match(r, /<rect width="10" height="10"\/>/);
});

test('pictures that can’t be cleaned are refused, never published as they are', async () => {
  assert.equal(cleanPicture('photo.avif', Buffer.from('....ftypavif')).unsupported, true);
  assert.equal(cleanPicture('broken.jpg', Buffer.from('not a picture')).unsupported, true);
});

// ---------- publishing ----------

test('publishing: cover, chapter pictures, avatar and the download copy carry no hidden details', async () => {
  const { store, keysDir } = exampleStore();
  store.saveFile('the-cartographers-fox', 'cover.jpg', jpegWithGps());
  store.saveFile('the-cartographers-fox', 'images/photo.png', pngWithGps());
  const p = store.getProject('the-cartographers-fox');
  p.novel.cover = 'cover.jpg';
  store.saveProject(p);
  store.saveText('the-cartographers-fox', 'wrens-first-map', store.getText('the-cartographers-fox', 'wrens-first-map') + '\n![The first map, drawn in crayon.](images/photo.png)\n');
  store.saveAuthorFile('avatar.webp', webpWithGps());
  const a = store.getAuthor();
  a.avatar = 'avatar.webp';
  store.saveAuthor(a);
  const { built, problems } = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(problems.filter((x) => x.level === 'error'), []);
  const pictures = [...built.files].filter(([k]) => /\.(jpg|png|webp|gif|svg)$/.test(k));
  assert.deepEqual(pictures.map(([k]) => k).sort(), [
    'cartographers-fox.example/chapters/images/bridge-map.svg',
    'cartographers-fox.example/chapters/images/photo.png',
    'cartographers-fox.example/cover.jpg',
    'cartographers-fox.example/images/bridge-map.svg', // the glossary's picture of Seven Bridges
    'rheacastell.example/avatar.webp',
  ]);
  for (const [k, v] of pictures) assert.ok(!hasSecret(v), k);
  for (const [k, v] of readZip(built.files.get('cartographers-fox.example/the-cartographers-fox.zip'))) assert.ok(!hasSecret(v), `bundle: ${k}`);
  assert.ok(problems.some((x) => x.level === 'note' && /hidden details/.test(x.message)));
  assert.ok(problems.some((x) => x.level === 'warning' && /turned sideways/.test(x.message)));
});

test('publishing: an AVIF picture stops publishing with a plain explanation', async () => {
  const { store, keysDir } = exampleStore();
  store.saveFile('the-cartographers-fox', 'images/photo.avif', Buffer.from('....ftypavif'));
  store.saveText('the-cartographers-fox', 'wrens-first-map', 'Text.\n\n![A photo.](images/photo.avif)\n');
  const { ok, problems } = await prepare(store, { now: NOW, keysDir });
  assert.equal(ok, false);
  assert.match(problems.find((x) => x.level === 'error').message, /can’t be cleaned/);
});

test('hide my time zone: every published time is written in UTC, same moment', async () => {
  const { store, keysDir } = exampleStore();
  const before = readJson((await prepare(store, { now: NOW, keysDir })).built.files, NOVEL);
  const a = store.getAuthor();
  a.hideTimeZone = true;
  store.saveAuthor(a);
  const res = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(res.problems.filter((x) => x.level === 'error'), []);
  const after = readJson(res.built.files, NOVEL);
  const times = (n) => JSON.stringify(n).match(/"\d{4}-\d\d-\d\dT[^"]+"/g);
  for (const t of times(after)) assert.match(t, /Z"$/, t);
  assert.ok(times(before).some((t) => /[+-]\d\d:\d\d"$/.test(t)), 'the example normally shows offsets');
  for (const [i, e] of after.entries.entries()) assert.equal(Date.parse(e.published), Date.parse(before.entries[i].published));
});

test('licence, rights contact, chapter summary and fan-work link are published', async () => {
  const { store, keysDir } = exampleStore();
  const p = store.getProject('the-cartographers-fox');
  p.novel.license = { id: 'CC-BY-NC-4.0' };
  p.novel.rights_contact = 'rights@rheacastell.example';
  p.novel.related = [{ rel: 'based-on', url: 'https://original.example/novel.json', title: 'The original story' }];
  p.entries.find((e) => e.id === 'bridges-that-move').summary = 'Previously: Wren found a map that only draws real places.';
  store.saveProject(p);
  const a = store.getAuthor();
  a.rights_contact = 'https://rheacastell.example/rights';
  store.saveAuthor(a);
  const res = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(res.problems.filter((x) => x.level === 'error'), []);
  const novel = readJson(res.built.files, NOVEL);
  assert.deepEqual(novel.license, { id: 'CC-BY-NC-4.0' });
  assert.equal(novel.rights_contact, 'mailto:rights@rheacastell.example');
  assert.equal(novel.related[0].rel, 'based-on');
  assert.equal(novel.entries.find((e) => e.id === 'bridges-that-move').summary, 'Previously: Wren found a map that only draws real places.');
  assert.equal(readJson(res.built.files, 'rheacastell.example/author.json').rights_contact, 'https://rheacastell.example/rights');
  assert.ok(!res.problems.some((x) => x.code === 'W_UNKNOWN_VALUE'), 'based-on is a known link type');
});

test('licence and rights contact mistakes are explained', async () => {
  const { store, keysDir } = exampleStore();
  const p = store.getProject('the-cartographers-fox');
  p.novel.license = { id: 'custom' };
  p.novel.rights_contact = 'call me maybe';
  store.saveProject(p);
  const msgs = (await prepare(store, { now: NOW, keysDir })).problems.filter((x) => x.level === 'error').map((x) => x.message).join('\n');
  assert.match(msgs, /your own licence/);
  assert.match(msgs, /email address or a web page/);
});

test('SVG: code and links to elsewhere are refused, plain drawings and gradients pass', () => {
  const wrap = (inner, extra = '') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${extra}>${inner}</svg>`);
  const refused = [
    '<script>alert(1)</script>',
    '<svg:script>alert(1)</svg:script>',
    '<rect width="1" height="1" onload="alert(1)"/>',
    '<rect width="1" height="1"\nONclick = "alert(1)"/>',
    '<foreignObject><iframe src="https://evil.test"></iframe></foreignObject>',
    '<a href="javascript:alert(1)"><rect width="1" height="1"/></a>',
    '<a xlink:href="&#106;avascript:alert(1)"><rect width="1" height="1"/></a>',
    '<image href="https://tracker.test/p.png" width="1" height="1"/>',
    '<image xlink:href="//tracker.test/p.png" width="1" height="1"/>',
    '<use href="other.svg#x"/>',
    '<a><set attributeName="href" to="javascript:alert(1)"/></a>',
    '<style>@import "https://evil.test/x.css";</style>',
    '<rect width="1" height="1" style="fill:url(https://tracker.test/p.png)"/>',
    '<image href="data:text/html,hi" width="1" height="1"/>',
  ];
  for (const inner of refused) {
    const r = cleanSvg(wrap(inner));
    assert.equal(r.unsupported, true, `should refuse: ${inner}`);
    assert.match(r.reason, /contains/);
  }
  assert.equal(cleanSvg(Buffer.from('<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>')).unsupported, true);
  const fine = [
    '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="1" height="1" fill="url(#g)"/>',
    '<rect width="1" height="1" style="fill: url( \'#g\' )"/>',
    '<use href="#g"/><use xlink:href="#g"/>',
    '<image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>',
    '<text x="1" y="1">Once upon a time, one = two</text>',
  ];
  for (const inner of fine) assert.ok(!cleanSvg(wrap(inner)).unsupported, `should pass: ${inner}`);
});

test('SVG: every cover the cover maker draws, and every example SVG, passes the check', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const covers = require('../lib/cover.js');
  for (const style of covers.STYLES.map((s) => s.id)) {
    for (const palette of covers.PALETTES.map((p) => p.id)) {
      const r = cleanSvg(Buffer.from(covers.render({ title: 'Title', subtitle: 'Sub', author: 'Name', style, palette, seed: 3 })));
      assert.ok(!r.unsupported, `${style}/${palette}: ${r.reason}`);
    }
  }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const svgs = walk(path.join(__dirname, '..', 'examples')).filter((f) => f.endsWith('.svg'));
  assert.ok(svgs.length >= 5);
  for (const f of svgs) assert.ok(!cleanSvg(fs.readFileSync(f)).unsupported, `${path.relative(path.join(__dirname, '..'), f)}: ${cleanSvg(fs.readFileSync(f)).reason}`);
});
