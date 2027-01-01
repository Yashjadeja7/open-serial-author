'use strict';
// The author's workspace on disk. Everything is plain files, so it's easy to back up or put in git.
//
//   workspace/
//     profile.json              the author profile (source for author.json)
//     profile-files/            avatar picture
//     novels/<slug>/project.json   one novel: details, chapters list, offers, publishing memory
//     novels/<slug>/texts/<id>.md  chapter text (Serial Markdown)
//     novels/<slug>/files/         cover and pictures (pictures in files/images/)
//     novels/<slug>/desk/          the desk's own records, never published: earlier versions of each
//                                  chapter, undo for the last "replace all"
//     desk/                     records for the whole workspace (the writing journal)
//     export/                   the public files, made by Export (safe to delete; made again each time)
const fs = require('fs');
const path = require('path');
const { newProject, safeName } = require('./ids');
const { normalizeText } = require('./build');

const MARKER = '.open-serial-author-export';
const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
const writeJson = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n'); };

function readFilesDir(dir, prefix = '', out = new Map()) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) readFilesDir(p, prefix + name + '/', out);
    else out.set(prefix + name, fs.readFileSync(p));
  }
  return out;
}

class Store {
  constructor(dir) {
    this.dir = path.resolve(dir);
  }

  novelDir(slug) {
    if (!safeName(slug)) throw new Error(`Bad novel name: ${slug}`);
    return path.join(this.dir, 'novels', slug);
  }

  exists() { return fs.existsSync(path.join(this.dir, 'profile.json')) || fs.existsSync(path.join(this.dir, 'novels')); }

  getAuthor() { return readJson(path.join(this.dir, 'profile.json'), null); }
  saveAuthor(author) { writeJson(path.join(this.dir, 'profile.json'), author); }
  authorFiles() { return readFilesDir(path.join(this.dir, 'profile-files')); }
  saveAuthorFile(name, bytes) {
    if (!safeName(name)) throw new Error('Bad file name');
    const p = path.join(this.dir, 'profile-files', name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
  }

  allSlugs() {
    const d = path.join(this.dir, 'novels');
    return fs.existsSync(d) ? fs.readdirSync(d).filter((s) => safeName(s) && fs.existsSync(path.join(d, s, 'project.json'))) : [];
  }
  // Novels in the bin (project.deleted) are left out everywhere: on the shelf, in previews, when publishing.
  slugs() { return this.allSlugs().filter((s) => !(this.getProject(s) || {}).deleted); }
  removeProject(slug) { fs.rmSync(this.novelDir(slug), { recursive: true, force: true }); }
  removeText(slug, id) {
    if (!safeName(id)) throw new Error('Bad chapter id');
    fs.rmSync(path.join(this.novelDir(slug), 'texts', `${id}.md`), { force: true });
    this.saveData(slug, `versions/${id}`, null);
  }

  getProject(slug) { return readJson(path.join(this.novelDir(slug), 'project.json'), null); }
  saveProject(project) { writeJson(path.join(this.novelDir(project.slug), 'project.json'), project); }

  createProject(fields = {}) {
    const project = newProject(fields, this.allSlugs());
    this.saveProject(project);
    return project;
  }

  getText(slug, id) {
    if (!safeName(id)) throw new Error('Bad chapter id');
    try { return fs.readFileSync(path.join(this.novelDir(slug), 'texts', `${id}.md`), 'utf8'); } catch { return ''; }
  }
  saveText(slug, id, text) {
    if (!safeName(id)) throw new Error('Bad chapter id');
    const p = path.join(this.novelDir(slug), 'texts', `${id}.md`);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, normalizeText(text));
  }
  texts(slug) {
    const out = new Map();
    const d = path.join(this.novelDir(slug), 'texts');
    if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (f.endsWith('.md')) out.set(f.slice(0, -3), fs.readFileSync(path.join(d, f), 'utf8'));
    return out;
  }

  files(slug) { return readFilesDir(path.join(this.novelDir(slug), 'files')); }
  saveFile(slug, name, bytes) {
    // name is "cover.png" or "images/map.png"
    const parts = name.split('/');
    if (!(parts.length === 1 || (parts.length === 2 && parts[0] === 'images')) || !parts.every(safeName)) throw new Error('Bad file name');
    const p = path.join(this.novelDir(slug), 'files', ...parts);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
  }
  // Only the names: a comic has hundreds of pictures, and most questions are only about which there are.
  fileNames(slug) {
    const dir = path.join(this.novelDir(slug), 'files');
    const list = (d, pre) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((f) => !f.name.startsWith('.')).flatMap((f) => (f.isDirectory() ? list(path.join(d, f.name), `${pre}${f.name}/`) : [pre + f.name])) : []);
    return list(dir, '');
  }
  // Every store has open(): the one in the browser keeps its pictures in the database until they're needed.
  async open() {}
  fileSizes(slug) { return this.fileNames(slug).map((name) => ({ name, size: fs.statSync(this.filePath(slug, name)).size })); }
  removeFile(slug, name) { const p = this.filePath(slug, name); if (p) fs.rmSync(p, { force: true }); }
  readFile(slug, name) {
    const p = name && this.filePath(slug, name);
    return p ? fs.readFileSync(p) : null;
  }
  readAuthorFile(name) {
    if (!safeName(name)) return null;
    const p = path.join(this.dir, 'profile-files', name);
    return fs.existsSync(p) ? fs.readFileSync(p) : null;
  }
  filePath(slug, name) {
    const parts = name.split('/');
    if (!parts.every(safeName)) return null;
    const p = path.join(this.novelDir(slug), 'files', ...parts);
    return fs.existsSync(p) ? p : null;
  }

  // The desk's own records (JSON), never published. slug: a novel, or null for the whole workspace.
  // name: "last-replace" or "versions/<chapter id>".
  dataPath(slug, name) {
    const parts = String(name).split('/');
    if (parts.length > 2 || !parts.every(safeName)) throw new Error(`Bad record name: ${name}`);
    return path.join(slug === null ? this.dir : this.novelDir(slug), 'desk', ...parts) + '.json';
  }
  getData(slug, name) { return readJson(this.dataPath(slug, name), null); }
  saveData(slug, name, value) {
    const p = this.dataPath(slug, name);
    if (value === null || value === undefined) fs.rmSync(p, { force: true }); else writeJson(p, value);
  }

  // Everything build() needs.
  load() {
    return {
      author: this.getAuthor(),
      authorFiles: this.authorFiles(),
      projects: this.slugs().map((slug) => ({ project: this.getProject(slug), texts: this.texts(slug), files: this.files(slug) })),
    };
  }
}

// Write the public files. The export folder belongs to this app: it is emptied and rewritten each
// time, so a deleted chapter never lingers. It refuses to empty a folder it didn't make.
function writeExport(outDir, files) {
  outDir = path.resolve(outDir);
  if (fs.existsSync(outDir)) {
    const names = fs.readdirSync(outDir);
    if (names.length && !names.includes(MARKER)) throw new Error(`${outDir} already has other files in it. Choose an empty folder.`);
    for (const n of names) if (n !== MARKER) fs.rmSync(path.join(outDir, n), { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, MARKER), 'Made by the Open Serial author app. Everything here is replaced on each export.\n');
  for (const [rel, bytes] of files) {
    const p = path.join(outDir, ...rel.split('/'));
    if (!p.startsWith(outDir + path.sep)) throw new Error(`Bad export path ${rel}`);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
  }
  return outDir;
}

module.exports = { Store, writeExport, MARKER, safeName };
