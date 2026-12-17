'use strict';
// Download as e-book (lib/ebook.js over the standard's reference builder, lib/vendor/epub.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { handle } = require('../lib/api');
const { makeEbook, bookFor } = require('../lib/ebook');
const { readZip, crc32 } = require('../lib/zip');
const { exampleStore } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';
const SLUG = 'the-cartographers-fox';
const chunk = (type, data) => { const t = Buffer.from(type, 'latin1'); const h = Buffer.alloc(4); h.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([h, t, data, c]); };
const pngWithGps = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', Buffer.alloc(13, 1)), chunk('tEXt', Buffer.from('Author\0Asha')), chunk('eXIf', Buffer.from('MM GPS 12.9716N 77.5946E')), chunk('IDAT', Buffer.from('pixels')), chunk('IEND', Buffer.alloc(0))]);
const text = (zip, name) => Buffer.from(zip.get(name)).toString('utf8');
const chaptersOf = (zip) => [...zip.keys()].filter((k) => /^OEBPS\/text\/c\d+\.xhtml$/.test(k)).map((k) => text(zip, k));

function load(store) {
  const ws = store.load();
  return { ws, proj: ws.projects.find((x) => x.project.slug === SLUG) };
}

test('published chapters: what readers see, in story order, with cover, notes and cleaned pictures', () => {
  const { store } = exampleStore();
  store.saveFile(SLUG, 'images/photo.png', pngWithGps());
  store.saveText(SLUG, 'bridges-that-move', `${store.getText(SLUG, 'bridges-that-move')}\n![A photo of the bridge.](images/photo.png)\n`);
  const { ws, proj } = load(store);
  const r = makeEbook(proj, ws.author, { kind: 'published', now: NOW });
  assert.equal(r.name, 'The-Cartographer-s-Fox.epub');
  assert.equal(r.leftOut, 1, 'the early-access chapter');
  const raw = Buffer.from(r.bytes);
  assert.equal(raw.toString('latin1', 30, 38), 'mimetype', 'mimetype first');
  assert.equal(raw.toString('latin1', 38, 58), 'application/epub+zip');
  const zip = readZip(raw);
  const chapters = chaptersOf(zip);
  assert.deepEqual(chapters.map((c) => /<h1 id="h">([^<]*)</.exec(c)[1]), ['The Map with No Ink', 'Bridges That Move', 'Wren\'s First Map']);
  const all = [...zip.values()].map((b) => Buffer.from(b));
  for (const id of ['the-toll-keeper', 'under-the-lowest-bridge', 'the-cartographers-guild']) {
    const words = store.getText(SLUG, id).split('\n').find((l) => l.trim().length > 40).slice(0, 40);
    assert.ok(!all.some((b) => b.includes(Buffer.from(words))), `${id} stays out`);
  }
  assert.ok(!all.some((b) => b.includes(Buffer.from('12.9716')) || b.includes(Buffer.from('Asha'))), 'no hidden details in any picture');
  assert.ok([...zip.keys()].some((k) => k.startsWith('OEBPS/images/cover.')), 'the cover');
  assert.ok([...zip.keys()].some((k) => /^OEBPS\/images\/p\d+\.png$/.test(k)), 'the chapter picture');
  assert.match(text(zip, 'OEBPS/package.opf'), /<dc:identifier id="book-id">urn:uuid:/);
  assert.ok(chapters.some((c) => c.includes('A note from the author')), 'author notes');
  // The same work gives the same file, so it can be fingerprinted.
  assert.ok(Buffer.from(makeEbook(proj, ws.author, { kind: 'published', now: '2026-11-30T09:00:00Z' }).bytes).equals(raw));
});

test('everything, drafts included: marked, its own edition, never a public book', () => {
  const { store } = exampleStore();
  const { ws, proj } = load(store);
  const { book } = bookFor(proj, ws.author, { kind: 'everything', now: NOW });
  assert.deepEqual(book.chapters.map((c) => c.label), ['Chapter 1', 'Chapter 2', 'Side Story', 'Chapter 3 (early access)', 'Chapter 4 (not out yet)', 'Chapter 5 (draft)']);
  assert.match(book.title, /drafts included/);
  assert.match(book.id, /^urn:open-serial:working-copy:/);
  const r = makeEbook(proj, ws.author, { kind: 'everything', now: NOW });
  assert.equal(r.name, 'The-Cartographer-s-Fox-everything.epub');
  assert.equal(chaptersOf(readZip(Buffer.from(r.bytes))).length, 6);
});

test('the request: an .epub file with its name, and plain words when there is nothing to put in it', async () => {
  const { store } = exampleStore();
  const env = { mode: 'local', store };
  const r = await handle(env, { method: 'GET', parts: ['novels', SLUG, 'ebook', 'published'], now: NOW });
  assert.equal(r.file.type, 'application/epub+zip');
  assert.equal(r.file.name, 'The-Cartographer-s-Fox.epub');
  const p = store.getProject(SLUG);
  for (const e of p.entries) e.published = null;
  store.saveProject(p);
  await assert.rejects(handle(env, { method: 'GET', parts: ['novels', SLUG, 'ebook', 'published'], now: NOW }), (e) => e.status === 400 && /No chapters are out yet/.test(e.message));
  const all = await handle(env, { method: 'GET', parts: ['novels', SLUG, 'ebook', 'everything'], now: NOW });
  assert.equal(all.file.name, 'The-Cartographer-s-Fox-everything.epub');
});
