'use strict';
// What the author allows, the proof of how a novel was written, and a seal that was lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const { exampleStore, readJson } = require('./helpers');
const { prepare } = require('../lib/publish');
const Rights = require('../lib/rights');
const { handle } = require('../lib/api');
const { readZip } = require('../lib/zip');
const { newProject } = require('../lib/ids');

const NOW = '2026-11-29T12:00:00Z';

test('the plain questions give every licence the format knows, and back again', () => {
  for (const id of Object.keys(Rights.LICENSES)) assert.equal(Rights.idFor(Rights.answersFor(id)), id);
  assert.equal(Rights.idFor({}), 'all-rights-reserved', 'no answer allows nothing');
  assert.equal(Rights.rightsLine('CC0-1.0', 2026, 'Rhea'), '© 2026 Rhea. Dedicated to the public domain (CC0 1.0).');
  assert.ok(Rights.isOurLine(Rights.rightsLine('CC-BY-NC-ND-4.0', 2026, 'A. B. Vale')));
  assert.ok(!Rights.isOurLine('© 2026 Rhea. Ask me on my website.'));
});

test('a new novel allows nothing until its author says so, and still says whose it is', async () => {
  const p = newProject({ title: 'Mine' });
  assert.equal(p.copies.allowed, false);
  assert.equal(p.novel.license.id, 'all-rights-reserved');
  const { store, keysDir } = exampleStore();
  const fox = store.getProject('the-cartographers-fox');
  delete fox.novel.rights;
  fox.novel.license = { id: 'all-rights-reserved' };
  store.saveProject(fox);
  const { built } = await prepare(store, { now: NOW, keysDir });
  const path = [...built.files.keys()].find((k) => k.endsWith('/novel.json'));
  assert.match(readJson(built.files, path).rights, /^© 20\d\d .+\. All rights reserved\.$/);
});

test('the takedown letter has all six parts, and leaves what only the author knows as gaps', () => {
  const text = Rights.letter({ title: 'The Salt Road', author: 'Rhea', address: 'https://a.example/', first: '2026-12-01', links: ['https://copy.example/1', 'https://copy.example/2'] });
  for (const n of ['(i)', '(ii)', '(iii)', '(iv)', '(v)', '(vi)']) assert.ok(text.includes(n), n);
  assert.match(text, /https:\/\/copy\.example\/1\n {2}https:\/\/copy\.example\/2/);
  assert.match(text, /\/s\/ \[type your full legal name\]/);
  assert.match(text, /penalty of perjury/);
});

function envFor(store, keysDir) {
  let n = 0;
  return {
    mode: 'local', store, exported: () => false, prepare: (now, workspace) => prepare(store, { now, keysDir, workspace }),
    keys: { create: async () => ({ publicKey: `new-key-${++n}` }), status: async (a) => ({ has: true, id: a.signingKey }) },
  };
}

test('proof of a novel: published files, dated drafts and a letter; never the seal’s secret', async () => {
  const { store, keysDir } = exampleStore();
  const env = envFor(store, keysDir);
  const call = (method, path, body, now = NOW) => handle(env, { method, parts: path.split('/'), body, now });
  await call('PUT', 'novels/the-cartographers-fox/texts/wrens-first-map', { text: 'A second try at the first line.' }, '2026-11-20T10:00:00Z');
  await call('PUT', 'novels/the-cartographers-fox/texts/wrens-first-map', { text: 'A third try at the first line.' }, '2026-11-21T10:00:00Z');
  const full = await call('GET', 'novels/the-cartographers-fox/proof/full');
  const files = readZip(full.file.bytes);
  const names = [...files.keys()];
  assert.ok(names.includes('published/novel.json') && names.includes('published/novel.json.sig') && names.includes('READ-ME.html') && names.includes('letter.txt'), names.slice(0, 8).join());
  assert.ok(names.filter((x) => x.startsWith('drafts/wrens-first-map/')).length >= 2, 'the older text and the text now');
  assert.match(files.get('letter.txt').toString('utf8'), /The Cartographer/);
  assert.ok(![...files.values()].some((b) => /secret seed/i.test(b.toString('utf8'))));
  const short = readZip((await call('GET', 'novels/the-cartographers-fox/proof/short')).file.bytes);
  assert.ok(![...short.keys()].some((x) => x.startsWith('drafts/')), 'the short one keeps drafts private');
});

test('a lost or stolen seal is retired, and a new one takes over', async () => {
  const { store, keysDir } = exampleStore();
  const env = envFor(store, keysDir);
  const a = store.getAuthor();
  a.keys = [{ id: 'main', public_key: 'old', created: NOW }];
  a.signingKey = 'main';
  store.saveAuthor(a);
  await handle(env, { method: 'POST', parts: ['keys', 'replace'], body: {}, now: NOW });
  const after = store.getAuthor();
  assert.equal(after.keys.length, 2);
  assert.equal(after.keys[0].revoked, NOW);
  assert.equal(after.signingKey, after.keys[1].id);
  assert.equal(after.keys[1].public_key, 'new-key-1');
});
