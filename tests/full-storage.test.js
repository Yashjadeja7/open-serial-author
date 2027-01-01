'use strict';
// The web version when the browser's room runs out (lib/browser/env.js, flush). A full storage sends only "abort", never "error".
const test = require('node:test');
const assert = require('node:assert/strict');

// A stand-in for the browser's database with `room` bytes: a change that doesn't fit is taken back whole.
function fakeDatabase(room) {
  let kv = new Map();
  const size = (m) => [...m.values()].reduce((n, v) => n + (v instanceof Uint8Array ? v.length : JSON.stringify(v).length), 0);
  const within = (r) => (k) => !r || ((r.lower === undefined || k > r.lower || (k === r.lower && !r.lowerOpen)) && (r.upper === undefined || k < r.upper || (k === r.upper && !r.upperOpen)));
  const db = {
    get room() { return room; }, set room(n) { room = n; },
    saved: (k) => kv.get(k),
    transaction() {
      const mine = new Map(kv);
      const t = {};
      let open = 0;
      let wrote = false;
      const ask = (result) => { const r = { result }; open++; queueMicrotask(() => { if (r.onsuccess) r.onsuccess(); if (!--open) setImmediate(end); }); return r; };
      const end = () => {
        if (open) return;
        if (wrote && size(mine) > room) { // as Chromium does it: only taking out is always allowed
          t.error = Object.assign(new Error('full'), { name: 'QuotaExceededError' }); return t.onabort && t.onabort(); }
        kv = mine;
        t.oncomplete();
      };
      const sorted = (r) => [...mine.keys()].filter(within(r)).sort();
      t.objectStore = () => ({
        get: (k) => ask(structuredClone(mine.get(k))), getAllKeys: (r) => ask(sorted(r)), getAll: (r) => ask(sorted(r).map((k) => structuredClone(mine.get(k)))),
        put: (v, k) => { wrote = true; mine.set(k, structuredClone(v)); return ask(k); }, delete: (k) => { mine.delete(k); return ask(); },
      });
      return t;
    },
  };
  globalThis.indexedDB = { open: () => { const r = { result: db }; queueMicrotask(() => r.onsuccess()); return r; } };
  globalThis.IDBKeyRange = { upperBound: (upper, upperOpen) => ({ upper, upperOpen }), lowerBound: (lower, lowerOpen) => ({ lower, lowerOpen }), bound: (lower, upper, lowerOpen, upperOpen) => ({ lower, upper, lowerOpen, upperOpen }) };
  return db;
}
globalThis.BroadcastChannel = undefined; // no other tabs here

const { createEnv } = require('../lib/browser/env');
const { handle } = require('../lib/api');

async function desk(room) {
  const db = fakeDatabase(room);
  const env = await createEnv();
  const call = async (method, path, body) => { const r = await handle(env, { method, parts: path.split('/'), body }); const saving = env.flush(); await (method === 'GET' ? saving.catch(() => {}) : saving); /* as boot.js does */ return r.json || r.file; };
  const { slug } = await call('POST', 'novels', { title: 'Many Pictures' });
  const { id } = await call('POST', `novels/${slug}/entries`, { type: 'chapter' });
  const write = (text) => call('PUT', `novels/${slug}/texts/${id}`, { text });
  const add = (name, bytes) => call('POST', `novels/${slug}/files`, { kind: 'image', name, data: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(bytes, 7)]).toString('base64') });
  const saved = () => Object.keys(db.saved(`text/${slug}/${id}`) || {}).length && JSON.stringify(db.saved(`text/${slug}/${id}`));
  return { db, env, call, slug, id, write, add, saved };
}
const full = (words) => (e) => e.status === 507 && words.test(e.message);

test('a picture that doesn’t fit is refused in plain words, and writing goes on', { timeout: 10000 }, async () => {
  const d = await desk(60000);
  const { name } = await d.add('one.png', 20000);
  await assert.rejects(d.add('two.png', 50000), full(/no more room.*wasn’t saved/));
  assert.deepEqual((await d.call('GET', `novels/${d.slug}`)).images, [name], 'it isn’t in the desk either');
  await d.write('Still writing.');
  assert.match(d.saved(), /Still writing/);
  assert.equal((await d.call('GET', `novels/${d.slug}/files/${name}`)).bytes.length, 20008);
});

test('words that don’t fit stay in the desk, and are saved as soon as there is room', { timeout: 10000 }, async () => {
  const d = await desk(60000);
  const { name } = await d.add('one.png', 30000);
  d.db.room = 0;
  await assert.rejects(d.write('The night I nearly lost.'), full(/aren’t saved yet/));
  assert.doesNotMatch(String(d.saved()), /nearly lost/);
  await assert.rejects(d.add('two.png', 30000), full(/wasn’t saved/));
  assert.match((await d.call('GET', `novels/${d.slug}/texts/${d.id}`)).text, /nearly lost/, 'a picture that doesn’t fit doesn’t take them along');
  // The author takes a picture out: that makes the room.
  d.db.room = 30000;
  assert.equal((await d.call('DELETE', `novels/${d.slug}/unused-pictures`)).count, 1);
  assert.equal(d.db.saved(`file/${d.slug}/${name}`), undefined);
  assert.match(d.saved(), /nearly lost/);
  assert.equal(d.env.store.changed.size, 0);
});

test('a new picture in place of an old one: the old one stays until the new one is in', { timeout: 10000 }, async () => {
  const d = await desk(60000);
  const { name } = await d.add('one.png', 20000);
  d.env.store.del(`file/${d.slug}/${name}`);
  await assert.rejects(d.add('two.png', 70000), full(/wasn’t saved/));
  assert.deepEqual((await d.call('GET', `novels/${d.slug}`)).images, [name]);
  assert.equal((await d.call('GET', `novels/${d.slug}/files/${name}`)).bytes.length, 20008);
});
