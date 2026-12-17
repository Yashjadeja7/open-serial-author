'use strict';
// The author's own Open Serial host (host/ in the standard's repo): with its address set, publishing
// writes the host's connect and comments addresses into novel.json, and lays out locked chapters (with
// their pictures cleaned) in a private folder for the host, never among the files to upload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { prepare, publish } = require('../lib/publish');
const { hostMatches } = require('../lib/build');
const { mergeProject } = require('../lib/api');
const { specRepo } = require('../lib/check');
const { MARKER } = require('../lib/store');
const { crc32 } = require('../lib/zip');
const { exampleStore, readJson } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';
const SLUG = 'the-cartographers-fox';
const NOVEL = 'cartographers-fox.example/novel.json';
const LOCKED = 'the-toll-keeper'; // released, locked until 2027
const chunk = (type, data) => { const t = Buffer.from(type, 'latin1'); const h = Buffer.alloc(4); h.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([h, t, data, c]); };
const pngWithGps = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', Buffer.alloc(13, 1)), chunk('tEXt', Buffer.from('Author\0Asha')), chunk('eXIf', Buffer.from('MM GPS 12.9716N 77.5946E')),
  chunk('IDAT', Buffer.from('pixels')), chunk('IEND', Buffer.alloc(0))]);
const hasSecret = (b) => b.includes(Buffer.from('12.9716')) || b.includes(Buffer.from('Asha'));

function withHost(address = 'https://cartographers-fox.example/') {
  const ctx = exampleStore();
  const p = ctx.store.getProject(SLUG);
  p.host = { address };
  delete p.novel.connect; // the host's own addresses replace whatever was typed
  ctx.store.saveProject(p);
  return ctx;
}

test('with a host: connect and comments point at the novel’s own site, even for a free novel', async () => {
  const { store, keysDir } = withHost();
  const { built, problems } = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(problems.filter((x) => x.level === 'error'), []);
  const novel = readJson(built.files, NOVEL);
  assert.deepEqual(novel.connect, { page: 'https://cartographers-fox.example/unlock', token: 'https://cartographers-fox.example/unlock/token' });
  assert.deepEqual(novel.comments, { api: 'https://cartographers-fox.example/api/comments' });
  const rep = built.reports.find((r) => r.slug === SLUG);
  assert.equal(rep.host.site, 'cartographers-fox.example');

  // A free novel in a sub-folder: comments live under that folder; sign-in still goes in (to comment).
  const p = store.getProject(SLUG);
  p.novel.address = 'https://cartographers-fox.example/fox/';
  p.novel.offers = [];
  for (const e of p.entries) { e.access = 'free'; delete e.price; delete e.tier; }
  store.saveProject(p);
  const again = await prepare(store, { now: NOW, keysDir });
  const free = readJson(again.built.files, 'cartographers-fox.example/fox/novel.json');
  assert.deepEqual(free.comments, { api: 'https://cartographers-fox.example/fox/api/comments' });
  assert.equal(free.connect.page, 'https://cartographers-fox.example/unlock');
  assert.equal(again.built.privateFiles.size, 0, 'nothing locked, nothing private');
});

test('locked chapters go to the private folder, laid out for the host, pictures cleaned', async () => {
  const { store, keysDir } = withHost();
  store.saveFile(SLUG, 'images/secret-map.png', pngWithGps());
  store.saveText(SLUG, LOCKED, `${store.getText(SLUG, LOCKED)}\n![The toll map.](images/secret-map.png)\n`);
  const { built, problems } = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(problems.filter((x) => x.level === 'error'), []);
  assert.deepEqual([...built.privateFiles.keys()].sort(), [
    'cartographers-fox.example/images/secret-map.png',
    `cartographers-fox.example/texts/${LOCKED}.md`,
  ]);
  assert.match(built.privateFiles.get(`cartographers-fox.example/texts/${LOCKED}.md`).toString('utf8'), /!\[The toll map\.\]\(images\/secret-map\.png\)/);
  assert.ok(!hasSecret(built.privateFiles.get('cartographers-fox.example/images/secret-map.png')), 'hidden details removed');
  // Never among the public files: not the text, not the picture.
  for (const [k, v] of built.files) {
    assert.ok(!k.includes('secret-map'), k);
    assert.ok(!v.includes(Buffer.from('![The toll map.]')), k);
  }
  // A locked chapter with no text: readers would pay for nothing.
  store.saveText(SLUG, LOCKED, '');
  const empty = await prepare(store, { now: NOW, keysDir });
  assert.ok(empty.problems.some((x) => x.level === 'error' && x.entry === LOCKED && /no text yet/.test(x.message)));
});

test('publishing writes the private folder next to the export, and empties it without a host', async () => {
  const { store, keysDir } = withHost();
  const res = await publish(store, { now: NOW, keysDir });
  assert.ok(res.written);
  const priv = path.join(store.dir, 'private');
  assert.equal(res.privateDir, priv);
  assert.ok(fs.existsSync(path.join(priv, 'cartographers-fox.example', 'texts', `${LOCKED}.md`)));
  assert.ok(!fs.existsSync(path.join(res.outDir, 'cartographers-fox.example', 'texts')), 'never in the export');
  if (specRepo()) {
    const { validateFolder } = require(path.join(specRepo(), 'tools', 'validate.js'));
    const out = validateFolder(res.outDir, { now: NOW });
    assert.deepEqual(out.results.flatMap((r) => r.problems.filter((x) => x.level === 'error')), []);
  }
  // Without a host: today's behaviour (the typed payment addresses, no comments), and the private
  // folder is emptied so it never keeps chapters that aren't locked any more.
  const p = store.getProject(SLUG);
  delete p.host;
  p.novel.connect = { page: 'https://pay.example/unlock', token: 'https://pay.example/unlock/token' };
  store.saveProject(p);
  const res2 = await publish(store, { now: NOW, keysDir });
  assert.ok(res2.written);
  assert.equal(res2.privateDir, null);
  assert.deepEqual(fs.readdirSync(priv), [MARKER]);
  const novel = JSON.parse(fs.readFileSync(path.join(res2.outDir, NOVEL), 'utf8'));
  assert.deepEqual(novel.connect, { page: 'https://pay.example/unlock', token: 'https://pay.example/unlock/token' });
  assert.equal(novel.comments, undefined);
  // The private folder may never sit inside the export, or hold it.
  await assert.rejects(publish(store, { now: NOW, keysDir, privateDir: path.join(res2.outDir, 'private') }), /must not be inside/);
});

test('reported numbers: written when present, in UTC when the time zone is hidden, junk left out', async () => {
  const { store, keysDir } = withHost();
  const p = store.getProject(SLUG);
  p.novel.reported = { views: 1200, downloads: 40, supporters: 3, unlocks: 5, comments: 12, likes: -2, junk: 'x', since: '2026-11-01T09:00:00+05:30', updated: '2026-11-29T10:00:00+05:30' };
  store.saveProject(p);
  const a = store.getAuthor();
  a.hideTimeZone = true;
  store.saveAuthor(a);
  const { built } = await prepare(store, { now: NOW, keysDir });
  assert.deepEqual(readJson(built.files, NOVEL).reported, { views: 1200, downloads: 40, supporters: 3, unlocks: 5, comments: 12, since: '2026-11-01T03:30:00Z', updated: '2026-11-29T04:30:00Z' });
  delete p.novel.reported.updated; // not a valid report without it
  store.saveProject(p);
  const again = await prepare(store, { now: NOW, keysDir });
  assert.equal(readJson(again.built.files, NOVEL).reported, undefined);
});

test('the host’s address: its own site, or a local test copy of it; saving keeps or clears it', async () => {
  const self = 'https://cartographers-fox.example/novel.json';
  assert.ok(hostMatches('https://cartographers-fox.example', self));
  assert.ok(hostMatches('http://127.0.0.1:7400/sites/cartographers-fox.example/', self));
  assert.ok(!hostMatches('http://127.0.0.1:7400/sites/cartographers-fox.example.evil/', self));
  assert.ok(!hostMatches('https://elsewhere.example/', self));
  const { store, keysDir } = withHost('https://elsewhere.example/');
  const { problems } = await prepare(store, { now: NOW, keysDir });
  assert.ok(problems.some((x) => x.level === 'warning' && /isn't your novel's site/.test(x.message)));

  const disk = store.getProject(SLUG);
  assert.deepEqual(mergeProject(disk, { ...disk, host: { address: ' https://cartographers-fox.example/ ' } }).host, { address: 'https://cartographers-fox.example/' });
  assert.equal(mergeProject(disk, { ...disk, host: { address: '' } }).host, undefined);
  assert.deepEqual(mergeProject(disk, { novel: disk.novel, entries: disk.entries }).host, { address: 'https://elsewhere.example/' }, 'kept when not sent');
});
