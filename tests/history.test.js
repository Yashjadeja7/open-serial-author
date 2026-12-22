'use strict';
// History: earlier versions of each chapter (lib/history.js), through the same requests the app makes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../lib/editing');
const md = require('../lib/vendor/serial-markdown');
const H = require('../lib/history');
const { handle } = require('../lib/api');
const { prepare, publish } = require('../lib/publish');
const { exampleStore } = require('./helpers');

const SLUG = 'the-cartographers-fox';
const CH = 'bridges-that-move';
const at = (min) => new Date(Date.UTC(2026, 10, 29, 12, 0) + min * 60e3).toISOString();

function setup() {
  const { store, root, keysDir } = exampleStore();
  const env = {
    mode: 'local', store, exported: () => false, keys: { status: async () => ({ has: false }) },
    prepare: (now, ws) => prepare(store, { now, keysDir, workspace: ws }),
    publish: (now) => publish(store, { now, keysDir, outDir: path.join(root, 'out') }),
  };
  const call = async (method, p, body, now = at(0)) => (await handle(env, { method, parts: p.split('/'), body, now })).json;
  const save = (text, min) => call('PUT', `novels/${SLUG}/texts/${CH}`, { text }, at(min));
  return { store, root, call, save };
}

test('while writing: a version about every five minutes, and at once before a big cut', async () => {
  const { store, call, save } = setup();
  const original = store.getText(SLUG, CH);
  await save(original + 'One more line.\n', 0);
  let list = (await call('GET', `novels/${SLUG}/versions/${CH}`)).versions;
  assert.equal(list.length, 1, 'the text from before the first change is kept');
  assert.equal(list[0].reason, 'auto');
  assert.equal(list[0].words, md.stats(original).words);
  assert.equal(list[0].text, undefined, 'the list leaves the texts out');
  await save(original + 'One more line. Two.\n', 1);
  await save(original + 'One more line. Two. Three.\n', 4);
  assert.equal((await call('GET', `novels/${SLUG}/versions/${CH}`)).versions.length, 1, 'not again within five minutes');
  await save(original + 'One more line. Two. Three. Four.\n', 6);
  list = (await call('GET', `novels/${SLUG}/versions/${CH}`)).versions;
  assert.equal(list.length, 2);
  assert.equal((await call('GET', `novels/${SLUG}/versions/${CH}/${list[0].id}`)).text, original + 'One more line. Two. Three.\n', 'newest first');
  await save(original + 'One more line. Two. Three. Four.\n', 30);
  assert.equal((await call('GET', `novels/${SLUG}/versions/${CH}`)).versions.length, 2, 'no change, no version');
  await save('Only a few words left.\n', 7);
  list = (await call('GET', `novels/${SLUG}/versions/${CH}`)).versions;
  assert.equal(list.length, 3);
  assert.equal(list[0].reason, 'big-change', 'cutting most of a chapter keeps it at once');
  assert.equal(list[0].words, md.stats(original).words + 6);
});

test('an empty chapter has nothing to keep; a new chapter starts its history on its first save', async () => {
  const { call } = setup();
  const e = await call('POST', `novels/${SLUG}/entries`, { type: 'chapter' });
  await call('PUT', `novels/${SLUG}/texts/${e.id}`, { text: 'The first words.' }, at(0));
  assert.deepEqual((await call('GET', `novels/${SLUG}/versions/${e.id}`)).versions, []);
  await call('PUT', `novels/${SLUG}/texts/${e.id}`, { text: 'The first words, and more.' }, at(1));
  assert.equal((await call('GET', `novels/${SLUG}/versions/${e.id}`)).versions.length, 1);
});

test('before tidying, replacing and restoring; the same text is never kept twice', async () => {
  const { store, call } = setup();
  const r1 = await call('POST', `novels/${SLUG}/versions/${CH}`, { reason: 'tidy' });
  assert.equal(r1.kept, true);
  assert.equal(r1.versions[0].reason, 'tidy');
  const r2 = await call('POST', `novels/${SLUG}/versions/${CH}`, { reason: 'replace' });
  assert.equal(r2.kept, false, 'same text as the newest version');
  assert.equal((await call('POST', `novels/${SLUG}/versions/${CH}`, { reason: 'publish' })).versions[0].reason, 'tidy', 'the page can only ask for its own reasons');

  const before = store.getText(SLUG, 'the-map-with-no-ink');
  const rep = await call('POST', `novels/${SLUG}/replace`, { query: 'Wren', replacement: 'Robin' });
  for (const id of rep.lastReplace.chapters) {
    const [v] = (await call('GET', `novels/${SLUG}/versions/${id}`)).versions;
    assert.equal(v.reason, id === CH ? 'tidy' : 'replace', id); // CH's text was already kept, just before
  }
  const [v] = (await call('GET', `novels/${SLUG}/versions/the-map-with-no-ink`)).versions;
  assert.equal((await call('GET', `novels/${SLUG}/versions/the-map-with-no-ink/${v.id}`)).text, before, 'the text from before the replace');
  await call('POST', `novels/${SLUG}/replace/undo`, {});
  const after = (await call('GET', `novels/${SLUG}/versions/the-map-with-no-ink`)).versions;
  assert.equal(after[0].reason, 'restore', 'undoing keeps the replaced text too');
  await assert.rejects(call('GET', `novels/${SLUG}/versions/${CH}/999`), (err) => err.status === 404);
  await assert.rejects(call('POST', `novels/${SLUG}/versions/no-such`, {}), (err) => err.status === 404);
});

test('publishing keeps every chapter, and marks the versions readers got', async () => {
  const { store, root, call } = setup();
  const r = await call('POST', 'export', {}, '2026-11-29T12:00:00Z');
  assert.equal(r.written, true);
  const versions = (id) => H.list(store, SLUG, id);
  assert.equal(versions(CH)[0].reason, 'publish');
  assert.ok(versions(CH)[0].published, 'a released chapter: published');
  const draft = store.getProject(SLUG).entries.find((e) => !e.published);
  assert.equal(versions(draft.id)[0].reason, 'publish');
  assert.equal(versions(draft.id)[0].published, undefined, 'a draft: kept, not marked published');
  assert.equal(versions('under-the-lowest-bridge')[0].published, undefined, 'a chapter coming later: not yet');
  // publishing again without changes adds nothing
  await call('POST', 'export', {}, '2026-11-29T13:00:00Z');
  assert.equal(versions(CH).length, 1);
  // nothing from History is published
  const out = path.join(root, 'out');
  const all = [];
  const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else all.push(path.relative(out, p)); } };
  walk(out);
  assert.ok(all.length > 5);
  assert.ok(!all.some((p) => /desk|versions/.test(p)), 'no History in the published files');
});

test('each chapter keeps its newest versions; versions from publishing outlast automatic ones', () => {
  const { store } = setup();
  H.keep(store, SLUG, CH, 'Published text.\n', { reason: 'publish', now: at(0), published: true });
  for (let i = 1; i <= H.MAX + 5; i++) H.keep(store, SLUG, CH, `Draft number ${i}.\n`, { reason: 'auto', now: at(i * 10) });
  const list = H.list(store, SLUG, CH);
  assert.equal(list.length, H.MAX);
  assert.equal(list[list.length - 1].reason, 'publish', 'the published one is still there');
  assert.equal(H.get(store, SLUG, CH, list[0].id).text, `Draft number ${H.MAX + 5}.\n`);
  assert.ok(!list.some((v) => v.id === 2), 'the oldest automatic ones went first');
  assert.ok(H.bigLoss('word '.repeat(300), 'word '.repeat(150)));
  assert.ok(!H.bigLoss('word '.repeat(300), 'word '.repeat(250)));
});

test('diffText: paragraph by paragraph, then word by word', () => {
  const d = E.diffText('One two three.\n\nFour five six.\n\nSeven.\n', 'One two three.\n\nFour FIVE six and more.\n\nSeven.\n\nEight nine.\n');
  assert.equal(d.added, 5);
  assert.equal(d.removed, 1);
  assert.deepEqual(d.blocks[0], { same: ['One two three.', ''] });
  assert.deepEqual(d.blocks[1].parts, [{ op: '=', t: 'Four ' }, { op: '-', t: 'five' }, { op: '+', t: 'FIVE' }, { op: '=', t: ' six' }, { op: '+', t: ' and more' }, { op: '=', t: '.' }]);
  assert.deepEqual(d.blocks[3].parts, [{ op: '+', t: '\nEight nine.' }]);
  assert.deepEqual(E.diffText('Same.\n', 'Same.\n'), { added: 0, removed: 0, blocks: [{ same: ['Same.'] }] });
  // the runs rebuild both sides, whatever the input
  const rnd = (n, seed) => Array.from({ length: n }, (_, i) => 'abcde'[(i * seed + (i >> 2)) % 5]);
  for (const [a, b] of [[rnd(40, 3), rnd(35, 7)], [[], ['x']], [['x'], []], [rnd(10, 1), rnd(10, 1)]]) {
    const runs = E.diffLists(a, b);
    assert.deepEqual(runs.filter((r) => r.op !== '+').flatMap((r) => r.items), a);
    assert.deepEqual(runs.filter((r) => r.op !== '-').flatMap((r) => r.items), b);
  }
  const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
  const runs = E.diffLists(big, big.map((l) => `${l}!`), 1e6);
  assert.deepEqual(runs.map((r) => r.op), ['-', '+'], 'too big to compare item by item: all removed, all added');
});
