'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Sync = require('../lib/desk-sync');

test('every part of a desk has a place in an account, and secrets have none', () => {
  const keys = ['author', 'pfile/avatar.png', 'project/my-novel', 'text/my-novel/ch-1', 'file/my-novel/images/map.png', 'data/my-novel/versions/ch-1', 'wsdata/journal', 'locked-seal/abc_-9'];
  for (const k of keys) assert.strictEqual(Sync.keyOf(Sync.pathOf(k)), k, k);
  for (const k of ['seal/abc', 'secret/account', 'secret/host-keys', 'sync/state', 'export', 'export-private']) assert.strictEqual(Sync.pathOf(k), null, k);
  for (const p of ['../profile.json', 'novels/a/../../secret/account', 'secret/account', 'seal/abc', 'novels/a/files/../../x', 'novels/.x/project.json', 'novels\\a']) assert.strictEqual(Sync.keyOf(p), null, p);
});

test('plan: each side’s changes are kept, and words beat a deletion', () => {
  const base = { a: '1', b: '1', c: '1', d: '1', e: '1', f: '1' };
  const here = { a: '1', b: '2', c: '1', d: '2', e: '2', g: '1' }; // b, d, e changed here; f deleted here; g new
  const there = { a: '2', b: '1', d: '3', f: '2', h: '1' }; // a, d, f changed there; c, e deleted there; h new
  const p = Sync.plan(here, there, base);
  assert.deepStrictEqual(p.take.sort(), ['a', 'f', 'h']);
  assert.deepStrictEqual(p.drop, ['c']);
  assert.deepStrictEqual(p.both, ['d']);
  assert.strictEqual(p.send, true);
  assert.strictEqual(Sync.plan(base, base, base).send, false);
});

test('a novel edited on two devices keeps both changes, and two new chapters get two numbers', () => {
  const base = { slug: 'x', novel: { title: 'A', tags: ['one', 'two'] }, entries: [{ id: 'c1', number: 1, title: 'One' }, { id: 'c2', number: 2, title: 'Two' }] };
  const mine = structuredClone(base);
  mine.novel.title = 'A better title';
  mine.novel.tags = ['one', 'two', 'three'];
  mine.entries.push({ id: 'c3', type: 'chapter', number: 3, title: 'Chapter 3' });
  const theirs = structuredClone(base);
  theirs.novel.summary = 'A blurb';
  theirs.novel.tags = ['two'];
  theirs.entries[0].title = 'The first';
  theirs.entries.splice(1, 1);
  theirs.entries.push({ id: 'c3b', type: 'chapter', number: 3, title: 'Chapter 3' });
  const { value } = Sync.mergeFile('project/x', mine, theirs, base);
  assert.strictEqual(value.novel.title, 'A better title');
  assert.strictEqual(value.novel.summary, 'A blurb');
  assert.deepStrictEqual(value.novel.tags, ['two', 'three']);
  assert.deepStrictEqual(value.entries.map((e) => [e.id, e.number, e.title]), [['c1', 1, 'The first'], ['c3', 3, 'Chapter 3'], ['c3b', 4, 'Chapter 4']]);
});

test('a chapter edited on two devices: different paragraphs both stay; the same one goes to History', () => {
  const base = 'First.\n\nSecond.\n\nThird.\n';
  assert.deepStrictEqual(Sync.mergeFile('text/x/c', 'First!\n\nSecond.\n\nThird.\n', 'First.\n\nSecond.\n\nThird, longer.\n\nFourth.\n', base), { value: 'First!\n\nSecond.\n\nThird, longer.\n\nFourth.\n' });
  const clash = Sync.mergeFile('text/x/c', 'First!\n\nSecond.\n\nThird.\n', 'First?\n\nSecond.\n\nThird.\n', base);
  assert.deepStrictEqual(clash, { value: 'First!\n\nSecond.\n\nThird.\n', keepText: 'First?\n\nSecond.\n\nThird.\n' });
  // Both added different lines at the end: the same place, so nothing is guessed.
  assert.strictEqual(Sync.mergeText(`${base}\nMine.\n`, `${base}\nTheirs.\n`, base), null);
  assert.strictEqual(Sync.mergeFile('text/x/c', 'Mine.\n', 'Theirs.\n', undefined).keepText, 'Theirs.\n');
  assert.strictEqual(Sync.mergeFile('text/x/c', '', 'Theirs.\n', '').value, 'Theirs.\n');
  assert.strictEqual(Sync.merge3({ published: null }, { published: '2026-01-01T00:00:00Z' }, undefined).published, '2026-01-01T00:00:00Z', 'a planned day is never lost to a blank');
});

test('History and the writing journal join up', () => {
  const v = (at, text, reason = 'auto') => ({ id: 1, at, text, reason, words: 1 });
  const m = Sync.mergeVersions({ next: 3, versions: [v('2026-01-01T00:00:00Z', 'a'), v('2026-01-03T00:00:00Z', 'c')] }, { next: 3, versions: [v('2026-01-01T00:00:00Z', 'a'), v('2026-01-02T00:00:00Z', 'b')] });
  assert.deepStrictEqual(m.versions.map((x) => [x.id, x.text]), [[1, 'a'], [2, 'b'], [3, 'c']]);
  assert.strictEqual(m.next, 4);
  const j = Sync.mergeFile('wsdata/journal', { goal: null, days: { '2026-01-01': 5, '2026-01-02': 9 } }, { goal: 300, days: { '2026-01-01': 7 } }).value;
  assert.deepStrictEqual([j.goal, j.days], [300, { '2026-01-01': 7, '2026-01-02': 9 }]);
});
