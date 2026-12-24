'use strict';
// Nobody's words get lost, and nothing goes out under the wrong name: two tabs, the bin, example desks.
const test = require('node:test');
const assert = require('node:assert');
const { handle } = require('../lib/api');
const { BrowserStore } = require('../lib/browser/env');
const Import = require('../lib/import');

function desk() {
  const store = new BrowserStore(new Map());
  const env = {
    mode: 'browser', store, exportDir: 'x', exported: () => false,
    keys: { status: async (a) => { const k = a && (a.keys || []).find((x) => x.id === a.signingKey); return { has: Boolean(k), example: Boolean(k && k.example) }; } },
    examples: async () => [{ name: 'austen', title: 'Austen', novels: [] }],
    loadExample: async () => {
      store.saveAuthor({ name: 'Jane Austen', keys: [{ id: 'main', public_key: 'x', example: true }], signingKey: 'main' });
      const p = store.createProject({ title: 'Pride and Prejudice' });
      p.entries.push({ id: 'one', type: 'chapter', title: 'Chapter 1', number: 1, published: '2026-01-01T00:00:00Z' });
      store.saveProject(p);
    },
    reset: async () => store.clearWorkspace(),
  };
  const call = async (method, url, body, now) => (await handle(env, { method, parts: url.split('/'), body: body ? structuredClone(body) : null, ...(now ? { now } : {}) })).json;
  return { store, env, call };
}
async function novel(call, title = 'The Salt Road') {
  const p = await call('POST', 'novels', { title });
  const e = await call('POST', `novels/${p.slug}/entries`, { type: 'chapter' });
  return { slug: p.slug, id: e.id };
}

test('two tabs: words written in one survive a save in the other', async () => {
  const { store, call } = desk();
  const { slug, id } = await novel(call);
  const start = 'First.\n\nSecond.\n\nThird.\n';
  await call('PUT', `novels/${slug}/texts/${id}`, { text: start, base: '' });
  // Both tabs opened `start`. Tab A changes the first paragraph, tab B the last.
  await call('PUT', `novels/${slug}/texts/${id}`, { text: 'First, changed in A.\n\nSecond.\n\nThird.\n', base: start });
  const r = await call('PUT', `novels/${slug}/texts/${id}`, { text: 'First.\n\nSecond.\n\nThird, changed in B.\n', base: start });
  assert.equal(r.text, 'First, changed in A.\n\nSecond.\n\nThird, changed in B.\n');
  assert.equal(store.getText(slug, id), r.text);

  // The same paragraph in both: the one saved last stays, the other goes to History.
  await call('PUT', `novels/${slug}/texts/${id}`, { text: 'Only B.\n', base: r.text });
  await call('PUT', `novels/${slug}/texts/${id}`, { text: 'Only A.\n', base: r.text });
  assert.equal(store.getText(slug, id), 'Only A.\n');
  assert.ok(store.getData(slug, `versions/${id}`).versions.some((v) => v.reason === 'device' && v.text === 'Only B.\n'));
  // A tab that didn't change anything never undoes the other.
  assert.equal((await call('PUT', `novels/${slug}/texts/${id}`, { text: r.text, base: r.text })).text, 'Only A.\n');
});

test('two tabs: a chapter added in one survives a save of the novel in the other', async () => {
  const { store, call } = desk();
  const { slug } = await novel(call);
  const seen = (await call('GET', `novels/${slug}`)).project; // tab B opens the novel
  const added = await call('POST', `novels/${slug}/entries`, { type: 'chapter' }); // tab A adds a chapter
  await call('PUT', `novels/${slug}`, { ...seen, novel: { ...seen.novel, title: 'A better title' }, base: seen });
  const p = store.getProject(slug);
  assert.equal(p.novel.title, 'A better title');
  assert.ok(p.entries.some((e) => e.id === added.id));
  assert.equal(p.base, undefined);
});

test('a deleted chapter can be put back, words and all; after 30 days it is gone', async () => {
  const { store, call } = desk();
  const { slug, id } = await novel(call);
  await call('PUT', `novels/${slug}/texts/${id}`, { text: 'Keep me.' });
  const { project } = await call('GET', `novels/${slug}`);
  await call('PUT', `novels/${slug}`, { ...project, entries: [] });
  assert.equal(store.getProject(slug).entries.length, 0);
  await call('POST', `novels/${slug}/entries/${id}/restore`);
  assert.equal(store.getProject(slug).entries[0].id, id);
  assert.equal(store.getText(slug, id), 'Keep me.\n');

  await call('PUT', `novels/${slug}`, { ...project, entries: [] }, '2026-01-01T00:00:00Z');
  await call('GET', 'workspace', null, '2026-01-20T00:00:00Z');
  assert.equal(store.getProject(slug).bin.length, 1);
  await call('GET', 'workspace', null, '2026-02-20T00:00:00Z');
  assert.equal(store.getProject(slug).bin.length, 0);
  assert.equal(store.getText(slug, id), '');
});

test('a deleted novel leaves the desk, can come back, and its name isn’t used again meanwhile', async () => {
  const { store, call } = desk();
  const { slug } = await novel(call, 'asdf');
  await call('DELETE', `novels/${slug}`);
  const ws = await call('GET', 'workspace');
  assert.deepEqual(ws.novels, []);
  assert.equal(ws.bin[0].title, 'asdf');
  assert.equal(store.load().projects.length, 0, 'nothing of it is built or published');
  assert.notEqual((await call('POST', 'novels', { title: 'asdf' })).slug, slug);
  await call('POST', `novels/${slug}/restore`);
  assert.equal((await call('GET', 'workspace')).novels.length, 2);
});

test('starting a novel on an example desk puts the example away: it isn’t by Jane Austen', async () => {
  const { store, call } = desk();
  await call('POST', 'example', { name: 'austen' });
  assert.equal((await call('GET', 'workspace')).author.name, 'Jane Austen');
  await call('POST', 'novels', { title: 'The Salt Road' });
  assert.deepEqual(store.slugs(), ['the-salt-road']);
  assert.notEqual((store.getAuthor() || {}).name, 'Jane Austen');
});

test('clearing an example keeps a novel of one’s own that was started there', async () => {
  const { store, call } = desk();
  await call('POST', 'example', { name: 'austen' });
  store.createProject({ title: 'Mine' }); // as older versions of the desk allowed
  await call('POST', 'reset', { example: true });
  assert.deepEqual(store.slugs(), ['mine']);
});

test('released, but not published yet, is called ready, not out', async () => {
  const { store, call } = desk();
  const { slug, id } = await novel(call);
  const p = store.getProject(slug);
  p.entries.find((e) => e.id === id).published = '2026-01-01T00:00:00Z';
  store.saveProject(p);
  const counts = () => call('GET', 'workspace').then((ws) => ws.novels[0].counts);
  assert.deepEqual(await counts(), { released: 0, scheduled: 0, draft: 0, ready: 1 });
  const q = store.getProject(slug);
  q.entries[0].released = { hash: 'x' };
  store.saveProject(q);
  assert.equal((await counts()).released, 1);
});

test('a short text file with one Enter between paragraphs keeps its paragraphs', () => {
  const read = (t) => Import.readManuscript('story.txt', Buffer.from(t)).blocks;
  assert.deepEqual(read('The road was white.\n"Stop," he said.\nShe did not.\n'), ['The road was white.', '"Stop," he said.', 'She did not.']);
  assert.equal(read('One.\n\nTwo.\n\nThree.\n').length, 3);
  // Lines cut at a fixed width belong together.
  const cut = 'It was the best of times, it was the worst of times, it was the age\nof wisdom, it was the age of foolishness, it was the epoch of belief,\nit was the epoch of incredulity, it was the season of Light, it was the\nseason of Darkness, it was the spring of hope, it was the winter.\n';
  assert.equal(read(cut).length, 1);
});
