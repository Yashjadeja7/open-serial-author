'use strict';
// Find and replace across a whole novel (lib/api.js), with Undo for the last "replace all".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../lib/editing');
const { handle } = require('../lib/api');
const { exampleStore } = require('./helpers');

const SLUG = 'the-cartographers-fox';
const NOW = '2026-11-29T12:00:00Z';

function setup() {
  const { store, root } = exampleStore();
  const env = { mode: 'local', store, exported: () => false, keys: { status: async () => ({ has: false }) } };
  const call = async (method, p, body) => (await handle(env, { method, parts: p.split('/'), body, now: NOW })).json;
  return { store, root, call };
}

test('searchTexts: counts every match, sends the words around the first ones', () => {
  const list = [{ id: 'a', text: 'Wren and wren.\nNo one.\n' }, { id: 'b', text: 'nothing here' }, { id: 'c', text: 'wren '.repeat(50) }];
  const r = E.searchTexts(list, 'wren', {}, { perChapter: 10, max: 15 });
  assert.equal(r.total, 52);
  assert.deepEqual(r.chapters.map((c) => [c.id, c.count, c.matches.length]), [['a', 2, 2], ['c', 50, 10]]);
  assert.equal(r.shown, 12);
  assert.deepEqual(r.chapters[0].matches[1], { start: 9, end: 13, line: 1, before: 'Wren and ', match: 'wren', after: '.' });
  assert.equal(E.searchTexts(list, 'wren', {}, { perChapter: 10, max: 5 }).chapters[1].matches.length, 3, 'stops at the overall limit');
  assert.equal(E.searchTexts(list, '').total, 0);
});

test('find across the novel: every chapter, side story and news item, drafts included, in story order', async () => {
  const { store, call } = setup();
  const p = store.getProject(SLUG);
  const r = await call('POST', `novels/${SLUG}/find`, { query: 'wren' });
  assert.ok(r.total > 100);
  const ids = r.chapters.map((c) => c.id);
  const draft = p.entries.find((e) => !e.published);
  assert.ok(ids.includes(draft.id), 'the draft is searched');
  const order = p.entries.filter((e) => ids.includes(e.id) && e.type !== 'notice').sort((a, b) => a.number - b.number).map((e) => e.id);
  assert.deepEqual(ids.filter((id) => order.includes(id)), order);
  assert.equal(r.chapters.reduce((n, c) => n + c.count, 0), r.total);
  assert.equal(r.lastReplace, null);
  const maps = (await call('POST', `novels/${SLUG}/find`, { query: 'map' })).total;
  const whole = await call('POST', `novels/${SLUG}/find`, { query: 'map', wholeWord: true });
  const cased = await call('POST', `novels/${SLUG}/find`, { query: 'Map', matchCase: true });
  assert.ok(whole.total > 0 && whole.total < maps, 'whole words only: not “maps” or “mapmaker”');
  assert.ok(cased.total > 0 && cased.total < maps);
  for (const c of cased.chapters) for (const m of c.matches) assert.equal(m.match, 'Map');
  // news items are searched too
  store.saveText(SLUG, 'sunday-chapters', 'A note about Wren.\n');
  assert.ok((await call('POST', `novels/${SLUG}/find`, { query: 'note about wren' })).chapters.some((c) => c.id === 'sunday-chapters'));
  assert.equal((await call('POST', `novels/${SLUG}/find`, { query: '' })).total, 0);
});

test('replace all, then undo: every chapter goes back exactly as it was', async () => {
  const { store, call } = setup();
  const before = store.texts(SLUG);
  const r = await call('POST', `novels/${SLUG}/replace`, { query: 'wren', replacement: 'robin' });
  assert.ok(r.count > 100);
  assert.equal(r.lastReplace.query, 'wren');
  assert.equal(r.lastReplace.chapters.length, r.chapters);
  const after = store.texts(SLUG);
  for (const [id, text] of after) {
    assert.ok(!/wren/i.test(text), `${id}: nothing left to find`);
    if (/wren/i.test(before.get(id))) assert.match(text, /Robin/, `${id}: capitals kept`);
  }
  assert.equal((await call('POST', `novels/${SLUG}/find`, { query: 'robin' })).lastReplace.count, r.count, 'the find page offers the undo');
  const u = await call('POST', `novels/${SLUG}/replace/undo`, {});
  assert.equal(u.restored.length, r.chapters);
  assert.deepEqual(u.kept, []);
  assert.deepEqual(store.texts(SLUG), before);
  assert.equal(store.getData(SLUG, 'last-replace'), null, 'undone once only');
  await assert.rejects(handle({ store }, { method: 'POST', parts: ['novels', SLUG, 'replace', 'undo'], body: {}, now: NOW }), /nothing|no “replace all”/i);
});

test('undo never throws away writing done after the replace', async () => {
  const { store, call } = setup();
  const before = store.texts(SLUG);
  const r = await call('POST', `novels/${SLUG}/replace`, { query: 'Wren', replacement: 'Robin', matchCase: true });
  const [edited, ...others] = r.lastReplace.chapters;
  store.saveText(SLUG, edited, store.getText(SLUG, edited) + '\nA new paragraph written later.\n');
  const u = await call('POST', `novels/${SLUG}/replace/undo`, {});
  assert.deepEqual(u.kept, [edited]);
  assert.deepEqual(u.restored, others);
  assert.match(store.getText(SLUG, edited), /A new paragraph written later\.\n$/);
  assert.match(store.getText(SLUG, edited), /Robin/);
  for (const id of others) assert.equal(store.getText(SLUG, id), before.get(id));
});

test('replace in some chapters, or one match where the search found it', async () => {
  const { store, call } = setup();
  const found = await call('POST', `novels/${SLUG}/find`, { query: 'fox' });
  const [first, second] = found.chapters;
  const r = await call('POST', `novels/${SLUG}/replace`, { query: 'fox', replacement: 'hare', ids: [first.id, 'no-such-chapter'] });
  assert.equal(r.count, first.count);
  assert.equal(r.chapters, 1);
  assert.equal(E.findAll(store.getText(SLUG, second.id), 'fox').length, second.count, 'other chapters untouched');

  const m = second.matches[1];
  const text = store.getText(SLUG, second.id);
  const one = await call('POST', `novels/${SLUG}/replace`, { query: 'fox', replacement: 'hare', at: { id: second.id, start: m.start } });
  assert.deepEqual(one, { count: 1, chapters: 1 });
  const now = store.getText(SLUG, second.id);
  assert.equal(now, text.slice(0, m.start) + E.fitCase(m.match, 'hare') + text.slice(m.end));
  assert.equal(store.getData(SLUG, 'last-replace').chapters.length, 1, 'replacing one match keeps the last replace-all undo');
  // the same place again: the text there has changed
  await assert.rejects(call('POST', `novels/${SLUG}/replace`, { query: 'fox', replacement: 'hare', at: { id: second.id, start: m.start } }), (err) => err.status === 409);
  await assert.rejects(call('POST', `novels/${SLUG}/replace`, { query: '', replacement: 'x' }), (err) => err.status === 400);
  await assert.rejects(call('POST', `novels/${SLUG}/replace`, { query: 'fox', at: { id: 'nope', start: 0 } }), (err) => err.status === 404);
});

test('the desk’s own records stay in the workspace and are never published', async () => {
  const { store, root, call } = setup();
  await call('POST', `novels/${SLUG}/replace`, { query: 'Wren', replacement: 'Robin' });
  const file = path.join(root, 'workspace', 'novels', SLUG, 'desk', 'last-replace.json');
  assert.ok(fs.existsSync(file));
  assert.throws(() => store.saveData(SLUG, '../escape', {}), /Bad record name/);
  assert.throws(() => store.saveData(SLUG, 'a/b/c', {}), /Bad record name/);
  store.saveData(null, 'journal', { days: {} });
  assert.ok(fs.existsSync(path.join(root, 'workspace', 'desk', 'journal.json')));
  assert.deepEqual(store.getData(null, 'journal'), { days: {} });
  store.saveData(null, 'journal', null);
  assert.equal(store.getData(null, 'journal'), null);
  const { prepare } = require('../lib/publish');
  const r = await prepare(store, { now: NOW, keysDir: path.join(root, 'keys') });
  for (const [p, bytes] of r.built.files) {
    assert.ok(!p.includes('desk/'), p);
    if (!/\.(zip|torrent|png|jpe?g|webp|gif)$/.test(p)) assert.ok(!bytes.toString('utf8').includes('"replacement"'), `${p} holds no undo record`);
  }
});
