'use strict';
// Comics (a draft of the standard: spec/drafts.md D10): the chapter's text as pictures and their
// words (lib/strip.js), how big a picture is (lib/picture-size.js), and what is published (lib/build.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Strip = require('../lib/strip');
const { sizeOf } = require('../lib/picture-size');
const { prepare, publish } = require('../lib/publish');
const { specRepo } = require('../lib/check');
const { hash } = require('../lib/vendor/integrity');
const { crc32 } = require('../lib/zip');
const { bigStore, readJson } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';
const chunk = (type, data) => { const t = Buffer.from(type, 'latin1'); const n = Buffer.alloc(4); n.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([n, t, data, c]); };
function png(width, height, extra = '') {
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', Buffer.from(`pixels${extra}`)), chunk('IEND', Buffer.alloc(0))]);
}
const jpeg = (turn, { order = 'MM', width = 300, height = 200 } = {}) => {
  const u16 = (n) => { const b = Buffer.alloc(2); if (order === 'MM') b.writeUInt16BE(n); else b.writeUInt16LE(n); return b; };
  const u32 = (n) => { const b = Buffer.alloc(4); if (order === 'MM') b.writeUInt32BE(n); else b.writeUInt32LE(n); return b; };
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from(order), u16(42), u32(8), u16(1), u16(0x0112), u16(3), u32(1), u16(turn), u16(0), u32(0)]);
  const part = (m, d) => { const n = Buffer.alloc(2); n.writeUInt16BE(d.length + 2); return Buffer.concat([Buffer.from([0xff, m]), n, d]); };
  const frame = Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...(turn ? [part(0xe1, exif)] : []), part(0xc4, Buffer.alloc(20)), part(0xc2, frame), Buffer.from([0xff, 0xd9])]);
};

test('a chapter is read as pictures and text, and written back the same', () => {
  const text = 'Three years earlier.\n\n![Pim: Sorry\\!  FWIP](images/a.webp)\n\n![…](images/b.webp)\n\nTo be *continued*.\n\nSoon.';
  const blocks = Strip.toBlocks(text);
  assert.deepEqual(blocks, [{ text: 'Three years earlier.' }, { src: 'images/a.webp', alt: 'Pim: Sorry!  FWIP' }, { src: 'images/b.webp', alt: '…' }, { text: 'To be *continued*.\n\nSoon.' }]);
  assert.deepEqual(Strip.toBlocks(Strip.toText(blocks)), blocks);
  const odd = [{ src: 'images/a.webp', alt: 'Sign: [no \\ entry] (really)' }];
  assert.deepEqual(Strip.toBlocks(Strip.toText(odd)), odd);
  assert.equal(Strip.toText([]), '');
  assert.equal(Strip.toText([{ text: ' ' }, { src: 'a.png', alt: '' }]), '![Picture 1](a.png)', 'an empty text leaves nothing behind');
});

test('pictures without words are numbered, and numbered again after moving', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((n) => ({ src: `images/${n}.png`, alt: '' }));
  b.alt = 'Pim: Hello';
  assert.equal(Strip.toText([a, b, c]), '![Picture 1](images/a.png)\n\n![Pim: Hello](images/b.png)\n\n![Picture 3](images/c.png)');
  assert.match(Strip.toText([...Strip.toBlocks(Strip.toText([a, b, c]))].reverse()), /^!\[Picture 1\]\(images\/c\.png\)[^]*!\[Picture 3\]\(images\/a\.png\)$/);
});

test('what the author types becomes who says what', () => {
  const alt = Strip.altOf('Pim: What’s down there?\n\n  FWIP!  \nThe moon: Don’t: lean.\nAt 10:30 it falls.');
  assert.equal(alt, 'Pim: What’s down there?  FWIP!  The moon: Don’t: lean.  At 10:30 it falls.');
  assert.equal(Strip.wordsOf(alt), 'Pim: What’s down there?\nFWIP!\nThe moon: Don’t: lean.\nAt 10:30 it falls.');
  assert.deepEqual(Strip.transcriptOf(alt), [{ who: 'Pim', text: 'What’s down there?' }, { text: 'FWIP!' }, { who: 'The moon', text: 'Don’t: lean.' }, { text: 'At 10:30 it falls.' }]);
  assert.deepEqual(Strip.transcriptOf('…'), [], 'nothing to say');
  assert.equal(Strip.transcriptOf('Picture 7'), undefined, 'not written yet');
  assert.equal(Strip.wordsOf('Picture 7') + Strip.wordsOf('…'), '');
  assert.equal(Strip.readable('![Pim: Hi  FWIP](images/x-1.webp)\n\n![Picture 2](images/x-2.webp)'), '[x-1]\nPim: Hi\nFWIP\n\n[x-2]');
});

test('long pictures are cut into slices that touch, in a calm place when there is one nearby', () => {
  for (const height of [1, 2400, 3600, 3601, 20000, 123457]) {
    const cuts = Strip.cutsFor(height, () => 5);
    assert.equal(cuts.at(-1), height);
    cuts.forEach((to, i) => assert.ok(to > (cuts[i - 1] || 0) && to - (cuts[i - 1] || 0) <= Strip.MAX_SIDE, `${height}: ${cuts}`));
  }
  assert.deepEqual(Strip.cutsFor(3600), [3600]);
  const [first] = Strip.cutsFor(9000, (y) => (y > 2000 && y < 2040 ? 0 : 9));
  assert.ok(first > 2000 && first < 2040, `cut at ${first}`);
});

test('files are sorted as people number them', () => {
  assert.deepEqual(['p10.png', 'P2.png', 'p1.png', 'cover.png', 'p02b.png'].sort(Strip.byName), ['cover.png', 'p1.png', 'P2.png', 'p02b.png', 'p10.png']);
});

test('a photo stored on its side is noticed', () => {
  assert.equal(Strip.isTurned(new Uint8Array(jpeg(6))), true);
  assert.equal(Strip.isTurned(new Uint8Array(jpeg(8, { order: 'II' }))), true);
  assert.equal(Strip.isTurned(new Uint8Array(jpeg(1))), false);
  assert.equal(Strip.isTurned(new Uint8Array(jpeg(0))), false);
  assert.equal(Strip.isTurned(new Uint8Array(png(3, 3))), false);
  assert.equal(Strip.isTurned(new Uint8Array(jpeg(6).subarray(0, 24))), false, 'cut off');
});

test('how big a picture is, for every kind the desk takes', () => {
  assert.deepEqual(sizeOf(png(800, 2400)), { width: 800, height: 2400 });
  assert.deepEqual(sizeOf(jpeg(6)), { width: 300, height: 200 });
  assert.deepEqual(sizeOf(Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0x20, 3, 0x90, 1])])), { width: 800, height: 400 });
  const webp = (kind, body) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.from(kind), Buffer.alloc(4), Buffer.from(body)]);
  assert.deepEqual(sizeOf(webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x20, 0x03, 0x60, 0x09])), { width: 800, height: 2400 });
  assert.deepEqual(sizeOf(webp('VP8L', [0x2f, 0x1f, 0xc3, 0x57, 0x02])), { width: 800, height: 2400 });
  assert.deepEqual(sizeOf(webp('VP8X', [0, 0, 0, 0, 0x1f, 0x03, 0, 0x5f, 0x09, 0])), { width: 800, height: 2400 });
  assert.deepEqual(sizeOf(Buffer.from('<svg xmlns="x" viewBox="0 0 800 1200.4"></svg>')), { width: 800, height: 1200 });
  assert.deepEqual(sizeOf(Buffer.from('<svg width="40px" height="30" viewBox="0 0 8 8"></svg>')), { width: 40, height: 30 });
  assert.equal(sizeOf(Buffer.from('<svg width="100%"></svg>')), null);
  assert.equal(sizeOf(Buffer.from('nothing')), null);
});

const SITE = 'long.example';
function comicStore({ pictures = 3, chapters = 1 } = {}) {
  const ctx = bigStore(chapters);
  const p = ctx.store.getProject(ctx.project.slug);
  p.novel.layout = 'strip';
  ctx.store.saveProject(p);
  for (const [k, e] of p.entries.entries()) {
    const blocks = [];
    for (let i = 1; i <= pictures; i++) {
      ctx.store.saveFile(p.slug, `images/s${k}-${i}.png`, png(800, 2000 + i, `${k}-${i}`));
      blocks.push({ src: `images/s${k}-${i}.png`, alt: i === 1 ? 'Pim: The secret line' : i === 2 ? '…' : '' });
    }
    ctx.store.saveText(p.slug, e.id, Strip.toText(blocks));
  }
  return { ...ctx, keysDir: path.join(ctx.root, 'keys'), p, first: p.entries[0].id };
}

test('a published comic: sizes, fingerprints and words in the picture list, sealed in novel.json', async () => {
  const { store, keysDir, first } = comicStore();
  const res = await publish(store, { now: NOW, keysDir });
  assert.deepEqual(res.problems.filter((x) => x.level === 'error'), []);
  const { built } = await prepare(store, { now: NOW, keysDir });
  const novel = readJson(built.files, `${SITE}/novel.json`);
  const [e] = novel.entries;
  assert.equal(novel.layout, 'strip');
  assert.equal(e.word_count, undefined, 'no reading time for pictures');
  const url = `chapters/${first}.pictures.json`;
  const bytes = built.files.get(`${SITE}/${url}`);
  const list = JSON.parse(bytes);
  const pics = [1, 2, 3].map((i) => built.files.get(`${SITE}/chapters/images/s0-${i}.png`));
  assert.deepEqual(e.pictures, { url, hash: hash(bytes), size: pics.reduce((n, b) => n + b.length, 0) });
  assert.deepEqual([list.spec, list.kind], ['1.0', 'pictures']);
  assert.deepEqual(list.items, [
    { url: 'images/s0-1.png', width: 800, height: 2001, hash: hash(pics[0]), transcript: [{ who: 'Pim', text: 'The secret line' }] },
    { url: 'images/s0-2.png', width: 800, height: 2002, hash: hash(pics[1]), transcript: [] },
    { url: 'images/s0-3.png', width: 800, height: 2003, hash: hash(pics[2]) },
  ]);
  const md = built.files.get(`${SITE}/chapters/${first}.md`).toString('utf8');
  assert.equal((md.match(/^!\[/gm) || []).length, 3, 'older apps still find every picture in the text');
  assert.match(built.files.get(`${SITE}/chapters/${first}.html`).toString('utf8'), /<img src="images\/s0-1\.png" width="800" height="2001"/);
  assert.ok(res.problems.some((x) => x.level === 'warning' && /1 of 3 pictures has no words yet/.test(x.message)));
  if (specRepo()) {
    const { validateFolder } = require(path.join(specRepo(), 'tools', 'validate.js'));
    const out = validateFolder(res.outDir, { now: NOW });
    assert.deepEqual(out.results.flatMap((r) => r.problems.filter((x) => x.level === 'error')), []);
    assert.ok(out.results.some((r) => /pictures\.json$/.test(r.file)), 'the list was checked too');
  }
});

test('a locked comic chapter: its list goes to the private files only', async () => {
  const { store, keysDir, first } = comicStore({ chapters: 2 });
  const p = store.getProject('long-story');
  p.host = { address: `https://${SITE}/` };
  p.novel.offers = [{ id: 'all', type: 'chapters', price: [{ amount: '2.00', currency: 'USD' }], link: `https://${SITE}/buy` }];
  p.entries[0].access = 'locked';
  store.saveProject(p);
  const { built } = await prepare(store, { now: NOW, keysDir });
  const list = JSON.parse(built.privateFiles.get(`${SITE}/texts/${first}.pictures.json`));
  assert.deepEqual(list.items.map((i) => [i.url, i.width, i.height]), [1, 2, 3].map((i) => [`images/s0-${i}.png`, 800, 2000 + i]));
  for (const i of list.items) assert.ok(built.privateFiles.has(`${SITE}/${i.url}`), i.url);
  const e = readJson(built.files, `${SITE}/novel.json`).entries.find((x) => x.id === first);
  assert.equal(e.pictures, undefined);
  for (const [name, bytes] of built.files) {
    assert.ok(!/s0-\d/.test(name) && !name.includes(`${first}.pictures`), name);
    assert.ok(!bytes.includes('s0-1.png'), `${name} names a locked picture`);
  }
});

test('a novel made of text is published as before, and a comic is started as one', async () => {
  const { store, keysDir } = bigStore(1);
  const { built } = await prepare(store, { now: NOW, keysDir: path.join(store.dir, '..', 'keys') });
  const novel = readJson(built.files, `${SITE}/novel.json`);
  assert.equal(novel.layout, undefined);
  assert.equal(novel.entries[0].pictures, undefined);
  assert.ok(novel.entries[0].word_count > 0);
  assert.ok(![...built.files.keys()].some((k) => k.endsWith('.pictures.json')));
  assert.equal(store.createProject({ title: 'Drawn', layout: 'strip' }).novel.layout, 'strip');
  assert.equal(store.createProject({ title: 'Turned', layout: 'pages' }).novel.layout, 'pages');
  assert.equal(store.createProject({ title: 'Typed' }).novel.layout, undefined);
  assert.equal(store.createProject({ title: 'Odd', layout: 'spiral' }).novel.layout, undefined);
});

// ---------- comics with pages ----------

test('pages that face each other: the same answers as every reading app', (t) => {
  const repo = specRepo();
  if (!repo) return t.skip('the standard isn’t beside this folder');
  const { cases, directions } = require(path.join(repo, 'tests', 'vectors', 'comic-pages.json'));
  for (const c of cases) assert.deepEqual(Strip.sheetsOf(c.items, c.direction), c.expect, c.name);
  for (const c of directions) assert.equal(Strip.pageDirection(c.novel), c.expect, JSON.stringify(c.novel));
});

test('which way pages turn when nobody says so: as the language is read', () => {
  assert.equal(Strip.pageDirection({ language: 'he' }), 'rtl');
  assert.equal(Strip.pageDirection({ language: 'en-GB' }), 'ltr');
  assert.equal(Strip.pageDirection({ language: 'ar', page_direction: 'ltr' }), 'ltr');
  assert.deepEqual([Strip.pageOf('alone', 'rtl'), Strip.pageOf('start', 'rtl'), Strip.pageOf('start', 'ltr'), Strip.pageOf(undefined, 'ltr')], ['center', 'right', 'left', undefined]);
});

test('a comic with pages is published with its direction, and with the pages the author placed', async () => {
  const { store, keysDir, p } = comicStore({ chapters: 2 });
  Object.assign(p.novel, { layout: 'pages', page_direction: 'rtl' });
  p.entries[0].sides = { 'images/s0-1.png': 'start', 'images/s0-3.png': 'alone' };
  Object.assign(p.entries[1], { access: 'locked', sides: { 'images/s1-1.png': 'start' }, price: [{ amount: 100, currency: 'USD' }] });
  p.host = { address: p.novel.address };
  store.saveProject(p);
  const { built } = await prepare(store, { now: NOW, keysDir });
  const novel = readJson(built.files, `${SITE}/novel.json`);
  assert.deepEqual([novel.layout, novel.page_direction], ['pages', 'rtl']);
  assert.equal(JSON.stringify(novel).includes('sides'), false, 'the desk’s own notes stay in the desk');
  const pages = (files) => [...files.keys()].filter((k) => k.endsWith('.pictures.json')).map((k) => readJson(files, k).items.map((i) => i.page));
  assert.deepEqual(pages(built.files), [['right', undefined, 'center']]);
  assert.deepEqual(pages(built.privateFiles), [['right', undefined, undefined]]);
});
