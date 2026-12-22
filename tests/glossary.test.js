'use strict';
// The glossary (core §10): edited on the desk, published as glossary.json linked from novel.json,
// listing a term only once the chapter it first appears in is out (10.1).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { handle } = require('../lib/api');
const { prepare, publish } = require('../lib/publish');
const Glossary = require('../lib/glossary');
const { exampleStore } = require('./helpers');
const { specRepo } = require('../lib/check');

const NOW = '2026-11-29T12:00:00Z';
const SLUG = 'the-cartographers-fox';
const NOVEL = 'cartographers-fox.example/';
const read = (built, p) => JSON.parse(built.files.get(NOVEL + p).toString('utf8'));
const setup = () => {
  const { store, keysDir } = exampleStore();
  const env = { mode: 'local', store };
  const call = async (method, p, body) => (await handle(env, { method, parts: p.split('/'), body, now: NOW })).json;
  return { store, keysDir, call };
};

test('the worked example: released terms listed, later ones waiting, related only to listed terms', async () => {
  const { store, keysDir } = setup();
  const { built, problems } = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(problems.filter((p) => p.level === 'error'), []);
  const novel = read(built, 'novel.json');
  assert.equal(novel.glossary, 'glossary.json', 'linked from novel.json');
  const g = read(built, 'glossary.json');
  assert.equal(g.spec, '1.0');
  assert.equal(g.kind, 'glossary');
  const ids = g.terms.map((t) => t.id);
  assert.deepEqual(ids, ['wren', 'the-fox', 'seven-bridges', 'lantern-street-bridge', 'mr-pell', 'the-toll-keeper']);
  assert.ok(!ids.includes('cartographers-guild'), 'chapter 5 is a draft: the Guild waits');
  assert.ok(![...built.files.values()].some((b) => b.toString('latin1').includes('Only five members are left')), 'nothing about the Guild is public anywhere');
  assert.ok(problems.some((p) => p.level === 'note' && /1 glossary term waits for its first chapter.*Cartographers' Guild/.test(p.message)));
  // Every listed term's first chapter is in the novel; related ids point only at listed terms.
  const entryIds = new Set(novel.entries.map((e) => e.id));
  for (const t of g.terms) if (t.first_appears) assert.ok(entryIds.has(t.first_appears), t.id);
  assert.deepEqual(g.terms.find((t) => t.id === 'wren').related, ['the-fox', 'seven-bridges']);
  // The longer article and the picture are published next to it; the picture is cleaned like any other.
  const wren = g.terms.find((t) => t.id === 'wren');
  assert.equal(wren.article, 'glossary/wren.md');
  assert.match(built.files.get(NOVEL + 'glossary/wren.md').toString('utf8'), /^# Wren\n\nWren is twelve\./);
  const town = g.terms.find((t) => t.id === 'seven-bridges');
  assert.equal(town.image, 'images/bridge-map.svg');
  assert.ok(town.image_alt.length > 20);
  assert.ok(built.files.has(NOVEL + 'images/bridge-map.svg'));
  assert.ok(!('article_text' in wren), 'the desk’s own field is not published');
  // In the permanent-copy bundle too (permanence 5.3), at the same paths.
  const { readZip } = require('../lib/zip');
  const zip = readZip(built.files.get(NOVEL + 'the-cartographers-fox.zip'));
  assert.ok(zip.has('glossary.json') && zip.has('glossary/wren.md') && zip.has('images/bridge-map.svg'));

  // Once chapter 5 is out, the Guild is listed with it, and its related link to Wren appears.
  const p = store.getProject(SLUG);
  p.entries.find((e) => e.id === 'the-cartographers-guild').published = '2026-11-28T18:00:00Z';
  store.saveProject(p);
  const later = await prepare(store, { now: NOW, keysDir });
  const g2 = read(later.built, 'glossary.json');
  assert.deepEqual(g2.terms.find((t) => t.id === 'cartographers-guild').related, ['wren']);
  assert.ok(!later.problems.some((x) => /waits? for/.test(x.message)));
});

test('the spec’s validator accepts the published glossary', { skip: !specRepo() }, async () => {
  const { store, keysDir } = setup();
  const res = await publish(store, { now: NOW, keysDir });
  const { validateFolder } = require(path.join(specRepo(), 'tools', 'validate.js'));
  const out = validateFolder(res.outDir, { now: NOW });
  const g = out.results.find((r) => r.file.endsWith('glossary.json'));
  assert.ok(g, 'glossary.json is checked');
  assert.deepEqual(out.results.flatMap((r) => r.problems.filter((x) => x.level === 'error')), []);
});

test('editing: new terms get ids, the page’s changes are cleaned, unfinished terms wait', async () => {
  const { store, keysDir, call } = setup();
  const a = await call('POST', `novels/${SLUG}/glossary`, { name: 'Mrs Oduya', type: 'character', first_appears: 'the-map-with-no-ink' });
  assert.deepEqual(a, { id: 'mrs-oduya', name: 'Mrs Oduya', type: 'character', description: '', first_appears: 'the-map-with-no-ink' });
  const b = await call('POST', `novels/${SLUG}/glossary`, { name: 'Mrs Oduya' });
  assert.equal(b.id, 'mrs-oduya-2', 'ids are unique');
  const c = await call('POST', `novels/${SLUG}/glossary`, { name: '' });
  assert.match(c.id, /^term-[0-9a-f]{6}$/);

  // The page sends the whole novel back with the glossary edited.
  const { project: p } = await call('GET', `novels/${SLUG}`);
  const oduya = p.glossary.find((t) => t.id === 'mrs-oduya');
  Object.assign(oduya, {
    description: '  Runs the bakery by the Copper Bridge.  ',
    type: 'baker', // unknown type: a plain term
    aliases: ['Oduya', '', 'Oduya', 42],
    related: ['wren', 'nobody', 'mrs-oduya'],
    image: 'images/not-there.png',
    image_alt: 'x',
    article_text: '\r\n',
    sneaky: true,
  });
  p.glossary = p.glossary.filter((t) => t.id !== 'mrs-oduya-2'); // deleted
  p.glossary.push({ id: 'invented-on-the-page', name: 'Nope', type: 'place', description: 'Not made with POST' });
  p.glossary.find((t) => t.id === 'wren').first_appears = 'no-such-chapter';
  await call('PUT', `novels/${SLUG}`, p);
  const saved = store.getProject(SLUG).glossary;
  assert.deepEqual(saved.find((t) => t.id === 'mrs-oduya'), { id: 'mrs-oduya', name: 'Mrs Oduya', type: 'term', description: 'Runs the bakery by the Copper Bridge.', aliases: ['Oduya'], first_appears: 'the-map-with-no-ink', image_alt: 'x', related: ['wren'] });
  assert.ok(!saved.some((t) => t.id === 'mrs-oduya-2' || t.id === 'invented-on-the-page'));
  assert.equal(saved.find((t) => t.id === 'wren').first_appears, undefined, 'an unknown chapter is dropped');
  // A PUT without a glossary (an older page) leaves it alone.
  const { project: q } = await call('GET', `novels/${SLUG}`);
  delete q.glossary;
  await call('PUT', `novels/${SLUG}`, q);
  assert.equal(store.getProject(SLUG).glossary.length, saved.length);

  // Unfinished terms aren't listed, and the author is told why.
  const { built, problems } = await prepare(store, { now: NOW, keysDir });
  const g = read(built, 'glossary.json');
  assert.ok(g.terms.some((t) => t.id === 'mrs-oduya'));
  assert.ok(!g.terms.some((t) => t.id === c.id), 'no name, no description');
  assert.ok(problems.some((x) => x.level === 'warning' && x.term === c.id && /no name/.test(x.message)));
  // A picture needs words: an alt-less picture keeps the term back.
  const r = Glossary.publishable([{ id: 'x', name: 'X', type: 'thing', description: 'd', image: 'images/a.png' }], new Set(), []);
  assert.deepEqual([r.terms, r.unfinished], [[], [{ id: 'x', name: 'X', why: 'image_alt' }]]);

  // No finished terms at all: no glossary.json and no link.
  const p2 = store.getProject(SLUG);
  p2.glossary = [];
  store.saveProject(p2);
  const empty = await prepare(store, { now: NOW, keysDir });
  assert.equal(read(empty.built, 'novel.json').glossary, undefined);
  assert.ok(!empty.built.files.has(NOVEL + 'glossary.json'));
});

test('names in the chapters: where each term is first named, and names not in the glossary yet', async () => {
  const { call } = setup();
  const r = await call('GET', `novels/${SLUG}/glossary/mentions`);
  assert.equal(r.mentions.wren.first, 'the-map-with-no-ink');
  assert.ok(r.mentions.wren.count > 100);
  assert.equal(r.mentions['mr-pell'].first, 'the-toll-keeper', '“Pell” is an alias');
  assert.equal(r.mentions['lantern-street-bridge'].first, 'the-map-with-no-ink', 'found as “the bridge on Lantern Street”');
  assert.equal(r.mentions['cartographers-guild'].first, 'the-cartographers-guild', 'as “the Guild”');
  const names = r.candidates.map((x) => x.name);
  for (const n of ['Copper Bridge', 'Mrs Oduya', 'Heron Bridge']) assert.ok(names.includes(n), n);
  for (const n of ['The', 'She', 'Wren', 'Mr Pell', 'Seven Bridges']) assert.ok(!names.includes(n), `${n} is not offered`);
  assert.equal(r.candidates.find((x) => x.name === 'Mrs Oduya').type, 'character');

  // Words inside other words don't count; names in other scripts are found without word gaps.
  const texts = new Map([['a', 'Wrenna met Wren. *Wren’s* map. The Cartographers’ Guild.'], ['b', '星の海を渡る者。星の海。']]);
  const m = Glossary.mentions([{ id: 'w', name: 'Wren' }, { id: 's', name: '星の海' }, { id: 'g', name: "The Cartographers' Guild" }], [{ id: 'a' }, { id: 'b' }], texts);
  assert.deepEqual(m, { w: { first: 'a', count: 2, chapters: 1 }, s: { first: 'b', count: 2, chapters: 1 }, g: { first: 'a', count: 1, chapters: 1 } }, 'curly and straight apostrophes match');
});
