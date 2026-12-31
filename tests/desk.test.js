'use strict';
// The start of the app: the front page, the example shelf, "keep writing", and copies of a whole desk.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { readZip } = require('../lib/zip');
const { pack, restore } = require('../lib/desk-copy');
const History = require('../lib/history');
const { describeExample } = require('../lib/examples');
const { exampleStore } = require('./helpers');

const PUBLIC = path.join(__dirname, '..', 'public');
const LIBRARY = path.join(__dirname, '..', 'examples', 'library');
const emptyStore = () => new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osa-desk-')), 'workspace'));

test('a copy of the desk brings everything back on an empty one', () => {
  const { store } = exampleStore();
  const fresh = emptyStore();
  const { added, kept } = restore(fresh, pack(store));
  assert.deepEqual(added, store.slugs().map((s) => store.getProject(s).novel.title));
  assert.deepEqual(kept, []);
  assert.deepEqual(fresh.getAuthor(), store.getAuthor());
  for (const slug of store.slugs()) {
    assert.deepEqual(fresh.getProject(slug), store.getProject(slug));
    assert.deepEqual([...fresh.texts(slug)], [...store.texts(slug)]);
    assert.deepEqual([...fresh.files(slug)].map(([n, b]) => [n, Buffer.from(b).toString('base64')]), [...store.files(slug)].map(([n, b]) => [n, Buffer.from(b).toString('base64')]));
  }
});

test('bringing a copy back asks before it touches a novel that is already here', () => {
  const { store } = exampleStore();
  const copy = pack(store);
  const [slug] = store.slugs();
  const { entries } = store.getProject(slug);
  store.saveText(slug, entries[0].id, 'Written after the copy was made.');
  const r = restore(store, copy);
  assert.deepEqual([r.added, r.kept, r.replaced], [[], [], []]);
  assert.equal(r.differ.length, 1);
  assert.ok(r.differ[0].copy.words > r.differ[0].here.words);
  assert.equal(store.getText(slug, entries[0].id).trim(), 'Written after the copy was made.');

  // Keeping both: a second novel, with an identity and an address of its own.
  const both = restore(store, copy, { choices: { [slug]: 'both' } });
  assert.equal(both.added.length, 1);
  const second = store.slugs().find((s) => s !== slug);
  assert.notEqual(store.getProject(second).novel.id, store.getProject(slug).novel.id);
  assert.notEqual(store.getProject(second).novel.address, store.getProject(slug).novel.address);

  // Taking the copy: what was here is in the chapter's History.
  restore(store, copy, { choices: { [slug]: 'copy' } });
  assert.notEqual(store.getText(slug, entries[0].id).trim(), 'Written after the copy was made.');
  assert.ok(store.getData(slug, `versions/${entries[0].id}`).versions.some((v) => v.text.trim() === 'Written after the copy was made.'));
  assert.equal(restore(store, copy).kept.length, 1, 'the same copy again: nothing to ask');
});

test('a copy of the desk brings each chapter’s History along', async () => {
  const { store } = exampleStore();
  const [slug] = store.slugs();
  const { id } = store.getProject(slug).entries[0];
  History.keep(store, slug, id, 'An earlier version.', { reason: 'replace', now: '2026-01-01T00:00:00Z' });
  const other = emptyStore();
  restore(other, pack(store));
  assert.ok(other.getData(slug, `versions/${id}`).versions.some((v) => v.text.trim() === 'An earlier version.'));
});

test('the seal and the payment host’s keys are not in the copy, and other files are refused', () => {
  const { store } = exampleStore();
  const names = [...readZip(pack(store))].map(([name]) => name);
  assert.ok(names.every((n) => /^writing-desk\/(profile\.json|journal\.json|profile-files\/|novels\/)/.test(n)), names.join('\n'));
  assert.ok(!names.some((n) => /key|seal|seed|host/i.test(n)));
  assert.throws(() => restore(emptyStore(), Buffer.from('not a zip')), /isn’t a copy/);
});

test('the example shelf is read from the examples themselves', () => {
  for (const name of fs.readdirSync(LIBRARY).filter((d) => fs.statSync(path.join(LIBRARY, d)).isDirectory())) {
    const store = new Store(path.join(LIBRARY, name));
    const projects = store.slugs().map((s) => { const texts = new Map(store.texts(s)); return { project: store.getProject(s), text: (id) => texts.get(id) }; });
    const { stories } = describeExample(name, null, store.getAuthor(), projects);
    assert.ok(stories.length, name);
    for (const s of stories) {
      assert.ok(s.cover, `${s.title} has a cover`);
      assert.ok(s.opening && s.opening.text.length > 100, `${s.title} has an opening`);
    }
  }
});

test('the front page has no story, picture or list placed by hand', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<img(?![^>]*icon\.svg)/, 'pictures come from the app');
  for (const part of ['covers', 'words', 'page', 'examples']) assert.match(html, new RegExp(`data-part="${part}"[^>]*></`), `${part} is empty until the app fills it`);
  const js = fs.readFileSync(path.join(PUBLIC, 'welcome.js'), 'utf8') + fs.readFileSync(path.join(PUBLIC, 'home.js'), 'utf8');
  const store = exampleStore().store;
  for (const slug of store.slugs()) assert.ok(!js.includes(store.getProject(slug).novel.title), 'no example named in the code');
});

test('every icon the screens ask for exists', () => {
  const src = fs.readFileSync(path.join(PUBLIC, 'icons.js'), 'utf8');
  const { icon } = new Function('document', `${src}; return { icon };`)({ createElementNS: () => ({ setAttribute() {}, append() {}, set innerHTML(v) { this.inner = v; }, get innerHTML() { return this.inner; } }) });
  const missing = [];
  for (const f of fs.readdirSync(PUBLIC).filter((x) => x.endsWith('.js') && x !== 'icons.js')) {
    for (const [, name] of fs.readFileSync(path.join(PUBLIC, f), 'utf8').matchAll(/\bicon\('([a-z]+)'/g)) {
      if (!new RegExp(`\\b${name}\\b['"]?:`).test(src)) missing.push(`${f}: ${name}`);
    }
  }
  assert.ok(icon);
  assert.deepEqual(missing, []);
});

test('a desk with a comic goes out and comes back through the desk on the computer, far above 30 MB', { timeout: 60000 }, async () => {
  const from = exampleStore();
  const [slug] = from.store.slugs();
  for (let i = 1; i <= 3; i++) from.store.saveFile(slug, `page-${i}.png`, require('node:crypto').randomBytes(15e6));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-copy-'));
  Object.assign(process.env, { AUTHOR_WORKSPACE: path.join(root, 'workspace') });
  const { server, env } = require('../server');
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${server.address().port}/api/desk-copy`;
  const zip = pack(from.store);
  assert.ok(zip.length > 45e6);
  const send = (body, { type = 'application/zip', choices, origin } = {}) => fetch(at + (choices ? `?choices=${encodeURIComponent(JSON.stringify(choices))}` : ''), { method: 'POST', headers: { 'Content-Type': type, ...(origin ? { Origin: origin } : {}) }, body });
  try {
    const r = await send(zip);
    assert.deepEqual([r.status, (await r.json()).added.length], [200, from.store.slugs().length]);
    const back = Buffer.from(await (await fetch(at)).arrayBuffer());
    assert.deepEqual([...readZip(back)].filter(([n]) => /page-/.test(n)).map(([n, b]) => [n, b.length]), [1, 2, 3].map((i) => [`writing-desk/novels/${slug}/files/page-${i}.png`, 15e6]));

    // The author's answer about a novel that is on both sides goes along in the address.
    const { entries } = env.store.getProject(slug);
    env.store.saveText(slug, entries[0].id, 'Written since.');
    assert.equal((await (await send(zip)).json()).differ.length, 1);
    assert.equal((await (await send(zip, { choices: { [slug]: 'copy' } })).json()).replaced.length, 1);
    assert.notEqual(env.store.getText(slug, entries[0].id).trim(), 'Written since.');

    for (const [o, status] of [[{ type: 'text/plain' }, 415], [{ type: 'application/json' }, 415], [{ origin: 'https://elsewhere.example' }, 403]]) assert.equal((await send('x', o)).status, status, 'another website can’t');
    assert.match((await (await send('not a zip')).json()).error, /isn’t a copy/);
  } finally { server.closeAllConnections(); server.close(); }
});

test('a desk too big for one file says so while saving, not when it’s needed', () => {
  const { store } = exampleStore();
  assert.throws(() => pack(store, { max: 1000 }), (e) => e.status === 413 && /too big/.test(e.message));
});
