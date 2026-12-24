'use strict';
// Import a manuscript (lib/inflate.js, lib/import.js, lib/import-split.js, the import routes).
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const crypto = require('crypto');
const { inflateRaw, openZip } = require('../lib/inflate');
const { readManuscript, htmlBlocks } = require('../lib/import');
const Split = require('../lib/import-split');
const { handle } = require('../lib/api');
const md = require('../lib/vendor/serial-markdown');
const { exampleStore } = require('./helpers');
const { zip, docx, epub } = require('./manuscripts');

const NOW = '2026-12-01T10:00:00Z';

test('the DEFLATE decoder gives the same bytes as zlib, and stops a zip bomb', () => {
  for (let i = 0; i < 40; i++) {
    const n = Math.floor(Math.random() * 120000);
    const data = i % 2 ? crypto.randomBytes(n) : Buffer.from('The tide came in. '.repeat(Math.ceil(n / 18)).slice(0, n));
    for (const level of [0, 1, 9]) assert.ok(Buffer.from(inflateRaw(zlib.deflateRawSync(data, { level }), 1e7)).equals(data), `${n} bytes, level ${level}`);
  }
  const bomb = zlib.deflateRawSync(Buffer.alloc(40e6)); // 40 MB of zeros in ~40 KB
  assert.ok(bomb.length < 100000);
  assert.throws(() => inflateRaw(bomb, 1e6), (e) => e.status === 400 && /far more than a manuscript/.test(e.message));
  assert.throws(() => inflateRaw(Buffer.from([0x07]), 100), (e) => e.status === 400, 'an unknown block type');
  assert.throws(() => inflateRaw(zlib.deflateRawSync(Buffer.from('hello world')).subarray(0, 4), 100), (e) => e.status === 400, 'cut short');
});

test('ZIP reading: only what is asked for, never a path out of the archive, limits on every entry', () => {
  const z = openZip(zip({ 'a.txt': 'A', '../evil.txt': 'x', '/abs.txt': 'y', 'big.bin': Buffer.alloc(3e6) }));
  assert.deepEqual(z.names(), ['a.txt', 'big.bin']);
  assert.equal(Buffer.from(z.get('a.txt')).toString(), 'A');
  assert.equal(z.get('missing'), null);
  assert.throws(() => openZip(zip({ 'big.bin': Buffer.alloc(3e6) }), { maxEntry: 1e6 }).get('big.bin'), /far more/);
  const two = openZip(zip({ 'a.bin': Buffer.alloc(8e5), 'b.bin': Buffer.alloc(8e5) }), { maxTotal: 1e6 });
  two.get('a.bin');
  assert.throws(() => two.get('b.bin'), /far more/, 'the total counts across entries');
  assert.throws(() => openZip(Buffer.from('not a zip at all')), /isn’t a ZIP/);
  const bomb = zip({ 'word/document.xml': Buffer.alloc(80e6, 0x20) });
  assert.ok(bomb.length < 200000);
  assert.throws(() => readManuscript('bomb.docx', bomb), (e) => e.status === 400 && /far more/.test(e.message));
});

test('Word: headings, bold and italic, scene breaks and line breaks; no table of contents, pictures or deleted text', () => {
  const r = readManuscript('Salt Road.docx', docx());
  assert.equal(r.format, 'docx');
  assert.equal(r.title, 'The Salt Road');
  assert.deepEqual(r.blocks, [
    '# Chapter 1: Ashes',
    'She walked *very* far, ***alone***.',
    'Not bold and a \\*star\\* and 2+2.',
    '\\# not a heading',
    '* * *',
    'Line one\\\nline two',
    '# Chapter 2',
    'Tom & Jerry <3 end',
  ]);
  assert.match(r.notes.join(' '), /A picture was left out/);
  // What a reader app would show: the words exactly as written.
  assert.equal(md.plainText(md.parse(r.blocks.join('\n\n'))[2].children), 'Not bold and a *star* and 2+2.');
  const rules = Split.rules(r);
  assert.equal(rules.suggested, 'h1');
  const parts = Split.split(r, Split.cutsFor(r, 'h1'));
  assert.deepEqual(parts.map((p) => [p.title, p.words]), [['Ashes', 20], ['', 4]], 'apps show the number, so titles drop “Chapter N”');
  assert.ok(!parts[0].text.includes('Chapter 1'), 'the title isn’t repeated in the text');
});

test('E-books: the spine in order, sections as chapters, no scripts, styles, covers or contents page', () => {
  const r = readManuscript('lanterns.epub', epub());
  assert.equal(r.title, 'Lanterns & Moths');
  assert.deepEqual(r.blocks, ['# The Moth', 'It came at *dusk*.', '* * *', 'Then\u00A0it\u00A0left…', '## The Lantern', 'Light, **bright** light.', '> A letter.']);
  assert.deepEqual(r.fileStarts, [0, 4]);
  assert.ok(!JSON.stringify(r).match(/alert|cookie|steal|color/), 'nothing from scripts, styles or attributes');
  assert.match(r.notes.join(' '), /picture was left out/);
  const { suggested } = Split.rules(r);
  assert.equal(suggested, 'files');
  assert.deepEqual(Split.split(r, Split.cutsFor(r, 'files')).map((p) => p.title), ['The Moth', 'The Lantern']);
});

test('HTML and plain text: scripts never come through, and the chapter pattern finds chapters', () => {
  const h = htmlBlocks('<html><head><script>x()</script></head><body><h1>Title</h1><p>One<br>two</p><script type="module">evil()</script><p>&lt;b&gt;not bold&lt;/b&gt; &amp;&#x1F30A;</p><iframe src="x">frame</iframe><p>* * *</p></body></html>');
  assert.deepEqual(h.blocks, ['# Title', 'One\\\ntwo', '<b>not bold</b> &🌊', '* * *']);
  const txt = 'My Book\r\nby Me\r\n\r\nChapter 1\r\n\r\nThe lamp burned low.\r\n\r\n***\r\n\r\nA new scene.\r\n\r\nChapter Two: The Storm\r\n\r\nRain came.\r\n\r\n12 men came to the door.\r\n\r\nEpilogue\r\n\r\nDone.';
  const r = readManuscript('book.txt', Buffer.from(txt));
  const rules = Split.rules(r);
  assert.equal(rules.suggested, 'pattern');
  const parts = Split.split(r, Split.cutsFor(r, 'pattern'));
  assert.deepEqual(parts.map((p) => [p.title, p.front]), [['', true], ['', false], ['The Storm', false], ['Epilogue', false]]);
  assert.match(parts[2].text, /12 men came/, 'a sentence starting with a number isn’t a chapter');
  assert.deepEqual(Split.namesFor(parts, { firstNumber: 4 }), ['Opening', 'Chapter 5', 'The Storm', 'Epilogue']);
  assert.equal(Split.split(r, []).length, 1, 'keep it as one chapter');
  // A file with one paragraph per line and no blank lines.
  const lines = Array.from({ length: 30 }, (_, i) => `Line ${i} of the story goes on.`).join('\n');
  assert.equal(readManuscript('lines.txt', Buffer.from(lines)).blocks.length, 30);
  // Windows-1252 and UTF-16 files
  assert.equal(readManuscript('old.txt', Buffer.from([0x93, 0x48, 0x69, 0x94])).blocks[0], '“Hi”');
  assert.equal(readManuscript('wide.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Héllo', 'utf16le')])).blocks[0], 'Héllo');
  assert.throws(() => readManuscript('x.pdf', Buffer.from('x')), /\.docx/);
  assert.throws(() => readManuscript('x.txt', Buffer.alloc(31 * 1024 * 1024, 0x61)), /too big/);
  assert.throws(() => readManuscript('x.txt', Buffer.from('   \n\n ')), /No text/);
  // Markdown: headings split, parts that are only a heading can start a volume
  const m = readManuscript('b.md', Buffer.from('---\ntitle: x\n---\n# Book One\n\n## Chapter 1\n\nText one.\n\n## Chapter 2\n\nText two.\n'));
  assert.match(m.notes[0], /header between ---/);
  const mp = Split.split(m, Split.cutsFor(m, Split.rules(m).suggested));
  assert.deepEqual(mp.map((p) => [p.title, p.volume]), [['Book One', true], ['', false], ['', false]]);
});

test('saving an import: drafts in a new or existing novel, volumes, History keeps the import, the journal doesn’t count it', async () => {
  const { store } = exampleStore();
  const env = { mode: 'local', store };
  const call = async (method, p, body) => (await handle(env, { method, parts: p.split('/'), body, now: NOW })).json;
  const journalBefore = JSON.stringify(store.getData(null, 'journal'));
  const read = await call('POST', 'import/read', { name: 'Salt Road.docx', data: docx().toString('base64') });
  assert.equal(read.split, 'h1');
  const parts = Split.split(read, Split.cutsFor(read, read.split));
  const r = await call('POST', 'import/save', { title: read.title, parts: [{ title: 'Book One', volume: true }, ...parts.map((p) => ({ title: p.title, text: p.text }))] });
  assert.deepEqual([r.chapters, r.volumes], [2, 1]);
  const p = store.getProject(r.slug);
  assert.equal(p.novel.title, 'The Salt Road');
  assert.deepEqual(p.entries.map((e) => [e.title, e.number, e.published, e.volume]), [['Ashes', 1, null, 'volume-1'], ['Chapter 2', 2, null, 'volume-1']]);
  assert.deepEqual(p.novel.volumes, [{ id: 'volume-1', number: 1, title: 'Book One' }]);
  assert.equal(store.getText(r.slug, p.entries[0].id), parts[0].text);
  const versions = (await call('GET', `novels/${r.slug}/versions/${p.entries[0].id}`)).versions;
  assert.deepEqual(versions.map((v) => v.reason), ['import']);
  assert.equal(JSON.stringify(store.getData(null, 'journal')), journalBefore, 'importing isn’t writing');

  // Into an existing novel: numbers carry on.
  const slug = 'the-cartographers-fox';
  const count = store.getProject(slug).entries.filter((e) => e.type === 'chapter').length;
  const r2 = await call('POST', 'import/save', { slug, parts: [{ title: '', text: 'New words here.\n' }, { title: 'Empty', text: '  ' }] });
  assert.equal(r2.chapters, 1);
  const added = store.getProject(slug).entries.find((e) => e.id === r2.first);
  assert.equal(added.published, null);
  assert.equal(added.title, `Chapter ${added.number}`);
  assert.ok(added.number > count - 1);
  await assert.rejects(handle(env, { method: 'POST', parts: ['import', 'save'], body: { title: 'X', parts: [{ title: 'a', text: ' ' }] }, now: NOW }), /empty/);
  await assert.rejects(handle(env, { method: 'POST', parts: ['import', 'save'], body: { parts: [{ text: 'x' }] }, now: NOW }), /title/);
  await assert.rejects(handle(env, { method: 'POST', parts: ['import', 'read'], body: { name: 'x.exe', data: 'AAAA' }, now: NOW }), (e) => e.status === 400);
  assert.equal(store.load().projects.length, 2, 'refused imports made no novel');
});

test('Japanese and Chinese: readings above characters come along from web pages, e-books, Word and plain text', () => {
  const shown = (blocks) => md.render(md.parse(blocks.join('\n\n')));
  const h = htmlBlocks('<body><p>彼は<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を<b><ruby>読<rt>よ</rt></ruby>む</b>。</p><p><ruby>東<rt>とう</rt>京<rt>きょう</rt></ruby> <ruby>no reading</ruby> <ruby>HP<rt>life</rt></ruby> {漢字|not one}</p><p><ruby>切<rt>き</p><p>次</p></body>');
  assert.deepEqual(h.blocks, ['彼は{漢字|かんじ}を**{読|よ}む**。', '{東|とう}{京|きょう} no reading HP (life) \\{漢字|not one}', '{切|き}', '次']);
  assert.match(shown(h.blocks), /<ruby>漢字<rt>かんじ<\/rt><\/ruby>を<strong><ruby>読<rt>よ<\/rt><\/ruby>む<\/strong>/);
  assert.match(shown(h.blocks), /\{漢字\|not one\}/, 'braces somebody typed stay braces');
  const run = (t) => `<w:r><w:t>${t}</w:t></w:r>`;
  const word = `<w:document><w:body><w:p>${run('彼は')}<w:r><w:ruby><w:rubyPr/><w:rt>${run('かんじ')}</w:rt><w:rubyBase>${run('漢')}${run('字')}</w:rubyBase></w:ruby></w:r>${run('を')}</w:p></w:body></w:document>`;
  assert.deepEqual(readManuscript('kanji.docx', zip({ 'word/document.xml': word })).blocks, ['彼は{漢字|かんじ}を']);
  const t = readManuscript('narou.txt', Buffer.from('｜火球《ファイアボール》と漢字《かんじ》、《《強く》》。\n\n他读了《红楼梦》和《三体》。\n'));
  assert.deepEqual(t.blocks, ['{火球|ファイアボール}と{漢字|かんじ}、*強く*。', '他读了《红楼梦》和《三体》。']);
  // Hostile files stay quick.
  const start = Date.now();
  htmlBlocks(`<body><p>${'<ruby>漢<rt>'.repeat(200000)}`);
  readManuscript('a.txt', Buffer.from(`${'｜漢'.repeat(200000)}《${'漢《'.repeat(200000)}`));
  readManuscript('a.docx', zip({ 'word/document.xml': `<w:p><w:r><w:t>x</w:t>${'<w:ruby><w:rubyBase>'.repeat(100000)}</w:r></w:p>` }));
  assert.ok(Date.now() - start < 4000, `${Date.now() - start} ms`);
});
