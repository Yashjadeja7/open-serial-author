'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../lib/store');

const EXAMPLE = path.join(__dirname, '..', 'examples', 'workspace');

// A fresh copy of the worked example in a temp folder, plus a temp keys folder.
function exampleStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-test-'));
  const ws = path.join(root, 'workspace');
  fs.cpSync(EXAMPLE, ws, { recursive: true });
  return { store: new Store(ws), root, keysDir: path.join(root, 'keys') };
}

const readJson = (files, p) => JSON.parse(files.get(p).toString('utf8'));

// A novel with n plain chapters, for archive tests.
function bigStore(n) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-big-'));
  const store = new Store(path.join(root, 'workspace'));
  store.saveAuthor({ name: 'Test Author', address: 'https://author.example/author.json', keys: [] });
  const p = store.createProject({ title: 'Long Story', address: 'https://long.example/' });
  p.novel.rating = 'all';
  p.novel.rights = 'All rights reserved.';
  p.copies.allowed = false;
  addChapters(store, p, 1, n);
  return { store, root, project: p };
}

function addChapters(store, p, from, to) {
  for (let i = from; i <= to; i++) {
    const id = `ch-${i}`;
    p.entries.push({ id, type: 'chapter', number: i, title: `Chapter ${i}`, published: new Date(Date.UTC(2020, 0, 1) + i * 3600e3).toISOString(), access: 'free' });
    store.saveText(p.slug, id, `Text of chapter ${i}.\n`);
  }
  store.saveProject(p);
}

module.exports = { exampleStore, bigStore, addChapters, readJson, EXAMPLE };
