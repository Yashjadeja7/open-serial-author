'use strict';
// The author's workspace on disk. Everything is plain files, so it's easy to back up or put in git.
//
//   workspace/
//     profile.json              the author profile (source for author.json)
//     profile-files/            avatar picture
//     novels/<slug>/project.json   one novel: details, chapters list, offers, publishing memory
//     novels/<slug>/texts/<id>.md  chapter text (Serial Markdown)
//     novels/<slug>/files/         cover and pictures (pictures in files/images/)
//     export/                   the public files, made by Export (safe to delete; made again each time)
const fs = require('fs');
const path = require('path');
const { slugify, newNovelId } = require('./ids');
const { normalizeText } = require('./build');

const MARKER = '.open-serial-author-export';
const safeName = (name) => /^[A-Za-z0-9._-]{1,100}$/.test(name) && !name.startsWith('.');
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

  slugs() {
    const d = path.join(this.dir, 'novels');
    return fs.existsSync(d) ? fs.readdirSync(d).filter((s) => safeName(s) && fs.existsSync(path.join(d, s, 'project.json'))) : [];
  }

  getProject(slug) { return readJson(path.join(this.novelDir(slug), 'project.json'), null); }
  saveProject(project) { writeJson(path.join(this.novelDir(project.slug), 'project.json'), project); }

  createProject(fields = {}) {
    let base = slugify(fields.title) || 'novel';
    let slug = base;
    for (let i = 2; this.slugs().includes(slug); i++) slug = `${base}-${i}`;
    const project = {
      format: 1,
      slug,
      created: new Date().toISOString(),
      novel: {
        id: newNovelId(),
        kind: 'novel',
        address: fields.address || `https://${slug}.example/`,
        title: fields.title || 'Untitled novel',
        language: fields.language || 'en',
        status: 'ongoing',
        tags: [],
        warnings: [],
        links: [],
        volumes: [],
        offers: [],
        credits: [],
      },
      copies: { allowed: true, bundle: true, mirrors: [], p2p: [] }, // permanence on by default
      entries: [],
      retiredIds: [],
    };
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
  filePath(slug, name) {
    const parts = name.split('/');
    if (!parts.every(safeName)) return null;
    const p = path.join(this.novelDir(slug), 'files', ...parts);
    return fs.existsSync(p) ? p : null;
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
