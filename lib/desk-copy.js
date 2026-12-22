'use strict';
// "Download a copy of my desk": everything the author made, in one ZIP laid out like the workspace
// folder, and bringing such a copy back (on a new computer, or another browser). The seal is never
// inside: it has its own backup (keys). Works on both stores (lib/store.js, lib/browser/env.js).
const { writeZip, readZip } = require('./zip');
const { safeName } = require('./ids');

const json = (v) => Buffer.from(JSON.stringify(v, null, 2));

function pack(store) {
  const files = [];
  const add = (name, data) => files.push([`writing-desk/${name}`, Buffer.from(data)]);
  const author = store.getAuthor();
  if (author) add('profile.json', json(author));
  for (const [name, bytes] of store.authorFiles()) add(`profile-files/${name}`, bytes);
  const journal = store.getData(null, 'journal');
  if (journal) add('journal.json', json(journal));
  for (const slug of store.slugs()) {
    add(`novels/${slug}/project.json`, json(store.getProject(slug)));
    for (const [id, text] of store.texts(slug)) add(`novels/${slug}/texts/${id}.md`, text);
    for (const [name, bytes] of store.files(slug)) add(`novels/${slug}/files/${name}`, bytes);
  }
  return writeZip(files);
}

// Adds what the copy has and this desk doesn't. A novel that is already here is left exactly as it is.
function restore(store, bytes) {
  const wrong = () => Object.assign(new Error('That file isn’t a copy of a writing desk.'), { status: 400 });
  let files;
  try { files = new Map([...readZip(bytes)].map(([name, data]) => [name.replace(/^writing-desk\//, ''), data])); } catch { throw wrong(); }
  const read = (name) => { try { return JSON.parse(files.get(name).toString('utf8')); } catch { return null; } };
  const slugs = [...files.keys()].map((n) => /^novels\/([^/]+)\/project\.json$/.exec(n)).filter(Boolean).map((m) => m[1]).filter(safeName);
  if (!slugs.length && !files.has('profile.json')) throw wrong();
  const here = new Set(store.slugs());
  const added = [];
  const kept = [];
  for (const slug of slugs) {
    const project = read(`novels/${slug}/project.json`);
    if (!project || !project.novel || !Array.isArray(project.entries)) continue;
    if (here.has(slug)) { kept.push(project.novel.title); continue; }
    store.saveProject({ ...project, slug });
    for (const [name, data] of files) {
      const text = new RegExp(`^novels/${slug}/texts/([^/]+)\\.md$`).exec(name);
      const file = name.startsWith(`novels/${slug}/files/`) && name.slice(`novels/${slug}/files/`.length);
      if (text && safeName(text[1])) store.saveText(slug, text[1], data.toString('utf8'));
      else if (file && file.split('/').every(safeName)) store.saveFile(slug, file, data);
    }
    added.push(project.novel.title);
  }
  const author = read('profile.json');
  if (author && !(store.getAuthor() || {}).name) {
    store.saveAuthor(author);
    for (const [name, data] of files) if (name.startsWith('profile-files/') && safeName(name.slice(14))) store.saveAuthorFile(name.slice(14), data);
  }
  const journal = read('journal.json');
  if (journal && !store.getData(null, 'journal')) store.saveData(null, 'journal', journal);
  return { added, kept };
}
module.exports = { pack, restore };
