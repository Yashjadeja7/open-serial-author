'use strict';
// "Download a copy of my desk": everything the author made, in one ZIP laid out like the workspace
// folder, and bringing such a copy back (on a new computer, or another browser). The seal is never
// inside: it has its own backup (keys). Works on both stores (lib/store.js, lib/browser/env.js).
const { writeZip, readZip } = require('./zip');
const { safeName, newNovelId } = require('./ids');
const { mergeVersions } = require('./desk-sync');
const History = require('./history');
const md = require('./vendor/serial-markdown');

const MAX_BYTES = 2 * 1024 ** 3; // comics are big, but the whole file has to fit in memory

const json = (v) => Buffer.from(JSON.stringify(v, null, 2));

function pack(store, { max = MAX_BYTES } = {}) {
  const files = [];
  const add = (name, data) => files.push([`writing-desk/${name}`, Buffer.from(data)]);
  const author = store.getAuthor();
  if (author) add('profile.json', json(author));
  for (const [name, bytes] of store.authorFiles()) add(`profile-files/${name}`, bytes);
  const journal = store.getData(null, 'journal');
  if (journal) add('journal.json', json(journal));
  for (const slug of store.slugs()) {
    const project = store.getProject(slug);
    add(`novels/${slug}/project.json`, json(project));
    for (const [id, text] of store.texts(slug)) add(`novels/${slug}/texts/${id}.md`, text);
    for (const [name, bytes] of store.files(slug)) add(`novels/${slug}/files/${name}`, bytes);
    for (const e of project.entries) { const v = store.getData(slug, `versions/${e.id}`); if (v) add(`novels/${slug}/desk/versions/${e.id}.json`, json(v)); }
  }
  if (files.reduce((n, [, bytes]) => n + bytes.length, 0) > max) throw Object.assign(new Error('Your desk is bigger than 2 GB, too big for one file that can be brought back. On your computer, copy its folder instead.'), { status: 413 });
  return writeZip(files);
}

const sizeOf = (project, textOf) => ({ chapters: project.entries.length, words: project.entries.reduce((n, e) => n + md.stats(textOf(e.id)).words, 0) });

// Adds what the copy has and this desk doesn't. A novel that is on both, and differs, is left as it is and
// told apart in `differ`, until the author says what to do with it: choices[slug] is 'copy' (take the one from
// the file; what is here goes to each chapter's History) or 'both' (the one from the file becomes a second novel).
function restore(store, bytes, { choices = {}, now = new Date().toISOString() } = {}) {
  const wrong = () => Object.assign(new Error('That file isn’t a copy of a writing desk.'), { status: 400 });
  let files;
  try { files = new Map([...readZip(bytes)].map(([name, data]) => [name.replace(/^writing-desk\//, ''), data])); } catch { throw wrong(); }
  const read = (name) => { try { return JSON.parse(files.get(name).toString('utf8')); } catch { return null; } };
  const slugs = [...files.keys()].map((n) => /^novels\/([^/]+)\/project\.json$/.exec(n)).filter(Boolean).map((m) => m[1]).filter(safeName);
  if (!slugs.length && !files.has('profile.json')) throw wrong();
  const here = new Set(store.allSlugs());
  const out = { added: [], kept: [], replaced: [], differ: [] };
  for (const from of slugs) {
    const project = read(`novels/${from}/project.json`);
    if (!project || !project.novel || !Array.isArray(project.entries)) continue;
    const title = project.novel.title;
    const textIn = (id) => { const f = files.get(`novels/${from}/texts/${id}.md`); return f ? f.toString('utf8') : ''; };
    let slug = from;
    if (here.has(from)) {
      const mine = store.getProject(from);
      const same = !mine.deleted && project.entries.length === mine.entries.length && project.entries.every((e) => textIn(e.id) === store.getText(from, e.id)) && JSON.stringify(project.novel) === JSON.stringify(mine.novel);
      if (same) { out.kept.push(title); continue; }
      const choice = choices[from] || (mine.deleted ? 'copy' : null);
      if (!choice) { out.differ.push({ slug: from, title, here: sizeOf(mine, (id) => store.getText(from, id)), copy: sizeOf(project, textIn) }); continue; }
      if (choice === 'both') {
        for (let i = 2; here.has(slug); i++) slug = `${from}-${i}`;
        here.add(slug);
        project.novel.id = newNovelId();
        project.novel.title = `${title} (copy)`;
        delete project.publishing;
        project.novel.address = `https://${slug}.example/`;
        for (const e of project.entries) delete e.released;
      } else {
        for (const e of mine.entries) History.keep(store, from, e.id, store.getText(from, e.id), { reason: 'restore', now });
      }
    }
    delete project.deleted;
    store.saveProject({ ...project, slug });
    for (const [name, data] of files) {
      const text = new RegExp(`^novels/${from}/texts/([^/]+)\\.md$`).exec(name);
      const version = new RegExp(`^novels/${from}/desk/versions/([^/]+)\\.json$`).exec(name);
      const file = name.startsWith(`novels/${from}/files/`) && name.slice(`novels/${from}/files/`.length);
      if (text && safeName(text[1])) store.saveText(slug, text[1], data.toString('utf8'));
      else if (version && safeName(version[1])) {
        const theirs = read(name);
        if (!theirs || !Array.isArray(theirs.versions)) continue;
        const mine = store.getData(slug, `versions/${version[1]}`);
        store.saveData(slug, `versions/${version[1]}`, mine ? mergeVersions(mine, theirs) : theirs);
      } else if (file && file.split('/').every(safeName)) store.saveFile(slug, file, data);
    }
    (slug === from && here.has(from) ? out.replaced : out.added).push(title);
  }
  const author = read('profile.json');
  if (author && !(store.getAuthor() || {}).name) {
    store.saveAuthor(author);
    for (const [name, data] of files) if (name.startsWith('profile-files/') && safeName(name.slice(14))) store.saveAuthorFile(name.slice(14), data);
  }
  const journal = read('journal.json');
  if (journal && !store.getData(null, 'journal')) store.saveData(null, 'journal', journal);
  return out;
}
module.exports = { pack, restore, MAX_BYTES };
