'use strict';
// The web version's "platform" for lib/api.js: everything lives in this browser.
//   - the workspace: in the browser's database (IndexedDB), kept in memory while the app runs
//   - the seal: made and used with the browser's built-in Ed25519 (WebCrypto), where available
//   - publishing: builds the same files as the local version, keeps them for previewing, and offers
//     them as one ZIP to download
// Runs in the web version's page (lib/browser/boot.js), loaded through engine.js.
const { describeExample } = require('../examples');
const { newProject, safeName } = require('../ids');
const { build, normalizeText } = require('../build');
const { check } = require('../check');
const { torrentFor, verifyBundle } = require('../bundle');
const { writeZip } = require('../zip');
const { HttpError } = require('../api');
const { hash } = require('../vendor/integrity');
const { sha256 } = require('./shims');

const DB = 'open-serial-author';
const ORDER = { error: 0, warning: 1, note: 2 };
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

// ---------- the browser's database: one table of key -> value ----------
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const tx = (db, mode, fn) => new Promise((resolve, reject) => {
  const t = db.transaction('kv', mode);
  const out = fn(t.objectStore('kv'));
  t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : undefined);
  t.onerror = () => reject(t.error);
});
async function readAll(db) {
  const keys = await tx(db, 'readonly', (s) => s.getAllKeys());
  const values = await tx(db, 'readonly', (s) => s.getAll());
  return new Map(keys.map((k, i) => [k, values[i]]));
}
const bytesOf = (v) => (v instanceof Uint8Array ? Buffer.from(v) : v);

// ---------- the workspace, with the same methods as lib/store.js ----------
// Keys: author, pfile/<name>, project/<slug>, text/<slug>/<id>, file/<slug>/<name>, export, seal/<publicKey>,
// and the desk's own records: data/<slug>/<name> (a novel's), wsdata/<name> (the whole workspace's)
class BrowserStore {
  constructor(kv) { this.kv = kv; this.changed = new Set(); this.dir = 'this browser'; }
  get(k) { return this.kv.get(k); }
  set(k, v) { this.kv.set(k, v); this.changed.add(k); }
  del(k) { if (this.kv.delete(k)) this.changed.add(k); }
  keys(prefix) { return [...this.kv.keys()].filter((k) => k.startsWith(prefix)); }

  exists() { return this.kv.has('author') || this.keys('project/').length > 0; }
  getAuthor() { return structuredClone(this.get('author') || null); }
  saveAuthor(a) { this.set('author', structuredClone(a)); }
  authorFiles() { return new Map(this.keys('pfile/').map((k) => [k.slice(6), bytesOf(this.get(k))])); }
  saveAuthorFile(name, bytes) { if (!safeName(name)) throw new Error('Bad file name'); this.set(`pfile/${name}`, new Uint8Array(bytes)); }
  readAuthorFile(name) { const v = safeName(name) && this.get(`pfile/${name}`); return v ? bytesOf(v) : null; }

  slugs() { return this.keys('project/').map((k) => k.slice(8)); }
  getProject(slug) { return structuredClone(this.get(`project/${slug}`) || null); }
  saveProject(p) { if (!safeName(p.slug)) throw new Error('Bad novel name'); this.set(`project/${p.slug}`, structuredClone(p)); }
  createProject(fields) { const p = newProject(fields, this.slugs()); this.saveProject(p); return p; }

  getText(slug, id) { return this.get(`text/${slug}/${id}`) || ''; }
  saveText(slug, id, text) { if (!safeName(id)) throw new Error('Bad chapter id'); this.set(`text/${slug}/${id}`, normalizeText(text)); }
  texts(slug) { const pre = `text/${slug}/`; return new Map(this.keys(pre).map((k) => [k.slice(pre.length), this.get(k)])); }

  files(slug) { const pre = `file/${slug}/`; return new Map(this.keys(pre).map((k) => [k.slice(pre.length), bytesOf(this.get(k))])); }
  saveFile(slug, name, bytes) {
    const parts = name.split('/');
    if (!(parts.length === 1 || (parts.length === 2 && parts[0] === 'images')) || !parts.every(safeName)) throw new Error('Bad file name');
    this.set(`file/${slug}/${name}`, new Uint8Array(bytes));
  }
  readFile(slug, name) { const v = this.get(`file/${slug}/${name}`); return v ? bytesOf(v) : null; }

  dataKey(slug, name) {
    const parts = String(name).split('/');
    if (parts.length > 2 || !parts.every(safeName) || (slug !== null && !safeName(slug))) throw new Error(`Bad record name: ${name}`);
    return slug === null ? `wsdata/${name}` : `data/${slug}/${name}`;
  }
  getData(slug, name) { return structuredClone(this.get(this.dataKey(slug, name)) ?? null); }
  saveData(slug, name, value) {
    const k = this.dataKey(slug, name);
    if (value === null || value === undefined) this.del(k); else this.set(k, structuredClone(value));
  }

  load() {
    return { author: this.getAuthor(), authorFiles: this.authorFiles(), projects: this.slugs().map((s) => ({ project: this.getProject(s), texts: this.texts(s), files: this.files(s) })) };
  }
  clearWorkspace() { for (const k of [...this.kv.keys()]) if (!k.startsWith('seal/')) this.del(k); }
}

// An example packed by bin/build-web.js: { files: { "novels/x/project.json": { t: text } or { b: base64 } } }
function loadExampleInto(store, ex) {
  for (const [p, v] of Object.entries(ex.files)) {
    const bytes = v.b !== undefined ? Buffer.from(v.b, 'base64') : null;
    const m = /^novels\/([^/]+)\/(project\.json|texts\/([^/]+)\.md|files\/(.+))$/.exec(p);
    if (p === 'profile.json') store.saveAuthor(JSON.parse(v.t));
    else if (p.startsWith('profile-files/')) store.saveAuthorFile(p.slice(14), bytes || Buffer.from(v.t));
    else if (m && m[2] === 'project.json') store.saveProject(JSON.parse(v.t));
    else if (m && m[3]) store.saveText(m[1], m[3], v.t);
    else if (m && m[4]) store.saveFile(m[1], m[4], bytes || Buffer.from(v.t));
  }
}

// ---------- the seal: the browser's built-in Ed25519 ----------
const subtle = () => globalThis.crypto && globalThis.crypto.subtle;
let signingSupport;
async function canSign() {
  if (signingSupport !== undefined) return signingSupport;
  try { await subtle().generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']); signingSupport = true; } catch { signingSupport = false; }
  return signingSupport;
}
// A seal from its 32-byte secret seed (the same backup format as the local version and the spec's seal tool).
async function keyFromSeed(seed) {
  const privateKey = await subtle().importKey('pkcs8', Buffer.concat([PKCS8_PREFIX, Buffer.from(seed)]), { name: 'Ed25519' }, true, ['sign']);
  const jwk = await subtle().exportKey('jwk', privateKey);
  return { privateKey, publicKeyB64: jwk.x };
}
const EXAMPLE_SEED = () => sha256(Buffer.from('open-serial example key - public, never use for real'));
async function verifyEd25519(bytes, signatureB64, publicKeyB64) {
  try {
    const key = await subtle().importKey('raw', Buffer.from(publicKeyB64, 'base64url'), { name: 'Ed25519' }, false, ['verify']);
    return await subtle().verify({ name: 'Ed25519' }, key, Buffer.from(signatureB64, 'base64url'), bytes);
  } catch { return false; }
}

// ---------- the platform ----------
async function createEnv({ examplesUrl = 'examples.json', readerAppUrl, clubsUrl } = {}) {
  const db = await openDb();
  const store = new BrowserStore(await readAll(db));
  let examples = null;
  const loadExamples = async () => {
    if (!examples) examples = await (await fetch(examplesUrl)).json();
    return examples;
  };
  const exportFiles = () => {
    const e = store.get('export');
    return e ? new Map(e.files.map(([p, b]) => [p, bytesOf(b)])) : null;
  };

  async function sealFor(author, problems) {
    if (!author || !author.signingKey) return null;
    const rec = (author.keys || []).find((k) => k.id === author.signingKey);
    if (!rec) { problems.push({ level: 'error', where: 'Profile', message: 'Your seal is missing from your profile. Make a new one on My profile.' }); return null; }
    if (rec.revoked) { problems.push({ level: 'error', where: 'Profile', message: 'Your seal was retired. Make a new one on My profile.' }); return null; }
    if (!(await canSign())) {
      problems.push({ level: 'warning', where: 'Profile', message: 'This browser can’t make seals, so your files are published without one. Use a newer browser, or the app on your computer.' });
      return null;
    }
    const seedHex = rec.example ? EXAMPLE_SEED().toString('hex') : store.get(`seal/${rec.public_key}`);
    if (!seedHex) { problems.push({ level: 'error', where: 'Profile', message: 'Your seal isn’t in this browser. Bring it back from your backup file (My profile), or your novels can’t be sealed.' }); return null; }
    const k = await keyFromSeed(Buffer.from(seedHex, 'hex'));
    return {
      keyId: rec.id, publicKeyB64: k.publicKeyB64, example: Boolean(rec.example),
      sign: async (bytes) => b64url(new Uint8Array(await subtle().sign({ name: 'Ed25519' }, k.privateKey, bytes))),
    };
  }

  // Build and check. `workspace` (optional) is built instead of the saved one (for previews).
  async function prepare(now, workspace) {
    const ws = workspace || store.load();
    const keyProblems = [];
    const key = await sealFor(ws.author, keyProblems);
    const built = await build(ws, { now, key });
    for (const r of built.reports) {
      if (!r.bundle) continue;
      const name = r.bundle.path.split('/').pop();
      const { torrent, magnet } = torrentFor(name, built.files.get(r.bundle.path));
      built.files.set(r.bundle.path + '.torrent', torrent);
      r.bundle.magnet = magnet;
    }
    const checked = check(built.files, { now }); // the basic rules; the full format check needs the local version
    const problems = [...keyProblems, ...built.problems, ...checked.problems].sort((a, b) => ORDER[a.level] - ORDER[b.level]);
    return { built, problems, ok: !problems.some((p) => p.level === 'error'), fullCheck: false, signed: [], verified: [] };
  }

  const env = {
    mode: 'browser',
    store,
    readerAppUrl,
    clubsUrl,
    exportDir: 'a ZIP file you download',
    fetch: (...a) => globalThis.fetch(...a), // to the author's own host only
    // Admin keys for the author's hosts: in this browser's storage (the app says so where it asks).
    hostKeys: {
      where: 'this browser',
      get: (base) => (store.get('secret/host-keys') || {})[base] || null,
      set(base, key) { const all = { ...(store.get('secret/host-keys') || {}) }; if (key) all[base] = key; else delete all[base]; store.set('secret/host-keys', all); },
    },
    privateDir: 'a second ZIP file, for your host only',
    specRepo: null,
    get signing() { return signingSupport === false ? 'unsupported' : 'ready'; },
    exported: () => Boolean(store.get('export')),
    async examples() {
      return (await loadExamples()).map(({ name, title, blurb, files }) => {
        const slugs = Object.keys(files).map((k) => /^novels\/([^/]+)\/project\.json$/.exec(k)).filter(Boolean).map((m) => m[1]);
        return describeExample(name, { title, blurb }, null, slugs.map((slug) => ({ project: JSON.parse(files[`novels/${slug}/project.json`].t), text: (id) => (files[`novels/${slug}/texts/${id}.md`] || {}).t })));
      });
    },
    async exampleCover(name, slug) {
      const { files = {} } = (await loadExamples()).find((x) => x.name === name) || {};
      const project = files[`novels/${slug}/project.json`];
      const cover = project && JSON.parse(project.t).novel.cover;
      const f = cover && files[`novels/${slug}/files/${cover}`];
      return f ? { name: cover, bytes: f.b ? Buffer.from(f.b, 'base64') : Buffer.from(f.t) } : null;
    },
    async loadExample(name) { loadExampleInto(store, (await loadExamples()).find((x) => x.name === name)); },
    async reset() { store.clearWorkspace(); },
    keys: {
      async status(author) {
        await canSign();
        const rec = author && (author.keys || []).find((k) => k.id === author.signingKey);
        if (!rec) return { has: false, dir: 'this browser' };
        return { has: true, id: rec.id, publicKey: rec.public_key, example: Boolean(rec.example), present: Boolean(rec.example || store.get(`seal/${rec.public_key}`)), backedUp: Boolean(rec.backedUp), dir: 'this browser', file: null };
      },
      async create() {
        if (!(await canSign())) throw new HttpError(400, 'This browser can’t make a seal. Use a newer browser, or the app on your computer.');
        const seed = globalThis.crypto.getRandomValues(new Uint8Array(32));
        const k = await keyFromSeed(seed);
        store.set(`seal/${k.publicKeyB64}`, Buffer.from(seed).toString('hex'));
        return { publicKey: k.publicKeyB64 };
      },
      backupSeed: (publicKey) => store.get(`seal/${publicKey}`),
      async import(seedHex) {
        if (!(await canSign())) throw new HttpError(400, 'This browser can’t use seals. Use a newer browser, or the app on your computer.');
        const k = await keyFromSeed(Buffer.from(seedHex, 'hex'));
        store.set(`seal/${k.publicKeyB64}`, seedHex.toLowerCase());
        return { publicKey: k.publicKeyB64 };
      },
    },
    prepare,
    async publish(now) {
      const res = await prepare(now);
      if (!res.ok) return { ...res, written: false };
      store.set('export', { when: now, files: [...res.built.files].map(([p, b]) => [p, new Uint8Array(b)]) });
      // Locked chapters for the author's host, kept apart from the files to upload.
      if (res.built.privateFiles.size) store.set('export-private', { when: now, files: [...res.built.privateFiles].map(([p, b]) => [p, new Uint8Array(b)]) });
      else store.del('export-private');
      for (const p of res.built.projects) store.saveProject(p);
      return { ...res, written: true, privateDir: res.built.privateFiles.size ? 'a second ZIP file, for your host only' : null };
    },
    exportFile: (rel) => { const f = exportFiles(); return (f && f.get(rel)) || null; },
    exportFiles,
    // All published files as one ZIP, laid out exactly like the local version's export folder.
    exportZip() { const f = exportFiles(); return f ? writeZip(f, { date: store.get('export').when }) : null; },
    privateFiles() { const e = store.get('export-private'); return e ? new Map(e.files.map(([p, b]) => [p, bytesOf(b)])) : null; },
    privateZip() { const e = store.get('export-private'); return e ? writeZip(env.privateFiles(), { date: e.when }) : null; },
    verifyBundle: (zip, author, opts) => verifyBundle(zip, author, { ...opts, verify: verifyEd25519 }),
    openExport(which) {
      const key = which === 'private' ? 'export-private' : 'export';
      if (!store.get(key)) throw new HttpError(404, 'Publish first: there are no files yet.');
      return { ok: true, download: which === 'private' ? 'api/private.zip' : 'api/export.zip' };
    },

    // Save what changed to the browser's database (after every request that changes something).
    async flush() {
      if (!store.changed.size) return;
      const keys = [...store.changed];
      store.changed.clear();
      await tx(db, 'readwrite', (s) => { for (const k of keys) { if (store.kv.has(k)) s.put(store.kv.get(k), k); else s.delete(k); } });
    },
  };
  return env;
}

module.exports = { createEnv, BrowserStore, loadExampleInto, verifyEd25519, keyFromSeed, EXAMPLE_SEED, hash };
