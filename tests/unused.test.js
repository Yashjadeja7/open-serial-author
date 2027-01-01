'use strict';
// Pictures nothing uses any more, on the computer and in the browser version.
const test = require('node:test');
const assert = require('node:assert/strict');
const { BrowserStore } = require('../lib/browser/env');
const { handle } = require('../lib/api');
const { bigStore } = require('./helpers');

for (const [where, make] of [['on a computer', () => bigStore(0).store], ['in the browser', () => new BrowserStore(new Map())]]) {
  test(`unused pictures ${where}: found, told, and taken out; everything in use stays`, async () => {
    const store = make();
    const env = { store };
    const call = async (method, ...parts) => (await handle(env, { method, parts: ['novels', slug, ...parts], now: '2026-12-01T10:00:00Z' })).json;
    const p = store.createProject({ title: 'Soot', layout: 'pages' });
    const { slug } = p;
    p.entries.push({ id: 'one', type: 'chapter', number: 1, title: 'One' });
    p.bin = [{ id: 'two', index: 1, entry: { id: 'two', type: 'chapter', number: 2, title: 'Two' }, deleted: '2026-11-30T10:00:00Z' }];
    p.glossary = [{ id: 'soot', term: 'Soot', image: 'images/glossary.png' }];
    p.novel.cover = 'cover.png';
    store.saveProject(p);
    for (const n of ['images/used.png', 'images/binned.png', 'images/glossary.png', 'images/old.png', 'images/never.png', 'cover.png', 'drawn-cover.jpg']) store.saveFile(slug, n, Buffer.from(`${n}!`));
    store.saveText(slug, 'one', '![Used](images/used.png)');
    store.saveText(slug, 'two', '![Binned](images/binned.png)');
    store.saveData(slug, 'versions/one', { next: 2, versions: [{ id: 1, at: '2026-11-01T10:00:00Z', reason: 'auto', words: 0, text: '![Old](images/old.png)' }] });

    const size = Buffer.byteLength('images/old.png!images/never.png!');
    assert.deepEqual(await call('GET', 'unused-pictures'), { count: 2, bytes: size, inHistory: 1 });
    assert.equal(store.fileNames(slug).length, 7, 'asking takes nothing');
    assert.equal((await call('DELETE', 'unused-pictures')).count, 2);
    assert.deepEqual(store.fileNames(slug).sort(), ['cover.png', 'drawn-cover.jpg', 'images/binned.png', 'images/glossary.png', 'images/used.png']);
    assert.deepEqual(await call('GET', 'unused-pictures'), { count: 0, bytes: 0, inHistory: 0 });
  });
}
