'use strict';
// The cover maker (lib/cover.js): SVG covers from a title, fitted to the cover with fonts we can't see.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Covers = require('../lib/cover');
const { cleanPicture } = require('../lib/images');
const { wrapForPage } = require('../lib/page-libs');
const { handle } = require('../lib/api');
const { makeEbook } = require('../lib/ebook');
const { readZip } = require('../lib/zip');
const { prepare } = require('../lib/publish');
const { exampleStore } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';
const SLUG = 'the-cartographers-fox';
const TITLES = [
  'Home',
  'The Cartographer’s Fox',
  'A Very Long Title for a Web Novel About a Girl Who Draws Maps of Places That Have Not Happened Yet, Volume One',
  'Pneumonoultramicroscopicsilicovolcanoconiosis',
  '星の地図を描く狐と七つの橋の街',
  'Гордость и предубеждение',
];

// Tags open and close in order, nothing but the drawing elements we make.
function wellFormed(svg) {
  const stack = [];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z]+)\b[^>]*?(\/?)>/g)) {
    const [, close, name, self] = m;
    if (self) continue;
    if (close) { if (stack.pop() !== name) return false; } else stack.push(name);
  }
  return stack.length === 0;
}

test('every style and palette draws a clean, well-formed SVG, the same every time', () => {
  for (const style of Covers.STYLES) {
    for (const palette of Covers.PALETTES) {
      for (const title of TITLES) {
        const spec = { title, author: 'Rhea Castell', subtitle: 'Book One', style: style.id, palette: palette.id, seed: 3 };
        const svg = Covers.render(spec);
        assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 2400"'), style.id);
        assert.ok(wellFormed(svg), `${style.id}/${palette.id}: ${title}`);
        assert.ok(!/<script|<foreignObject|href=|<image|on\w+=/i.test(svg), 'nothing that runs or loads');
        assert.equal(Covers.render(spec), svg, 'the same input, the same file');
        const cleaned = cleanPicture('cover.svg', Buffer.from(svg));
        assert.deepEqual(cleaned.removed, [], 'nothing hidden to clean');
      }
    }
  }
  const a = Covers.render({ title: 'Home', style: 'geometric', seed: 1 });
  assert.notEqual(Covers.render({ title: 'Home', style: 'geometric', seed: 2 }), a, '“Try another pattern” changes the shapes');
  assert.equal(Covers.render({ title: 'Home', style: 'typographic', seed: 1 }), Covers.render({ title: 'Home', style: 'typographic', seed: 2 }));
});

test('text fitting: inside the edges, within the line limit, words kept whole when they can be', () => {
  const opts = { max: 1240, lines: 6, min: 96, maxSize: 300, family: 'serif' };
  for (const title of TITLES) {
    const r = Covers.fit(title, opts);
    assert.ok(r.lines.length >= 1 && r.lines.length <= opts.lines, title);
    assert.ok(r.size >= opts.min && r.size <= opts.maxSize, title);
    for (const line of r.lines) assert.ok(Covers.widthOf(line, { size: r.size, family: 'serif' }) <= opts.max + 1, `${line} fits`);
    if (!/^Pneumono/.test(title) && /\s/.test(title)) assert.equal(r.lines.join(' ').replace(/…$/, ''), title.slice(0, r.lines.join(' ').length).replace(/…$/, ''), 'whole words, in order');
  }
  assert.deepEqual(Covers.fit('Home', opts), { size: 300, lines: ['Home'] }, 'a short title gets the largest size');
  const long = Covers.fit('Pneumonoultramicroscopicsilicovolcanoconiosis', opts);
  assert.ok(long.lines.length > 1, 'a word too long even at the smallest size is broken');
  // Lines are balanced: not "The Lighthouse at the End of the" and "World" alone.
  const b = Covers.fit('The Lighthouse at the End of the World', { ...opts, maxSize: 120 });
  assert.deepEqual(b, { size: 120, lines: ['The Lighthouse at', 'the End of the World'] });
  // The estimate errs wide: an ordinary title is at most what a wide book font would need.
  assert.ok(Covers.widthOf('abcdefghijklmnopqrstuvwxyz', { size: 100, family: 'serif' }) >= 1350, 'Georgia’s alphabet is about 1300 wide at 100px');
});

test('words are escaped, colours checked, and the description says what the cover shows', () => {
  const svg = Covers.render({ title: '<script>alert(1)</script> & “Fox”', author: 'A "B" <C>', colors: { bg: 'red;stroke:url(x)', ink: '#ABCDEF' } });
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; “Fox”'));
  assert.ok(svg.includes('fill="#0f1b2d"'), 'a colour that isn’t #rrggbb is ignored');
  assert.ok(svg.includes('fill="#abcdef"'));
  assert.equal(Covers.contrast('#000000', '#ffffff'), 21);
  for (const p of Covers.PALETTES) assert.ok(Covers.contrast(p.ink, p.bg) >= 7, `${p.name}: lettering on background`);
  assert.ok(Covers.readable({ palette: 'midnight', colors: { ink: '#1a2a3d' } }) < 4.5, 'the page warns about this one');
  assert.equal(Covers.describe({ title: 'Home', author: 'Mira Okafor', style: 'minimal', palette: 'forest' }),
    'The title “Home” with the name Mira Okafor, in small spaced capitals inside a thin frame, pale green on deep forest green, with moss and ochre.');
  assert.equal(Covers.describe({ title: 'Home', style: 'gradient', colors: { bg: '#000000' } }), 'The title “Home”, in bold lettering over a soft gradient.', 'changed colours aren’t named wrongly');
});

test('the page’s copy draws the same covers (no requires, nothing from Node)', () => {
  const ctx = { window: {}, Intl };
  vm.createContext(ctx);
  vm.runInContext(wrapForPage(fs.readFileSync(path.join(__dirname, '..', 'lib', 'cover.js'), 'utf8'), 'Covers'), ctx);
  for (const style of Covers.STYLES) {
    const spec = { title: 'The Cartographer’s Fox', author: 'Rhea Castell', style: style.id, palette: 'dusk', seed: 4 };
    assert.equal(ctx.window.Covers.render(spec), Covers.render(spec));
  }
});

test('saved as the cover through the picture path: kept, published and in the e-book; the choices kept on the desk', async () => {
  const { store } = exampleStore();
  const env = { mode: 'local', store };
  const call = async (method, p, body) => (await handle(env, { method, parts: p.split('/'), body, now: NOW })).json;
  const svg = Covers.render({ title: 'The Cartographer’s Fox', author: 'Rhea Castell', style: 'geometric', palette: 'ember' });
  const r = await call('POST', `novels/${SLUG}/files`, { kind: 'cover', name: 'cover.svg', data: Buffer.from(svg).toString('base64') });
  assert.equal(r.name, 'cover.svg');
  assert.equal(store.getProject(SLUG).novel.cover, 'cover.svg');
  assert.equal(store.readFile(SLUG, 'cover.svg').toString('utf8'), svg);
  const design = await call('PUT', `novels/${SLUG}/cover-design`, { style: 'geometric', palette: 'ember', colors: { bg: '#112233', ink: 'nope' }, seed: 2, subtitle: 'Book One', extra: 'dropped' });
  assert.deepEqual(design, { style: 'geometric', palette: 'ember', colors: { bg: '#112233' }, seed: 2, subtitle: 'Book One', alt: undefined });
  assert.deepEqual(await call('GET', `novels/${SLUG}/cover-design`), { style: 'geometric', palette: 'ember', colors: { bg: '#112233' }, seed: 2, subtitle: 'Book One' });
  const { built, problems } = await prepare(store, { now: NOW, keysDir: '/nonexistent' });
  assert.deepEqual(problems.filter((p) => /cover/i.test(p.message)), [], 'the standard’s check accepts an SVG cover');
  assert.ok([...built.files.keys()].some((k) => k.endsWith('cover.svg')), 'published with the novel');
  const ws = store.load();
  const book = makeEbook(ws.projects.find((x) => x.project.slug === SLUG), ws.author, { kind: 'published', now: NOW });
  const zip = readZip(Buffer.from(book.bytes));
  const opf = Buffer.from(zip.get('OEBPS/package.opf')).toString('utf8');
  assert.match(opf, /properties="cover-image"/);
  assert.equal(Buffer.from(zip.get('OEBPS/images/cover.svg')).toString('utf8'), svg, 'the made cover is the e-book’s cover');
});
