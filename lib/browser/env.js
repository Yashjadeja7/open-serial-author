'use strict';
// The web version's "platform" for lib/api.js: everything lives in this browser.
//   - the workspace: in the browser's database (IndexedDB). Words are kept in memory while the app runs. Pictures and
//     published files are not (a comic has hundreds of them): only their size and fingerprint, see Away below
//   - the seal: made and used with the browser's built-in Ed25519 (WebCrypto), where available
//   - publishing: builds the same files as the local version, keeps them for previewing, and offers
//     them as one ZIP to download
// Runs in the web version's page (lib/browser/boot.js), loaded through engine.js.
const { describeExample } = require('../examples');
const { newProject, safeName } = require('../ids');
const { build } = require('../build');
const { normalizeText } = require('../texts');
const { check } = require('../check');
const { torrentFor, verifyBundle } = require('../bundle');
const { writeZip } = require('../zip');
const { HttpError } = require('../api');
const { hash } = require('../vendor/integrity');
const Releases = require('../releases');
const { sha256 } = require('./shims');

const DB = 'open-serial-author';
const ORDER = { error: 0, warning: 1, note: 2 };
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const REV = '~rev';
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
  t.onerror = (e) => reject((e.target && e.target.error) || t.error);
  t.onabort = () => reject(t.error || new Error('The browser stopped saving.')); // a full storage says only this, never "error"
});
const FULL = 'There’s no more room in this browser’s storage, so this wasn’t saved. Take out pictures you don’t need, or make room on this device.';
const FULL_WORDS = 'There’s no more room in this browser’s storage, so your latest changes aren’t saved yet. Keep this page open, and take out pictures you don’t need or make room on this device.';
// Something big that stays in the database until it's needed. The same object for as long as the content is the same.
class Away {
  constructor({ hash, size }) { this.hash = hash; this.size = size; }
}
const HEAVY = /^(file\/|export$|export-private$)/;
const ABOUT = 'about/'; // about/<key> -> { hash, size } of something heavy
const sizeOf = (v) => (v instanceof Uint8Array ? v.length : v.files.reduce((n, [, b]) => n + b.length, 0));
async function describe(v) {
  const hash = v instanceof Uint8Array ? `sha256-${Buffer.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', v))).toString('base64')}` : null;
  return { hash, size: sizeOf(v) };
}
const readOne = (db, k) => tx(db, 'readonly', (s) => s.get(k));

// Everything but the heavy things, which are only named. Their keys lie together: "export", "export-private", "file/…".
async function readAll(db) {
  const out = new Map();
  for (const range of [IDBKeyRange.upperBound('export', true), IDBKeyRange.lowerBound('file0')]) {
    const [keys, values] = await Promise.all([tx(db, 'readonly', (s) => s.getAllKeys(range)), tx(db, 'readonly', (s) => s.getAll(range))]);
    keys.forEach((k, i) => out.set(k, values[i]));
  }
  const known = new Map();
  for (const [k, v] of [...out]) if (k.startsWith(ABOUT)) { known.set(k.slice(ABOUT.length), v); out.delete(k); }
  for (const k of await tx(db, 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound('export', 'file0', false, true)))) {
    // Saved by an earlier version of the desk, which didn't write this down: looked at once, one after the other.
    if (!known.has(k)) { const about = await describe(await readOne(db, k)); await tx(db, 'readwrite', (s) => s.put(about, ABOUT + k)).catch(() => {}); known.set(k, about); }
    out.set(k, new Away(known.get(k)));
  }
  return out;
}
// The same bytes with Node's methods, always the same object for the same file, so what's known about it stays known.
const views = new WeakMap();
function bytesOf(v) {
  if (!(v instanceof Uint8Array) || v instanceof Buffer) return v;
  if (!views.has(v)) views.set(v, new Buffer(v.buffer, v.byteOffset, v.length));
  return views.get(v);
}

// ---------- the workspace, with the same methods as lib/store.js ----------
// Keys: author, pfile/<name>, project/<slug>, text/<slug>/<id>, file/<slug>/<name>, export, seal/<publicKey>,
// and the desk's own records: data/<slug>/<name> (a novel's), wsdata/<name> (the whole workspace's).
// Also locked-seal/<publicKey> (the seal, locked with the author's phrase: safe to keep in an account),
// secret/<name> (sign-in, admin keys: never leave this browser) and sync/<name> (what the account has).
class BrowserStore {
  // fetchOne(key): reads one heavy thing from the database. Without it (in tests) everything is in `kv`.
  constructor(kv, fetchOne = null) { this.kv = kv; this.changed = new Set(); this.dir = 'this browser'; this.fetchOne = fetchOne; this.held = new Map(); }
  get(k) {
    const v = this.kv.get(k);
    if (!(v instanceof Away)) return v;
    if (this.held.has(k)) return this.held.get(k);
    throw new Error(`${k} wasn't opened first`); // a mistake in this app, never a missing file
  }
  // Brings pictures into memory, for the request that needs them: all of a novel's, one of them, or everybody's.
  async open(slug, name) {
    const keys = name !== undefined ? [`file/${slug}/${name}`] : this.keys(slug === undefined ? 'file/' : `file/${slug}/`);
    await this.openKeys(keys);
  }
  async openKeys(keys) {
    for (const k of keys) {
      if (!(this.kv.get(k) instanceof Away) || this.held.has(k)) continue;
      const v = await this.fetchOne(k);
      if (v === undefined) throw new HttpError(500, 'A picture is missing from this browser’s storage.');
      this.held.set(k, v);
    }
  }
  // After a request: what's saved goes out of memory again.
  rest() { this.held.clear(); }
  // The size and fingerprint of something heavy that isn't in memory, or null.
  away(k) { const v = this.kv.get(k); return v instanceof Away ? v : null; }
  set(k, v) { this.kv.set(k, v); this.changed.add(k); }
  del(k) { if (this.kv.delete(k)) this.changed.add(k); }
  keys(prefix) { return [...this.kv.keys()].filter((k) => k.startsWith(prefix)); }

  exists() { return this.kv.has('author') || this.keys('project/').length > 0; }
  getAuthor() { return structuredClone(this.get('author') || null); }
  saveAuthor(a) { this.set('author', structuredClone(a)); }
  authorFiles() { return new Map(this.keys('pfile/').map((k) => [k.slice(6), bytesOf(this.get(k))])); }
  saveAuthorFile(name, bytes) { if (!safeName(name)) throw new Error('Bad file name'); this.set(`pfile/${name}`, new Uint8Array(bytes)); }
  readAuthorFile(name) { const v = safeName(name) && this.get(`pfile/${name}`); return v ? bytesOf(v) : null; }

  allSlugs() { return this.keys('project/').map((k) => k.slice(8)); }
  slugs() { return this.allSlugs().filter((s) => !this.get(`project/${s}`).deleted); } // without the bin (see lib/store.js)
  removeProject(slug) { for (const k of this.allKeysOf(slug)) this.del(k); }
  allKeysOf(slug) { return [`project/${slug}`, ...['text', 'file', 'data'].flatMap((area) => this.keys(`${area}/${slug}/`))]; }
  removeText(slug, id) { this.del(`text/${slug}/${id}`); this.saveData(slug, `versions/${id}`, null); }
  getProject(slug) { return structuredClone(this.get(`project/${slug}`) || null); }
  saveProject(p) { if (!safeName(p.slug)) throw new Error('Bad novel name'); this.set(`project/${p.slug}`, structuredClone(p)); }
  createProject(fields) { const p = newProject(fields, this.allSlugs()); this.saveProject(p); return p; }

  getText(slug, id) { return this.get(`text/${slug}/${id}`) || ''; }
  saveText(slug, id, text) { if (!safeName(id)) throw new Error('Bad chapter id'); this.set(`text/${slug}/${id}`, normalizeText(text)); }
  texts(slug) { const pre = `text/${slug}/`; return new Map(this.keys(pre).map((k) => [k.slice(pre.length), this.get(k)])); }

  files(slug) { const pre = `file/${slug}/`; return new Map(this.keys(pre).map((k) => [k.slice(pre.length), bytesOf(this.get(k))])); }
  saveFile(slug, name, bytes) {
    const parts = name.split('/');
    if (!(parts.length === 1 || (parts.length === 2 && parts[0] === 'images')) || !parts.every(safeName)) throw new Error('Bad file name');
    this.set(`file/${slug}/${name}`, new Uint8Array(bytes));
  }
  fileNames(slug) { const pre = `file/${slug}/`; return this.keys(pre).map((k) => k.slice(pre.length)); }
  // [{ name, size }], without opening them.
  fileSizes(slug) { return this.fileNames(slug).map((name) => { const v = this.kv.get(`file/${slug}/${name}`); return { name, size: v instanceof Away ? v.size : v.length }; }); }
  removeFile(slug, name) { this.del(`file/${slug}/${name}`); }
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
  // The desk itself; seals and sign-in stay. { seals: true } also removes seals that are safe elsewhere.
  clearWorkspace({ seals = false } = {}) {
    const kept = ((this.get('author') || {}).keys || []).filter((k) => k.backedUp).map((k) => k.public_key);
    if (seals) for (const pk of kept) { this.del(`seal/${pk}`); this.del(`locked-seal/${pk}`); }
    for (const k of [...this.kv.keys()]) if (!/^(seal|secret|sync)\//.test(k)) this.del(k);
  }
  getSecret(name) { return structuredClone(this.get(name) ?? null); }
  setSecret(name, value) { if (value === null) this.del(name); else this.set(name, structuredClone(value)); }
  forgetSync() { for (const k of this.keys('sync/')) this.del(k); }
  // Gives a novel another folder name here, when the account already has a different novel under it.
  renameNovel(slug) {
    const p = this.getProject(slug);
    let to = `${slug}-2`;
    for (let i = 3; this.kv.has(`project/${to}`); i++) to = `${slug}-${i}`;
    for (const area of ['text', 'file', 'data']) for (const k of this.keys(`${area}/${slug}/`)) { this.set(`${area}/${to}/${k.slice(area.length + slug.length + 2)}`, this.get(k)); this.del(k); }
    this.del(`project/${slug}`);
    this.saveProject({ ...p, slug: to });
    return to;
  }
}

// ---------- the seal, locked with a phrase only the author knows ----------
// Made and opened here; the phrase never leaves the browser, so whoever keeps the locked copy can't use it.
const ROUNDS = 600000;
async function phraseKey(phrase, salt, iterations) {
  const raw = await subtle().importKey('raw', Buffer.from(phrase.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '), 'utf8'), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function lockSeed(seedHex, publicKey, phrase) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await phraseKey(phrase, salt, ROUNDS);
  const data = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(publicKey) }, key, Buffer.from(seedHex, 'hex'));
  return { spec: '1.0', kind: 'locked-key', public_key: publicKey, kdf: { name: 'PBKDF2-SHA256', iterations: ROUNDS, salt: b64url(salt) }, cipher: 'AES-256-GCM', iv: b64url(iv), data: b64url(new Uint8Array(data)) };
}
async function openLocked(box, phrase) {
  if (!box || box.kind !== 'locked-key' || !(box.kdf.iterations <= 5000000)) throw new HttpError(400, 'That locked seal can’t be opened here.');
  try {
    const key = await phraseKey(phrase, Buffer.from(box.kdf.salt, 'base64url'), box.kdf.iterations);
    return Buffer.from(new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: Buffer.from(box.iv, 'base64url'), additionalData: Buffer.from(box.public_key) }, key, Buffer.from(box.data, 'base64url')))).toString('hex');
  } catch { throw new HttpError(400, 'That isn’t the phrase. Check the spelling; capitals don’t matter.'); }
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
async function createEnv({ examplesUrl = 'examples.json', readerAppUrl, clubsUrl, bridgeUrl } = {}) {
  const db = await openDb();
  const saved = await readAll(db);
  // What was saved lately, by any tab: { n, log: [[n, keys]] }. Each tab works on its own copy in memory, so before
  // it does anything it catches up with what the others saved; otherwise the last one to save would undo the rest.
  let seen = (saved.get(REV) || { n: 0 }).n;
  saved.delete(REV);
  const store = new BrowserStore(saved, (k) => readOne(db, k));
  let examples = null;
  const loadExamples = async () => {
    if (!examples) examples = await (await fetch(examplesUrl)).json();
    return examples;
  };
  // The published files, { when, files: Map(path -> bytes) }, or null.
  const published = async (key) => {
    if (!store.kv.has(key)) return null;
    await store.openKeys([key]);
    const { when, files } = store.get(key);
    return { when, files: new Map(files.map(([p, b]) => [p, bytesOf(b)])) };
  };

  async function sealFor(author, problems) {
    if (!author || !author.signingKey) return null;
    const rec = (author.keys || []).find((k) => k.id === author.signingKey);
    if (!rec) { problems.push({ level: 'error', where: 'Profile', message: 'Your seal is missing from your profile. Make a new one on the You page.' }); return null; }
    if (rec.revoked) { problems.push({ level: 'error', where: 'Profile', message: 'Your seal was retired. Make a new one on the You page.' }); return null; }
    if (!(await canSign())) {
      problems.push({ level: 'warning', where: 'Profile', message: 'This browser can’t make seals, so your files are published without one. Use a newer browser, or the app on your computer.' });
      return null;
    }
    const seedHex = rec.example ? EXAMPLE_SEED().toString('hex') : store.get(`seal/${rec.public_key}`);
    if (!seedHex) { problems.push({ level: 'error', where: 'Profile', message: 'Your seal isn’t in this browser. On the You page you can unlock it, bring it back from its backup file, or make a new one.' }); return null; }
    return signer(rec, seedHex);
  }
  async function signer(rec, seedHex) {
    const k = await keyFromSeed(Buffer.from(seedHex, 'hex'));
    return {
      keyId: rec.id, publicKeyB64: k.publicKeyB64, example: Boolean(rec.example),
      sign: async (bytes) => b64url(new Uint8Array(await subtle().sign({ name: 'Ed25519' }, k.privateKey, bytes))),
    };
  }
  // The seal before this one, if it's still in this browser: it vouches for the new one (lib/keyring.js).
  async function sealBefore(author) {
    const rec = author && (author.keys || []).find((k) => k.id === author.handover);
    const seedHex = rec && store.get(`seal/${rec.public_key}`);
    return seedHex ? signer(rec, seedHex) : null;
  }

  // Build and check. `workspace` (optional) is built instead of the saved one (for previews).
  async function prepare(now, workspace) {
    if (!workspace) await store.open();
    const ws = workspace || store.load();
    const keyProblems = [];
    const key = await sealFor(ws.author, keyProblems);
    const built = await build(ws, { now, key, oldKey: key ? await sealBefore(ws.author) : null, readerApp: readerAppUrl });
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

  const channel = globalThis.BroadcastChannel ? new BroadcastChannel('writing-desk') : null;
  if (channel) channel.onmessage = async (e) => { await (env.run ? env.run(async () => {}) : env.catchUp()); if (env.onOtherTab) env.onOtherTab(e.data); };

  const waiting = new Set(); // words that couldn't be saved yet: see flush()
  async function write(keys) {
    const heavy = new Map(); // what is saved now and needn't stay in memory
    for (const k of keys) if (HEAVY.test(k) && store.kv.has(k) && !store.away(k)) heavy.set(k, await describe(store.kv.get(k)));
    let n = 0;
    await tx(db, 'readwrite', (s) => {
      for (const k of keys) {
        if (!store.kv.has(k)) { s.delete(k); if (HEAVY.test(k)) s.delete(ABOUT + k); continue; }
        if (store.away(k)) continue; // back to what is saved already
        s.put(store.kv.get(k), k);
        if (heavy.has(k)) s.put(heavy.get(k), ABOUT + k);
      }
      const was = s.get(REV);
      was.onsuccess = () => { const r = was.result || { n: 0, log: [] }; n = r.n + 1; s.put({ n, log: store.exists() ? [...r.log, [n, keys]].slice(-100) : [] }, REV); }; // an emptied desk leaves no names behind
    });
    for (const [k, about] of heavy) { store.held.set(k, store.kv.get(k)); store.kv.set(k, new Away(about)); }
    if (n === seen + 1) seen = n; // else another tab saved in between: catchUp() reads it
    if (channel) channel.postMessage(keys);
    if (env.onSaved) env.onSaved(keys);
  }
  const env = {
    mode: 'browser',
    store,
    readerAppUrl,
    clubsUrl,
    bridgeUrl,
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
    exported: () => Boolean(store.kv.has('export') || (store.getData(null, 'live') || {}).at),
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
        return { has: true, id: rec.id, publicKey: rec.public_key, example: Boolean(rec.example), present: Boolean(rec.example || store.get(`seal/${rec.public_key}`)), locked: Boolean(store.get(`locked-seal/${rec.public_key}`)), backedUp: Boolean(rec.backedUp), dir: 'this browser', file: null };
      },
      async lock(publicKey, phrase) { store.set(`locked-seal/${publicKey}`, await lockSeed(store.get(`seal/${publicKey}`), publicKey, phrase)); },
      async unlock(publicKey, phrase) {
        const seedHex = await openLocked(store.get(`locked-seal/${publicKey}`), phrase);
        const k = await keyFromSeed(Buffer.from(seedHex, 'hex'));
        if (k.publicKeyB64 !== publicKey) throw new HttpError(400, 'That locked seal belongs to someone else.');
        store.set(`seal/${publicKey}`, seedHex);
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
      if (res.built.authorMemory) store.saveAuthor({ ...store.getAuthor(), publishing: res.built.authorMemory });
      return { ...res, written: true, privateDir: res.built.privateFiles.size ? 'a second ZIP file, for your host only' : null };
    },
    async exportFile(rel) { const e = await published('export'); return (e && e.files.get(rel)) || null; },
    async exportFiles() { const e = await published('export'); return e && e.files; },
    // All published files as one ZIP, laid out exactly like the local version's export folder.
    async exportZip() { const e = await published('export'); return e ? writeZip(e.files, { date: e.when }) : null; },
    async privateZip() { const e = await published('export-private'); return e ? writeZip(e.files, { date: e.when }) : null; },
    verifyBundle: (zip, author, opts) => verifyBundle(zip, author, { ...opts, verify: verifyEd25519 }),
    openExport(which) {
      const key = which === 'private' ? 'export-private' : 'export';
      if (!store.kv.has(key)) throw new HttpError(404, 'Publish first: there are no files yet.');
      return { ok: true, download: which === 'private' ? 'api/private.zip' : 'api/export.zip' };
    },

    // Save what changed to the browser's database (after every request that changes something). When that fails:
    //   - words stay here and go along with the next change
    //   - a request that brings something heavy is taken back whole, so that one picture too many doesn't stop what comes after it
    async flush() {
      if (!store.changed.size) return;
      const keys = [...store.changed];
      store.changed.clear();
      const tooBig = keys.some((k) => HEAVY.test(k) && store.kv.has(k) && !store.away(k)); // if it fails
      try {
        try { await write(keys); } catch (e) {
          // What is taken out goes first, with nothing else: a full browser refuses even the smallest note beside it.
          const gone = keys.filter((k) => HEAVY.test(k) && !store.kv.has(k));
          if (!gone.length || tooBig) throw e; // an old cover stays until the new one is in
          await tx(db, 'readwrite', (s) => { for (const k of gone) { s.delete(k); s.delete(ABOUT + k); } });
          await write(keys);
        }
        waiting.clear();
      } catch (e) {
        const back = tooBig ? keys.filter((k) => !waiting.has(k)) : [];
        for (const k of keys) if (!back.includes(k)) { store.changed.add(k); waiting.add(k); }
        if (back.length) await env.reload(back).catch(() => back.forEach((k) => store.changed.add(k)));
        throw e && e.name === 'QuotaExceededError' ? new HttpError(507, tooBig ? FULL : FULL_WORDS) : e;
      }
    },
    // The desk as other tabs saved it since this one last looked.
    async catchUp() {
      const r = await tx(db, 'readonly', (s) => s.get(REV));
      if (!r || r.n === seen) return;
      const missed = r.log.filter(([n]) => n > seen);
      const all = missed.length < r.n - seen; // away for too long: everything
      seen = r.n;
      await env.reload(all ? null : [...new Set(missed.flatMap(([, keys]) => keys))]);
    },
    async reload(keys) {
      if (!keys) { const all = await readAll(db); all.delete(REV); for (const k of [...store.kv.keys()]) if (!all.has(k) && !store.changed.has(k)) store.kv.delete(k); for (const [k, v] of all) if (!store.changed.has(k)) store.kv.set(k, v); return; }
      const values = await Promise.all(keys.map(async (k) => {
        if (!HEAVY.test(k)) return readOne(db, k);
        const about = await readOne(db, ABOUT + k);
        const v = about ? null : await readOne(db, k); // saved by a tab with an earlier version of the desk
        store.held.delete(k);
        return about || v ? new Away(about || (await describe(v))) : undefined;
      }));
      keys.forEach((k, i) => { if (store.changed.has(k)) return; if (values[i] === undefined) store.kv.delete(k); else store.kv.set(k, values[i]); });
    },
    online: (now) => Releases.state(env, now),
  };
  return env;
}

module.exports = { createEnv, BrowserStore, Away, lockSeed, openLocked, loadExampleInto, verifyEd25519, keyFromSeed, EXAMPLE_SEED, hash };
