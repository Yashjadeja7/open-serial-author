'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { build } = require('../lib/build');
const { prepare, publish } = require('../lib/publish');
const { check, specRepo } = require('../lib/check');
const { verifyBundle } = require('../lib/bundle');
const { readZip, writeZip } = require('../lib/zip');
const { hash, exampleKey, verifySignatureFile } = require('../lib/vendor/integrity');
const { exampleStore, bigStore, addChapters, readJson } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';
const NOVEL = 'cartographers-fox.example/novel.json';
const AUTHOR = 'rheacastell.example/author.json';
const BUNDLE = 'cartographers-fox.example/the-cartographers-fox.zip';
const hasSpec = Boolean(specRepo());

test('worked example: exports with no errors and passes every validator check', async () => {
  const { store, keysDir } = exampleStore();
  const res = await publish(store, { now: NOW, keysDir });
  assert.deepEqual(res.problems.filter((p) => p.level === 'error'), []);
  assert.ok(res.written);
  if (hasSpec) {
    assert.ok(res.fullCheck);
    const { validateFolder } = require(path.join(specRepo(), 'tools', 'validate.js'));
    const out = validateFolder(res.outDir, { now: NOW });
    const errors = out.results.flatMap((r) => r.problems.filter((p) => p.level === 'error'));
    assert.deepEqual(errors, []);
    assert.equal(out.signed.length, 1);
    assert.equal(out.verified.length, 1);
  }
});

test('release times: drafts and scheduled chapters stay out; locked text never public', async () => {
  const { store, keysDir } = exampleStore();
  const { built } = await prepare(store, { now: NOW, keysDir });
  const novel = readJson(built.files, NOVEL);
  const ids = novel.entries.map((e) => e.id);
  assert.ok(!ids.includes('under-the-lowest-bridge'), 'scheduled chapter is not listed yet');
  assert.ok(!ids.includes('the-cartographers-guild'), 'draft is not listed');
  assert.ok(![...built.files.keys()].some((p) => /under-the-lowest-bridge|cartographers-guild|the-toll-keeper\.md/.test(p)), 'no unreleased or locked text file');
  const toll = novel.entries.find((e) => e.id === 'the-toll-keeper');
  assert.equal(toll.access, 'locked');
  assert.equal(toll.content, undefined);
  assert.equal(novel.total_entries, novel.entries.length);
  assert.equal(built.reports[0].nextChange, '2026-12-20T18:00:00+00:00');
});

test('release times: a scheduled chapter appears on time, and a locked one turns free on free_on', async () => {
  const { store, keysDir } = exampleStore();
  const later = (await prepare(store, { now: '2026-12-20T18:00:00Z', keysDir })).built;
  const n1 = readJson(later.files, NOVEL);
  assert.equal(n1.entries.find((e) => e.id === 'under-the-lowest-bridge').access, 'locked');
  const evenLater = (await prepare(store, { now: '2027-01-11T00:00:00Z', keysDir })).built;
  const n2 = readJson(evenLater.files, NOVEL);
  const toll = n2.entries.find((e) => e.id === 'the-toll-keeper');
  assert.equal(toll.access, 'free');
  assert.equal(toll.content, 'chapters/the-toll-keeper.md');
  assert.equal(toll.price, undefined);
  assert.equal(toll.content_hash, hash(evenLater.files.get('cartographers-fox.example/chapters/the-toll-keeper.md')));
});

test('no scheduled text ever leaks, at any time', async () => {
  const { store, keysDir } = exampleStore();
  for (const now of ['2026-10-01T00:00:00Z', '2026-10-04T16:59:59Z', '2026-10-04T17:00:00Z', NOW, '2026-12-20T17:59:59Z', '2027-03-01T00:00:00Z']) {
    const { built } = await prepare(store, { now, keysDir });
    const res = check(built.files, { now });
    assert.deepEqual(res.problems.filter((p) => p.code === 'E_SCHEDULED_LEAK'), [], now);
    const novel = readJson(built.files, NOVEL);
    for (const e of novel.entries) assert.ok(Date.parse(e.published) <= Date.parse(now), `${e.id} listed early at ${now}`);
  }
});

test('fingerprints and word counts match the files', async () => {
  const { store, keysDir } = exampleStore();
  const { built } = await prepare(store, { now: NOW, keysDir });
  const novel = readJson(built.files, NOVEL);
  for (const e of novel.entries.filter((x) => x.content)) {
    assert.equal(e.content_hash, hash(built.files.get('cartographers-fox.example/' + e.content)), e.id);
  }
  const ch1 = novel.entries.find((e) => e.id === 'the-map-with-no-ink');
  assert.ok(ch1.word_count > 1800 && ch1.word_count < 2600);
  assert.ok(built.files.has('cartographers-fox.example/chapters/images/bridge-map.svg'), 'picture copied next to the chapter');
});

test('revisions: editing a released chapter bumps the revision, with the old fingerprint', async () => {
  const { store, keysDir } = exampleStore();
  const first = await publish(store, { now: NOW, keysDir });
  const before = readJson(first.built.files, NOVEL).entries.find((e) => e.id === 'bridges-that-move');
  assert.equal(before.revision, undefined);

  // Exporting again with no changes gives byte-identical files (nothing for readers' apps to fetch).
  const again = await publish(store, { now: '2026-11-30T09:00:00Z', keysDir });
  assert.ok(again.built.files.get(NOVEL).equals(first.built.files.get(NOVEL)));
  assert.ok(again.built.files.get(BUNDLE).equals(first.built.files.get(BUNDLE)));

  const p = store.getProject('the-cartographers-fox');
  p.entries.find((e) => e.id === 'bridges-that-move').pending = { note: 'The baker now remembers the bridge.', major: true };
  store.saveProject(p);
  store.saveText('the-cartographers-fox', 'bridges-that-move', store.getText('the-cartographers-fox', 'bridges-that-move').replace('neither of them was sure', 'only the baker was sure'));
  const edited = await publish(store, { now: '2026-12-01T10:00:00Z', keysDir });
  const novel = readJson(edited.built.files, NOVEL);
  const after = novel.entries.find((e) => e.id === 'bridges-that-move');
  assert.deepEqual(after.revision, { number: 2, note: 'The baker now remembers the bridge.', major: true, previous_hash: before.content_hash });
  assert.equal(after.updated, '2026-12-01T10:00:00Z');
  assert.notEqual(after.content_hash, before.content_hash);
  assert.equal(novel.updated, '2026-12-01T10:00:00Z');
  assert.equal(store.getProject('the-cartographers-fox').entries.find((e) => e.id === 'bridges-that-move').pending, undefined, 'note used up');

  // A second small edit: revision 3, not major.
  store.saveText('the-cartographers-fox', 'bridges-that-move', store.getText('the-cartographers-fox', 'bridges-that-move') + '\nOne more line.\n');
  const third = readJson((await publish(store, { now: '2026-12-02T10:00:00Z', keysDir })).built.files, NOVEL).entries.find((e) => e.id === 'bridges-that-move');
  assert.equal(third.revision.number, 3);
  assert.equal(third.revision.major, undefined);
  assert.equal(third.revision.previous_hash, after.content_hash);
});

test('signing: same format and same signature as the spec repo’s seal tool', { skip: !hasSpec && 'spec repo not found' }, async () => {
  const { store, keysDir, root } = exampleStore();
  const res = await publish(store, { now: NOW, keysDir });
  const novelPath = path.join(res.outDir, ...NOVEL.split('/'));
  const ours = JSON.parse(fs.readFileSync(novelPath + '.sig', 'utf8'));
  const author = JSON.parse(fs.readFileSync(path.join(res.outDir, ...AUTHOR.split('/')), 'utf8'));
  assert.ok(verifySignatureFile(fs.readFileSync(novelPath), ours, author).ok);
  assert.ok(verifySignatureFile(fs.readFileSync(novelPath), ours, author, { pinned: [exampleKey().publicKeyB64] }).ok);
  const tampered = Buffer.from(fs.readFileSync(novelPath, 'utf8').replace('Seven Bridges', 'Six Bridges'));
  assert.ok(!verifySignatureFile(tampered, ours, author).ok);

  // Seal a copy with the spec's own tool: nothing to fill in, and Ed25519 gives the same signature.
  const copy = path.join(root, 'sealed');
  fs.cpSync(path.dirname(novelPath), copy, { recursive: true });
  const { seal } = require(path.join(specRepo(), 'tools', 'seal.js'));
  const theirs = seal(path.join(copy, 'novel.json'), { key: exampleKey(), keyId: 'main' });
  assert.ok(fs.readFileSync(path.join(copy, 'novel.json')).equals(fs.readFileSync(novelPath)), 'seal.js changed nothing');
  assert.equal(theirs.signature, ours.signature);
  assert.equal(theirs.key, ours.key);
});

test('permanent-copy bundle: verifies, holds only public files, and catches tampering', async () => {
  const { store, keysDir } = exampleStore();
  const { built } = await prepare(store, { now: NOW, keysDir });
  const author = readJson(built.files, AUTHOR);
  const zip = built.files.get(BUNDLE);
  const v = await verifyBundle(zip, author, { pinned: [exampleKey().publicKeyB64] });
  assert.deepEqual(v.problems, []);
  assert.ok(v.files.includes('novel.json') && v.files.includes('novel.json.sig') && v.files.includes('chapters/images/bridge-map.svg') && v.files.includes('cover.svg'));
  assert.ok(!v.files.some((f) => f.includes('toll-keeper')), 'locked text not in the bundle');

  const files = readZip(zip);
  files.set('chapters/bridges-that-move.md', Buffer.from('Rewritten by someone else.\n'));
  const bad = await verifyBundle(writeZip(files), author);
  assert.ok(!bad.ok);
  assert.match(bad.problems.join(' '), /bridges-that-move/);
  assert.ok(!(await verifyBundle(zip, author, { pinned: ['someone-elses-key'] })).ok, 'unpinned key refused');
});

test('archives: main file stays small, old archives never change, totals add up', async () => {
  const { store, project } = bigStore(250);
  const one = await publish(store, { now: '2030-01-01T00:00:00Z' });
  assert.deepEqual(one.problems.filter((p) => p.level === 'error'), []);
  const novel = readJson(one.built.files, 'long.example/novel.json');
  assert.equal(novel.entries.length, 150);
  assert.equal(novel.total_entries, 250);
  assert.deepEqual(novel.archives.map((a) => [a.url, a.from, a.to, a.count]), [['archive-001.json', 1, 100, 100]]);
  const arch1 = one.built.files.get('long.example/archive-001.json');
  assert.equal(novel.archives[0].hash, hash(arch1));

  const p = store.getProject(project.slug);
  addChapters(store, p, 251, 400);
  const two = await publish(store, { now: '2030-02-01T00:00:00Z' });
  assert.deepEqual(two.problems.filter((x) => x.level === 'error'), []);
  const novel2 = readJson(two.built.files, 'long.example/novel.json');
  assert.equal(novel2.total_entries, 400);
  assert.deepEqual(novel2.archives.map((a) => [a.url, a.from, a.to]), [['archive-001.json', 1, 100], ['archive-002.json', 101, 200]]);
  assert.ok(two.built.files.get('long.example/archive-001.json').equals(arch1), 'old archive unchanged');
  assert.equal(novel2.archives[0].updated, novel.archives[0].updated);
  assert.ok(novel2.entries.length <= 200);

  // Editing a chapter inside an archive changes that archive's fingerprint and date (core 5.5).
  store.saveText(p.slug, 'ch-5', 'Fixed a typo in chapter five.\n');
  const three = await publish(store, { now: '2030-03-01T00:00:00Z' });
  const novel3 = readJson(three.built.files, 'long.example/novel.json');
  assert.equal(novel3.archives[0].updated, '2030-03-01T00:00:00Z');
  assert.notEqual(novel3.archives[0].hash, novel.archives[0].hash);
  assert.equal(novel3.archives[1].updated, novel2.archives[1].updated);
});

test('author profile: lists every novel newest first, and the novels point back', async () => {
  const { store, keysDir } = exampleStore();
  const second = store.createProject({ title: 'A Newer Story', address: 'https://rheacastell.example/newer/' });
  second.created = '2026-11-20T00:00:00Z';
  store.saveProject(second);
  const a = store.getAuthor();
  a.otherNovels = ['https://elsewhere.example/old-story/novel.json'];
  store.saveAuthor(a);
  const { built, problems } = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(problems.filter((p) => p.level === 'error'), []);
  const author = readJson(built.files, AUTHOR);
  assert.deepEqual(author.novels, ['https://rheacastell.example/newer/novel.json', 'https://cartographers-fox.example/novel.json', 'https://elsewhere.example/old-story/novel.json']);
  assert.equal(readJson(built.files, 'rheacastell.example/newer/novel.json').authors[0].profile, author.self);
  assert.deepEqual(author.keys.map((k) => k.id), ['main']);
  assert.equal(author.keys[0].example, undefined, 'app-only flags are not published');
});

test('plain-word problems: locked chapter nobody can buy, missing connect; a cover without words only gets a reminder', async () => {
  const { store, keysDir } = exampleStore();
  const p = store.getProject('the-cartographers-fox');
  p.novel.offers = [];
  p.novel.connect = undefined;
  delete p.entries.find((e) => e.id === 'the-toll-keeper').price;
  p.novel.cover_alt = '';
  store.saveProject(p);
  const res = await publish(store, { now: NOW, keysDir });
  assert.equal(res.written, false);
  const text = res.problems.filter((x) => x.level === 'error').map((x) => x.message).join('\n');
  assert.match(text, /readers have no way to get it/);
  assert.match(text, /payment host addresses/);
  assert.doesNotMatch(text, /Describe your cover/);
  assert.match(res.problems.filter((x) => x.level === 'warning').map((x) => x.message).join('\n'), /Describe your cover/);
});

test('pictures: description required, must be added to the novel', async () => {
  const { store, keysDir } = exampleStore();
  store.saveText('the-cartographers-fox', 'wrens-first-map', 'Text.\n\n![](images/bridge-map.svg)\n\n![A dragon](images/dragon.png)\n');
  const { problems } = await prepare(store, { now: NOW, keysDir });
  const msgs = problems.filter((x) => x.level === 'error').map((x) => x.message).join('\n');
  assert.match(msgs, /alt text/);
  assert.match(msgs, /dragon\.png" isn't in this novel/);
});

test('build is pure: the same workspace and time always give the same files', async () => {
  const { store } = exampleStore();
  const ws = store.load();
  const key = { keyId: 'main', ...exampleKey() };
  const a = await build(ws, { now: NOW, key });
  const b = await build(ws, { now: NOW, key });
  assert.deepEqual([...a.files.keys()].sort(), [...b.files.keys()].sort());
  for (const [k, v] of a.files) assert.ok(v.equals(b.files.get(k)), k);
});

test('example library: every example author exports cleanly, signed and verified', async () => {
  const lib = path.join(__dirname, '..', 'examples', 'library');
  const names = fs.readdirSync(lib);
  assert.ok(names.length >= 5);
  const os = require('os');
  const { Store } = require('../lib/store');
  for (const name of names) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `osa-lib-${name}-`));
    fs.cpSync(path.join(lib, name), path.join(root, 'ws'), { recursive: true });
    const res = await publish(new Store(path.join(root, 'ws')), { now: NOW, keysDir: path.join(root, 'keys') });
    assert.deepEqual(res.problems.filter((p) => p.level === 'error'), [], name);
    if (hasSpec) {
      const { validateFolder } = require(path.join(specRepo(), 'tools', 'validate.js'));
      const out = validateFolder(res.outDir, { now: NOW });
      assert.deepEqual(out.results.flatMap((r) => r.problems.filter((p) => p.level === 'error')), [], name);
      assert.equal(out.signed.length, res.built.reports.length, `${name}: every novel signed`);
      assert.equal(out.verified.length, res.built.reports.length, `${name}: every novel verified`);
    }
  }
});

test('example library: archives and scheduling show up where expected', async () => {
  const os = require('os');
  const { Store } = require('../lib/store');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-holmes-'));
  fs.cpSync(path.join(__dirname, '..', 'examples', 'library', 'arthur-conan-doyle'), path.join(root, 'ws'), { recursive: true });
  const { built } = await prepare(new Store(path.join(root, 'ws')), { now: NOW, keysDir: path.join(root, 'keys') });
  const novel = readJson(built.files, 'adventures-of-sherlock-holmes.example/novel.json');
  assert.equal(novel.total_entries, 4);
  assert.equal(novel.archives.length, 1);
  assert.ok(!novel.entries.some((e) => e.id === 'the-five-orange-pips'), 'scheduled story not listed');
  const v = await verifyBundle(built.files.get('adventures-of-sherlock-holmes.example/the-adventures-of-sherlock-holmes.zip'), readJson(built.files, 'conandoyle.example/author.json'));
  assert.deepEqual(v.problems, []);
  assert.ok(v.files.includes('archive-001.json'));
});

test('round 2: total_chapters, signature hint, and the author profile inside the bundle', async () => {
  const { store, keysDir } = exampleStore();
  const { built } = await prepare(store, { now: NOW, keysDir });
  const novel = readJson(built.files, NOVEL);
  // Released: 1 notice, chapters 1-3 and one side story. Notices don't count as chapters.
  assert.equal(novel.total_entries, 5);
  assert.equal(novel.total_chapters, 4);
  assert.equal(novel.signature, 'novel.json.sig');
  const zip = built.files.get(BUNDLE);
  const inside = readZip(zip);
  assert.ok(inside.get('author/author.json').equals(built.files.get(AUTHOR)), 'bundle carries the same profile');
  // First-time, offline: no profile from elsewhere, only the pinned key.
  assert.deepEqual((await verifyBundle(zip, null, { pinned: [exampleKey().publicKeyB64] })).problems, []);
  assert.ok(!(await verifyBundle(zip, null, { pinned: ['someone-elses-key'] })).ok);
});

test('round 2: unsigned novels have no signature hint; archives keep total_chapters right', async () => {
  const { store } = bigStore(250);
  const p = store.getProject('long-story');
  p.entries.push({ id: 'news', type: 'notice', title: 'News', published: '2020-01-01T00:00:00Z', access: 'free' });
  store.saveText(p.slug, 'news', 'Hello.\n');
  store.saveProject(p);
  const res = await publish(store, { now: '2030-01-01T00:00:00Z' });
  assert.deepEqual(res.problems.filter((x) => x.level === 'error'), []);
  const novel = readJson(res.built.files, 'long.example/novel.json');
  assert.equal(novel.signature, undefined);
  assert.equal(novel.total_entries, 251);
  assert.equal(novel.total_chapters, 250);
  assert.ok(novel.archives.length >= 1);
});
