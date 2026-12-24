'use strict';
// Long novels: every text is read once, planned releases stay small, web pages for the free chapters,
// and a new seal that the old one vouches for.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { build } = require('../lib/build');
const { prepare, publish } = require('../lib/publish');
const { BrowserStore } = require('../lib/browser/env');
const { makeSeal } = require('../lib/keyring');
const { createKey } = require('../lib/keys');
const { hash, verify, verifySignatureFile, newKeysAccepted } = require('../lib/vendor/integrity');
const { readZip } = require('../lib/zip');
const md = require('../lib/vendor/serial-markdown');
const Texts = require('../lib/texts');
const History = require('../lib/history');
const Releases = require('../lib/releases');
const { exampleStore, bigStore, addChapters, readJson } = require('./helpers');

test('what the desk knows about a text is right, and worked out once', async () => {
  const raw = '\ufeffA *red* door.\r\n\r\n![A door](images/door.png)\r\n\r\n#### too deep';
  const a = Texts.about(raw);
  const tidy = 'A *red* door.\n\n![A door](images/door.png)\n\n#### too deep\n';
  assert.equal(a.text, tidy);
  assert.equal(a.hash, hash(Buffer.from(tidy)));
  assert.equal(a.print, crypto.createHash('sha256').update(tidy).digest('hex'));
  assert.equal(a.words, md.stats(tidy).words);
  assert.deepEqual(a.problems, md.lint(tidy));
  assert.deepEqual(a.pictures, ['images/door.png']);
  assert.equal(Texts.about(raw), a);
  assert.equal(Texts.about(undefined).words, 0);
  const many = Array.from({ length: 300 }, (_, i) => `Text ${i}.`);
  await Texts.ready(many);
  for (const t of many) assert.equal(Texts.about(t).hash, hash(Buffer.from(`${t}\n`)));
});

test('a web page for every free chapter, and only for those', async () => {
  const { store, project } = bigStore(250);
  const p = store.getProject(project.slug);
  p.novel.summary = 'A long road.';
  store.saveText(p.slug, 'ch-249', 'A **bold** <b>try</b>.\n');
  Object.assign(p.entries[248], { notes: [{ text: 'Thanks!', position: 'before' }] });
  Object.assign(p.entries[249], { access: 'locked', price: [{ amount: 1, currency: 'EUR' }] });
  p.novel.connect = { page: 'https://long.example/unlock', token: 'https://long.example/unlock/token' };
  p.entries.push({ id: 'soon', type: 'chapter', number: 251, title: 'Not yet', published: '2031-01-01T00:00:00Z', access: 'free' });
  store.saveText(p.slug, 'soon', 'A secret.\n');
  store.saveProject(p);
  const { files } = await build(store.load(), { now: '2030-01-01T00:00:00Z' });
  const page = (name) => { const b = files.get(`long.example/${name}`); return b && b.toString('utf8'); };
  const last = page('chapters/ch-249.html');
  assert.match(last, /<title>Chapter 249 · Long Story<\/title>/);
  assert.match(last, /<p>A <strong>bold<\/strong> &lt;b&gt;try&lt;\/b&gt;\.<\/p>/);
  assert.match(last, /<aside><p>Thanks!<\/p><\/aside>/);
  assert.match(last, /rel="alternate" type="application\/vnd\.openserial\+json" href="\.\.\/novel\.json"/);
  assert.match(last, /href="ch-248\.html">Previous/);
  assert.match(last, /Next: early access/);
  assert.equal(page('chapters/ch-250.html'), undefined, 'locked');
  assert.equal(page('chapters/soon.html'), undefined, 'not out yet');
  assert.ok(![...files.values()].some((b) => b.includes('A secret.') || b.includes('Not yet')));
  // The novel's page lists the newest; the earlier ones have a page of their own that never changes.
  assert.match(page('index.html'), /<a href="archive-001\.html">Chapters 1–100<\/a>/);
  assert.ok(page('index.html').includes('href="chapters/ch-249.html"') && !page('index.html').includes('ch-5.html'));
  assert.ok(page('archive-001.html').includes('href="chapters/ch-5.html"'));
  // Every link between the pages leads somewhere.
  for (const [name, b] of files) {
    if (!name.endsWith('.html')) continue;
    for (const [, to] of b.toString('utf8').matchAll(/href="([^":#]+)"/g)) assert.ok(files.has(new URL(to, `https://${name}`).href.slice(8).replace(/\/$/, '/index.html')), `${name} -> ${to}`);
  }

  p.novel.rating = 'adult';
  store.saveProject(p);
  const adult = await build(store.load(), { now: '2030-01-01T00:00:00Z' });
  assert.ok(![...adult.files.keys()].some((f) => f.includes('chapters/') && f.endsWith('.html')), 'a novel for adults opens in an app that asks first');
  p.novel.rating = 'teen';
  p.novel.unlisted = true;
  store.saveProject(p);
  const quiet = await build(store.load(), { now: '2030-01-01T00:00:00Z' });
  for (const [name, b] of quiet.files) if (name.startsWith('long.example/') && name.endsWith('.html')) assert.match(b.toString('utf8'), /<meta name="robots" content="noindex">/, name);
});

test('publishing again reuses what didn’t change, and looks at History once per novel', async () => {
  const { store, project } = bigStore(120);
  const one = await build(store.load(), { now: '2030-01-01T00:00:00Z' });
  store.saveText(project.slug, 'ch-7', 'Another seven.\n');
  const two = await build(store.load(), { now: '2030-01-02T00:00:00Z' });
  const same = [...two.files].filter(([p, b]) => one.files.get(p) === b).length;
  assert.equal(same, 119 * 2, 'the very same bytes for every other chapter and its page');

  let saves = 0;
  const saveData = store.saveData.bind(store);
  store.saveData = (slug, name, v) => { if (name === 'versions-index') saves++; return saveData(slug, name, v); };
  History.beforePublish(store, '2030-01-01T00:00:00Z');
  History.afterPublish(store, '2030-01-01T00:00:00Z');
  assert.equal(saves, 2);
  let reads = 0;
  const getData = store.getData.bind(store);
  store.getData = (slug, name) => { if (name.startsWith('versions/')) reads++; return getData(slug, name); };
  History.beforePublish(store, '2030-01-02T00:00:00Z');
  History.afterPublish(store, '2030-01-02T00:00:00Z');
  assert.deepEqual([saves, reads], [2, 0], 'nothing new: nothing read, nothing written');
  assert.ok(History.list(store, project.slug, 'ch-7')[0].published);
});

// The web version's desk, without a browser.
function webDesk(n, now) {
  const store = new BrowserStore(new Map());
  store.saveAuthor({ name: 'Test Author', address: 'https://author.example/author.json', keys: [] });
  const p = store.createProject({ title: 'Long Story' });
  p.novel.rating = 'all';
  addChapters(store, p, 1, n);
  const env = {
    store, signing: 'unsupported', keys: { status: async () => ({ has: false }) },
    prepare: async (t, ws) => { const built = await build(ws || store.load(), { now: t }); return { built, problems: built.problems }; },
  };
  const at = (days) => new Date(Date.parse(now) + days * 864e5).toISOString().replace('.000', '');
  return { store, env, slug: p.slug, at };
}

test('planned releases: only what changes is remembered, and it adds up to the same', async () => {
  const now = '2030-01-01T00:00:00Z';
  const { store, env, slug, at } = webDesk(230, now);
  const p = store.getProject(slug);
  for (let i = 0; i < 30; i++) p.entries[200 + i].published = at(i + 1);
  store.saveProject(p);
  const made = await Releases.prepare(env, { address: 'https://pages.test/@me/', now });
  assert.equal(made.ok, true, JSON.stringify(made.problems));
  assert.equal(made.versions.length, 31);
  Releases.remember(env, made, now);
  const live = store.getData(null, 'live');
  for (const v of live.planned) assert.deepEqual(Object.keys(v.projects[0].released).length, 1, 'one chapter comes out: one is remembered');
  assert.ok(JSON.stringify(live).length < 20000);

  // The device was off for three weeks: the desk then knows what it would have known.
  const later = structuredClone(store.getProject(slug));
  Releases.adopt(env, at(21.5));
  const then = store.getProject(slug);
  assert.equal(then.entries.filter((e) => e.released).length, 221);
  assert.equal(later.entries.filter((e) => e.released).length, 200);
  assert.equal(store.getData(null, 'live').planned.length, 9);
  const direct = await build({ ...store.load(), projects: [{ project: then, texts: store.texts(slug), files: new Map() }] }, { now: at(21) });
  const planned = made.versions[21].files.get(`${slug}/novel.json`);
  assert.equal(JSON.parse(planned).entries.length, readJson(direct.files, `pages.test/@me/${slug}/novel.json`).entries.length);
  assert.ok(planned.equals(direct.files.get(`pages.test/@me/${slug}/novel.json`)), 'building from what it remembers changes nothing');
});

test('every change to a sealed novel has a later date, even when the clock went back', async () => {
  const { store, project } = bigStore(3);
  const novelAt = async (now, text) => {
    store.saveText(project.slug, 'ch-1', text);
    const r = await publish(store, { now });
    return readJson(r.built.files, 'long.example/novel.json').updated;
  };
  assert.equal(await novelAt('2030-01-01T00:00:00Z', 'One.\n'), '2030-01-01T00:00:00Z');
  assert.equal(await novelAt('2030-01-01T00:00:00Z', 'One!\n'), '2030-01-01T00:00:01Z', 'twice within a second');
  assert.equal(await novelAt('2029-12-31T00:00:00Z', 'One?\n'), '2030-01-01T00:00:02Z', 'a clock set back');
  assert.equal(await novelAt('2030-02-01T00:00:00Z', 'One?\n'), '2030-01-01T00:00:02Z', 'nothing changed');
});

test('a new seal: the old one vouches for it, so readers’ apps don’t have to ask', async () => {
  const { store, keysDir } = exampleStore();
  const author = store.getAuthor();
  author.keys = [];
  delete author.signingKey;
  store.saveAuthor(author);
  const env = { store, keys: { create: async () => createKey(keysDir) } };
  const NOVEL = 'cartographers-fox.example/novel.json';
  const now = '2027-01-01T00:00:00Z';
  await makeSeal(env, now);
  const one = await publish(store, { now, keysDir });
  const AUTHOR = [...one.built.files.keys()].find((f) => f.endsWith('author.json'));
  assert.ok(!one.built.files.has(`${AUTHOR}.sig`), 'the first seal has nothing before it');
  const first = store.getAuthor().keys[0].public_key;

  await makeSeal(env, '2027-02-01T00:00:00Z', { retire: true });
  const two = await publish(store, { now: '2027-02-01T00:00:00Z', keysDir });
  const profile = two.built.files.get(AUTHOR);
  const sig = readJson(two.built.files, `${AUTHOR}.sig`);
  const data = JSON.parse(profile);
  assert.equal(data.updated, '2027-02-01T00:00:00Z');
  assert.ok(verify(profile, sig.signature, first));
  const taken = newKeysAccepted(profile, sig, data, { pinned: [first] });
  assert.equal(taken.ok, true, taken.reason);
  assert.deepEqual(taken.keys, [store.getAuthor().keys[1].public_key], 'the new one in, the retired one out');
  assert.equal(verifySignatureFile(two.built.files.get(NOVEL), readJson(two.built.files, `${NOVEL}.sig`), data, { pinned: taken.keys }).ok, true);
  const zip = [...two.built.files.keys()].find((f) => f.endsWith('.zip'));
  assert.ok(readZip(two.built.files.get(zip)).has('author/author.json.sig'), 'also in the download copy');

  // Nothing changed: the same date and the same bytes. Something changed: later.
  const three = await prepare(store, { now: '2027-03-01T00:00:00Z', keysDir });
  assert.ok(three.built.files.get(AUTHOR).equals(profile));
  store.saveAuthor({ ...store.getAuthor(), bio: 'New words.' });
  const four = await prepare(store, { now: '2027-03-01T00:00:00Z', keysDir });
  assert.equal(readJson(four.built.files, AUTHOR).updated, '2027-03-01T00:00:00Z');
});
