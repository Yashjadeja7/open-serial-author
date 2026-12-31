'use strict';
// Every request the app makes ("save this chapter", "publish"), answered the same way whether the app
// runs on this computer (server.js) or entirely in the browser (the web version's background script).
//
//   handle(env, { method, parts, body, now }) -> { status, json } or { status, file: { bytes, type } }
//
// `env` is the platform: where the workspace lives, how the seal is stored, how publishing writes files.
//   env.store        the workspace (lib/store.js, or the browser's version), synchronous
//   env.mode         'local' or 'browser'
//   env.exportDir    where published files go (shown to the author)
//   env.privateDir   where locked chapters for the author's host go (never with the files to upload)
//   env.exported()   true once something was published
//   env.examples() / env.exampleCover(name, slug) / env.loadExample(name)
//   env.keys         { status(author), create(), backupSeed(publicKey), import(seedHex) }
//   env.prepare(now, workspace?) / env.publish(now)   check (the saved workspace, or the one given), or check and write the files
//                    (publish also answers privateDir: where locked chapters went, or null)
//   env.clubsUrl     the club service novels can be listed at (lib/clubs.js)
//   env.bridgeUrl    the bridge to Mastodon, if there is one (lib/bridge.js)
//   env.readerAppUrl the Serial Reader app this desk connects to (lib/reader-link.js)
//   env.exportFile(path) -> bytes or null; env.verifyBundle(zip, author, opts)
//   env.openExport(which) -> { ok, dir } or { download }   which: 'export' or 'private'
//   env.online(now)  browser only: is it online at the author's address, and what changed since (lib/releases.js)
//   env.reset()      browser only: forget the workspace
//   env.fetch        fetch() for the author's own host (Node's, or the browser's)
//   env.hostKeys     { where, get(base), set(base, key) }: admin keys for the author's hosts, kept outside the workspace
const path = require('path');
const { safeName, newId } = require('./ids');
const { cleanPicture } = require('./images');
const { folderOf, entryStatus, releaseOrder } = require('./build');
const { about, ready, normalizeText } = require('./texts');
const md = require('./vendor/serial-markdown');
const { readerAppUrl } = require('./reader-link');
const { clubsUrl } = require('./clubs');
const { bridgeUrl } = require('./bridge');
const Editing = require('./editing');
const { isComic } = require('./strip');
const History = require('./history');
const DeskCopy = require('./desk-copy');
const { unusedPictures } = require('./unused');
const Journal = require('./journal');
const HostAdmin = require('./host-admin');
const { makeEbook } = require('./ebook');
const { makeProof } = require('./proof');
const Import = require('./import');
const ImportSplit = require('./import-split');
const Glossary = require('./glossary');
const { makeSeal, isoNow } = require('./keyring');
const { merge3, mergeText } = require('./desk-sync');
const crypto = require('crypto');

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.sig': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.zip': 'application/zip', '.torrent': 'application/x-bittorrent', '.txt': 'text/plain; charset=utf-8',
  '.epub': 'application/epub+zip',
};
const typeOf = (name) => TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|svg)$/i; // AVIF can't be cleaned of hidden details yet

// Remove hidden details (camera, dates, GPS location) as soon as a picture arrives (identity 2.5).
// Publishing cleans every picture again, so older or hand-added files are covered too.
function cleanUpload(name, data) {
  const r = cleanPicture(name, data);
  if (r.unsupported) throw new HttpError(400, `That picture can’t be used: ${r.reason}. Save it as a PNG, JPEG, WebP or GIF and try again.`);
  return r.bytes;
}

function storedName(name, fallback) {
  const ext = (path.extname(name || '') || '').toLowerCase();
  if (!IMAGE_EXT.test(ext)) throw new HttpError(400, 'Pictures must be PNG, JPEG, WebP, GIF or SVG.');
  const base = path.basename(name, path.extname(name)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || fallback;
  return base + ext;
}

function novelSummary(p, now, store, offline = false) {
  // released: readers have it (it went out with a publish). ready: its day has come, but it hasn't been published yet.
  const counts = { released: 0, scheduled: 0, draft: 0, ready: 0 };
  for (const e of p.entries) { const s = entryStatus(e, now); counts[s === 'released' && (offline || !e.released) ? 'ready' : s]++; }
  let self = null;
  try { self = new URL('novel.json', p.novel.address).href; } catch {}
  const chapters = p.entries.filter((e) => e.type !== 'notice').sort((x, y) => (x.number ?? 0) - (y.number ?? 0));
  const next = chapters.map((e) => e.published).filter((d) => d && Date.parse(d) > Date.parse(now)).sort((x, y) => Date.parse(x) - Date.parse(y))[0] || null;
  return {
    slug: p.slug, title: p.novel.title, comic: isComic(p.novel), address: p.novel.address, self, cover: p.novel.cover, created: p.created, counts, status: p.novel.status, rating: p.novel.rating, unlisted: Boolean(p.novel.unlisted), clubs: p.clubs || [], bridge: p.bridge || null,
    // For the guide on the home page (public/guide.js): how far along it is.
    first: chapters[0] ? chapters[0].id : null, written: chapters.some((e) => store.getText(p.slug, e.id).trim()), told: Boolean((p.novel.summary || '').trim()), next,
  };
}

// Where the author left off, for "Keep writing" on the home page: the chapter typed in last, or else the
// newest novel's first draft. With its last sentence or so, so they can pick up the thread.
function whereTheyWere(store, novels) {
  const last = store.getData(null, 'last') || {};
  const find = (slug, pick) => { const p = store.getProject(slug); const e = p && pick(p.entries); return e ? { p, e } : null; };
  const hit = (novels.some((n) => n.slug === last.slug) && find(last.slug, (es) => es.find((e) => e.id === last.id)))
    || (novels[0] && find(novels[0].slug, (es) => es.filter((e) => e.type !== 'notice' && !e.published).sort((a, b) => a.number - b.number)[0]));
  if (!hit) return null;
  const { p, e } = hit;
  const text = store.getText(p.slug, e.id);
  const plain = text.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !/^([*\-_ ]{3,}|!\[.*)$/.test(x)).pop() || '';
  const words = plain.replace(/[*_+#>\\]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  const from = words.length > 170 ? words.lastIndexOf(' ', words.length - 150) : -1;
  return { slug: p.slug, id: e.id, title: e.title, type: e.type, number: e.number, label: e.label, words: about(text).words, tail: from >= 0 ? `…${words.slice(from + 1)}` : words };
}

// The reading app takes a preview of at most 50 MB, which a comic soon is: then only its newest chapters go along.
// proj is a copy; answers how many chapters were left out of it.
const PREVIEW_PICTURES = 40 * 1024 * 1024;
function fitPreview(proj, now) {
  if (!isComic(proj.project.novel)) return 0;
  const weight = (e) => [...new Set(about(proj.texts.get(e.id)).pictures)].reduce((n, src) => n + (proj.files.get(path.posix.normalize(src)) || []).length, 0);
  const out = proj.project.entries.filter((e) => entryStatus(e, now) === 'released').sort((a, b) => releaseOrder(b, a));
  let room = PREVIEW_PICTURES;
  let full = false;
  const gone = new Set(out.filter((e, i) => { room -= weight(e); full = full || (i > 0 && room < 0); return full; }));
  proj.project.entries = proj.project.entries.filter((e) => !gone.has(e));
  return gone.size;
}

// The browser sends the whole project; the app keeps control of ids and publishing memory.
function mergeProject(disk, incoming, pictures = () => [], now = new Date().toISOString()) {
  const out = { ...disk, novel: incoming.novel || disk.novel, copies: incoming.copies || disk.copies };
  if (Array.isArray(incoming.clubs)) out.clubs = incoming.clubs.slice(0, 50); // where the author wants it found (lib/clubs.js); never published
  // Following from Mastodon (lib/bridge.js). Only from its own switch: a page that was open longer could bring back an old state.
  if ('bridge' in incoming && !incoming.novel) { if (incoming.bridge && typeof incoming.bridge === 'object') out.bridge = incoming.bridge; else delete out.bridge; }
  if ('host' in incoming) { if (incoming.host && String(incoming.host.address || '').trim()) out.host = { address: String(incoming.host.address).trim() }; else delete out.host; }
  out.novel.id = disk.novel.id; // the permanent id never changes
  const byId = new Map(disk.entries.map((e) => [e.id, e]));
  const kept = [];
  for (const e of incoming.entries || disk.entries) {
    const old = byId.get(e.id);
    if (!old) continue; // new entries are made through POST .../entries
    const merged = { ...e, id: old.id };
    if (old.released) merged.released = old.released; else delete merged.released;
    kept.push(merged);
    byId.delete(e.id);
  }
  // Deleted entries: their ids are retired, never to be used again (core 3.2.1).
  out.retiredIds = [...new Set([...(disk.retiredIds || []), ...byId.keys()])];
  // They stay in the bin for a while, so "Undo" can put them back (POST .../entries/<id>/restore).
  const gone = [...byId.values()].map((e) => ({ id: e.id, at: now, index: disk.entries.indexOf(e), entry: e }));
  if (gone.length || disk.bin) out.bin = [...(disk.bin || []), ...gone];
  out.entries = kept;
  if ('glossary' in incoming) out.glossary = Glossary.merge(incoming.glossary, disk.glossary, { entryIds: new Set(kept.map((e) => e.id)), pictures });
  out.publishing = disk.publishing;
  return out;
}

function nextNumber(p) {
  const nums = p.entries.filter((e) => e.type !== 'notice' && typeof e.number === 'number').map((e) => e.number);
  return nums.length ? Math.floor(Math.max(...nums)) + 1 : 1;
}

// A new chapter, side story or notice at the end of the list (not saved yet).
function addEntry(p, type, title) {
  type = ['chapter', 'extra', 'notice'].includes(type) ? type : 'chapter';
  title = String(title || '').trim() || (type === 'notice' ? 'News' : type === 'extra' ? 'Side story' : `Chapter ${nextNumber(p)}`);
  const id = newId(title, [...p.entries.map((e) => e.id), ...(p.retiredIds || [])], type === 'notice' ? 'notice' : 'chapter');
  const e = { id, type, title, published: null, access: 'free' };
  if (type === 'chapter') e.number = nextNumber(p);
  if (type === 'extra') { e.number = Math.max(0, nextNumber(p) - 1) + 0.5; e.label = 'Side Story'; }
  const lastVol = [...p.entries].reverse().find((x) => x.volume);
  if (type !== 'notice' && lastVol) e.volume = lastVol.volume;
  const lastTarget = [...p.entries].reverse().find((x) => x.type === type && x.target);
  if (lastTarget) e.target = lastTarget.target; // the author's word target carries on to the next chapter
  p.entries.push(e);
  return e;
}

// Import a manuscript (lib/import.js read it, lib/import-split.js split it on the page): each part
// becomes a draft chapter, or starts a volume. Nothing is published, and it doesn't count as writing
// in the journal; each chapter keeps its imported text in History (reason 'import').
const MAX_IMPORT_PARTS = 3000;
function importParts(store, p, parts, now) {
  if (!Array.isArray(parts) || !parts.length) throw new HttpError(400, 'There is nothing to import.');
  if (parts.length > MAX_IMPORT_PARTS) throw new HttpError(400, `That is more than ${MAX_IMPORT_PARTS} chapters. Import the manuscript in parts.`);
  const size = parts.reduce((n, x) => n + String((x && x.text) || '').length + String((x && x.title) || '').length, 0);
  if (size > 12 * 1024 * 1024) throw new HttpError(400, 'That is more text than a manuscript could hold; nothing was imported.');
  if (!parts.some((x) => x && !x.volume && String(x.text || '').trim())) throw new HttpError(400, 'All the parts you chose are empty.');
  const nv = p.novel;
  nv.volumes = nv.volumes || [];
  const made = [];
  const volumes = [];
  let volume = null;
  for (const x of parts) {
    if (!x || typeof x !== 'object') continue;
    const title = String(x.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (x.volume) {
      const n = nv.volumes.length + 1;
      let id = `volume-${n}`;
      while (nv.volumes.some((v) => v.id === id)) id += 'b';
      nv.volumes.push({ id, number: Math.max(0, ...nv.volumes.map((v) => Number(v.number) || 0)) + 1, title: title || `Volume ${n}` });
      volume = id;
      volumes.push(id);
      continue;
    }
    const text = String(x.text || '');
    if (!text.trim()) continue;
    const e = addEntry(p, 'chapter', title);
    if (volume) e.volume = volume;
    made.push({ e, text });
  }
  store.saveProject(p);
  for (const { e, text } of made) {
    store.saveText(p.slug, e.id, text);
    History.keep(store, p.slug, e.id, store.getText(p.slug, e.id), { reason: 'import', now });
  }
  return { slug: p.slug, chapters: made.length, volumes: volumes.length, first: made.length ? made[0].e.id : null };
}

// Chapters in story order, then news (the order of the chapter list).
const readingOrder = (entries) => [
  ...entries.filter((e) => e.type !== 'notice').sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
  ...entries.filter((e) => e.type === 'notice'),
];
const fingerprint = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
const searchOptions = (body) => ({ matchCase: Boolean(body.matchCase), wholeWord: Boolean(body.wholeWord) });
// What the last "replace all" did, for an Undo button (without the saved texts).
// Where admin keys for the author's hosts are kept: the platform's place, or (for tests) memory only.
const memoryKeys = new Map();
const hostKeysOf = (env) => env.hostKeys || { where: null, get: (b) => memoryKeys.get(b) || null, set: (b, k) => (k ? memoryKeys.set(b, k) : memoryKeys.delete(b)) };
const replaceSummary = (r) => (r ? { at: r.at, query: r.query, replacement: r.replacement, count: r.count, chapters: r.chapters.map((c) => c.id) } : null);

const ok = (json) => ({ status: 200, json });
const file = (bytes, name) => {
  if (!bytes) throw new HttpError(404, 'Not found');
  return { status: 200, file: { bytes, type: typeOf(name) } };
};

// Deleted novels and chapters can be put back for 30 days.
const BIN_DAYS = 30;
function emptyBins(store, now) {
  const old = (at) => Date.parse(now) - Date.parse(at) > BIN_DAYS * 864e5;
  for (const slug of store.allSlugs()) {
    const p = store.getProject(slug);
    if (p.deleted && old(p.deleted)) { store.removeProject(slug); continue; }
    const gone = (p.bin || []).filter((x) => old(x.at));
    if (!gone.length) continue;
    for (const x of gone) store.removeText(slug, x.id);
    p.bin = p.bin.filter((x) => !gone.includes(x));
    store.saveProject(p);
  }
}

// An example desk is for looking around. Starting something of one's own there puts the example away first,
// so nothing is ever published under somebody else's name.
async function ownDesk(env) {
  const { store } = env;
  const author = store.getAuthor();
  const live = author && (author.keys || []).find((k) => k.id === author.signingKey);
  if (!live || !live.example) return;
  const theirs = store.getData(null, 'example');
  const own = theirs ? store.allSlugs().filter((s) => !theirs.novels.includes(s)) : null;
  if (own && own.length) { for (const s of theirs.novels) store.removeProject(s); store.saveData(null, 'example', null); store.saveAuthor({ links: [] }); return; }
  if (theirs && env.reset) await env.reset();
}

async function handle(env, { method, parts, body, now = new Date().toISOString() }) {
  const store = env.store;
  const [a, b, c, d, ...rest] = parts; // parts after "api"
  const project = (slug) => {
    const p = safeName(slug) && store.getProject(slug);
    if (!p) throw new HttpError(404, 'No such novel');
    return p;
  };

  if (a === 'workspace' && method === 'GET') {
    emptyBins(store, now);
    const author = store.getAuthor();
    const live = store.getData(null, 'live');
    const offline = Boolean(live && !live.at); // taken offline from the author's address
    const novels = store.slugs().map((s) => novelSummary(store.getProject(s), now, store, offline)).sort((x, y) => Date.parse(y.created) - Date.parse(x.created));
    return ok({ mode: env.mode, exists: store.exists(), dir: store.dir, exportDir: env.exportDir, exported: await env.exported(), author, novels, bin: store.allSlugs().map((s) => store.getProject(s)).filter((p) => p.deleted).map((p) => ({ slug: p.slug, title: p.novel.title, deleted: p.deleted })), last: whereTheyWere(store, novels), key: await env.keys.status(author), specRepo: env.specRepo || null, signing: env.signing || 'ready', readerApp: readerAppUrl(env.readerAppUrl), clubs: clubsUrl(env.clubsUrl), bridge: bridgeUrl(env.bridgeUrl), online: env.online ? env.online(now) : { online: false } });
  }
  if (a === 'examples' && method === 'GET') return ok({ examples: await env.examples() });
  if (a === 'example-covers' && c && method === 'GET') {
    const f = await env.exampleCover(b, c);
    return file(f && f.bytes, (f && f.name) || '');
  }
  // The writing journal (lib/journal.js): words per day, the daily goal, streaks. b: the author's today.
  if (a === 'journal' && method === 'GET') {
    if (!Journal.isDay(b)) throw new HttpError(400, 'Which day is it?');
    return ok(Journal.summary(store.getData(null, 'journal'), b));
  }
  if (a === 'journal' && method === 'PUT') {
    if (!Journal.isDay(b)) throw new HttpError(400, 'Which day is it?');
    const j = Journal.setGoal(store.getData(null, 'journal'), body.goal);
    store.saveData(null, 'journal', j);
    return ok(Journal.summary(j, b));
  }
  if (a === 'example' && method === 'POST') {
    if (store.exists()) throw new HttpError(409, 'You already have work here; loading an example would overwrite it.');
    if (!(await env.examples()).some((x) => x.name === body.name)) throw new HttpError(404, 'No such example');
    await env.loadExample(body.name);
    store.saveData(null, 'example', { name: body.name, novels: store.allSlugs() });
    return ok({ ok: true });
  }
  // Everything on the desk as one ZIP, and bringing one back (lib/desk-copy.js).
  if (a === 'desk-copy' && method === 'GET') await store.open();
  if (a === 'desk-copy' && method === 'GET') return { status: 200, file: { bytes: DeskCopy.pack(store), type: 'application/zip', name: `writing-desk-${now.slice(0, 10)}.zip` } };
  if (a === 'desk-copy' && method === 'POST') return ok(DeskCopy.restore(store, Buffer.from(body.data || '', 'base64'), { choices: body.choices || {}, now }));
  if (a === 'reset' && method === 'POST' && env.reset) { if (body && body.example) await ownDesk(env); else await env.reset(); return ok({ ok: true }); }
  if (a === 'open-export' && method === 'POST') return ok(await env.openExport(body && body.which === 'private' ? 'private' : 'export'));

  if (a === 'author' && !b && method === 'PUT') {
    const old = store.getAuthor() || {};
    const author = { ...body, keys: old.keys || [], signingKey: old.signingKey };
    store.saveAuthor(author);
    return ok(author);
  }
  if (a === 'author' && b === 'avatar' && method === 'POST') {
    const name = 'avatar' + path.extname(storedName(body.name, 'avatar'));
    store.saveAuthorFile(name, cleanUpload(name, Buffer.from(body.data || '', 'base64')));
    const author = store.getAuthor() || {};
    author.avatar = name;
    store.saveAuthor(author);
    return ok({ avatar: name });
  }
  if (a === 'profile-files' && method === 'GET') return file(store.readAuthorFile(b || ''), b || '');

  if (a === 'keys' && b === 'new' && method === 'POST') {
    const author = await makeSeal(env, now);
    return ok(await env.keys.status(author));
  }
  // The seal was lost, or someone else has it: retire it and make a new one (permanence 4.3). If the old one is gone
  // from this device, reading apps ask people who knew it, so the page says that first.
  if (a === 'keys' && b === 'replace' && method === 'POST') {
    const author = await makeSeal(env, now, { retire: true });
    return ok(await env.keys.status(author));
  }
  if (a === 'keys' && b === 'backup' && method === 'POST') {
    const st = await env.keys.status(store.getAuthor());
    if (!st.present || st.example) throw new HttpError(404, 'There is no seal to back up yet.');
    const text = [
      'MY AUTHOR SEAL - BACKUP (Open Serial)',
      'Keep this file private and safe. Never upload it or share it: anyone who has it can seal stories as you.',
      'To use it on a new computer: open the author app, go to You, “Bring a seal back”, and paste this whole file.',
      '',
      `Public key: ${st.publicKey}`,
      `Secret seed: ${await env.keys.backupSeed(st.publicKey)}`,
      '',
    ].join('\n');
    return ok({ filename: 'my-author-seal-backup.txt', text });
  }
  if (a === 'keys' && b === 'backed-up' && method === 'POST') {
    const author = store.getAuthor();
    const rec = (author.keys || []).find((k) => k.id === author.signingKey);
    if (rec) rec.backedUp = true;
    store.saveAuthor(author);
    return ok(await env.keys.status(author));
  }
  // A copy of the seal locked with a phrase, which can travel with the desk to an account (web version).
  if (a === 'keys' && (b === 'lock' || b === 'unlock') && method === 'POST' && env.keys.lock) {
    const author = store.getAuthor() || {};
    const st = await env.keys.status(author);
    const phrase = String((body && body.phrase) || '');
    if (!st.has || st.example) throw new HttpError(404, 'There is no seal yet.');
    if (b === 'lock') {
      if (phrase.trim().length < 12) throw new HttpError(400, 'Make it longer: at least 12 letters, or a few words.');
      if (!st.present) throw new HttpError(404, 'Your seal isn’t in this browser.');
      await env.keys.lock(st.publicKey, phrase);
      author.keys.find((k) => k.id === author.signingKey).backedUp = true;
      store.saveAuthor(author);
    } else {
      if (!st.locked) throw new HttpError(404, 'There is no locked copy of your seal here.');
      await env.keys.unlock(st.publicKey, phrase);
    }
    return ok(await env.keys.status(author));
  }
  if (a === 'keys' && b === 'import' && method === 'POST') {
    const author = store.getAuthor() || {};
    const seed = /secret seed:\s*([0-9a-fA-F]{64})/i.exec(body.seed || '')?.[1] || (body.seed || '').trim();
    if (!/^[0-9a-fA-F]{64}$/.test(seed)) throw new HttpError(400, 'That doesn’t look like a seal backup (it should contain 64 letters and digits).');
    let made;
    try { made = await env.keys.import(seed); } catch { throw new HttpError(400, 'That doesn’t look like a seal backup (it should contain 64 letters and digits).'); }
    author.keys = author.keys || [];
    let rec = author.keys.find((k) => k.public_key === made.publicKey);
    if (!rec) {
      rec = { id: newId('main', author.keys.map((k) => k.id)), public_key: made.publicKey, created: isoNow(now) };
      author.keys.push(rec);
    }
    rec.backedUp = true;
    author.signingKey = rec.id;
    store.saveAuthor(author);
    return ok(await env.keys.status(author));
  }

  if (a === 'import' && b === 'read' && method === 'POST') {
    const bytes = Buffer.from(String((body && body.data) || ''), 'base64');
    const r = Import.readManuscript(String((body && body.name) || ''), bytes);
    return ok({ ...r, split: ImportSplit.rules(r).suggested });
  }
  if (a === 'import' && b === 'save' && method === 'POST') {
    const parts = body && body.parts;
    if (!(body && body.slug)) await ownDesk(env);
    let p;
    if (body && body.slug) p = project(body.slug);
    else {
      const title = String((body && body.title) || '').trim();
      if (!title) throw new HttpError(400, 'Give your novel a title.');
      if (!Array.isArray(parts) || !parts.some((x) => x && !x.volume && String(x.text || '').trim())) throw new HttpError(400, 'All the parts you chose are empty.');
      p = store.createProject({ title: title.slice(0, 200) });
    }
    return ok(importParts(store, p, parts, now));
  }
  if (a === 'novels' && !b && method === 'POST') {
    if (!(body.title || '').trim()) throw new HttpError(400, 'Give your novel a title.');
    await ownDesk(env);
    return ok(store.createProject({ title: body.title.trim(), address: body.address, layout: body.layout }));
  }
  if (a === 'novels' && b) {
    const slug = b;
    if (!c && method === 'GET') {
      const p = project(slug);
      const texts = store.texts(slug);
      await ready(p.entries.map((e) => texts.get(e.id)));
      const words = Object.fromEntries(p.entries.map((e) => [e.id, texts.has(e.id) ? about(texts.get(e.id)).words : 0]));
      // Chapters readers have in an older version than the one on the desk.
      const behind = p.entries.filter((e) => e.released && entryStatus(e, now) === 'released' && e.released.hash !== about(texts.get(e.id)).hash).map((e) => e.id);
      return ok({ project: p, words, behind, pictures: isComic(p.novel) ? Object.fromEntries(p.entries.map((e) => [e.id, about(texts.get(e.id)).pictures.length])) : null, images: store.fileNames(slug).filter((f) => f.startsWith('images/')), now });
    }
    // `base`: the novel as this page last knew it. What another tab or device changed since then is kept.
    if (!c && method === 'PUT') {
      const disk = project(slug);
      const { base, ...mine } = body;
      const merged = mergeProject(disk, base ? merge3(mine, disk, base) : mine, () => store.fileNames(slug), now);
      store.saveProject(merged);
      return ok(merged);
    }
    // Deleting a novel puts it in the bin for 30 days; ?forever isn't offered, the bin empties itself.
    if (!c && method === 'DELETE') { store.saveProject({ ...project(slug), deleted: now }); return ok({ ok: true }); }
    if (c === 'restore' && method === 'POST') { const { deleted, ...p } = project(slug); store.saveProject(p); return ok({ ok: true }); }
    if (c === 'entries' && d && rest[0] === 'restore' && method === 'POST') {
      const p = project(slug);
      const x = (p.bin || []).find((y) => y.id === d);
      if (!x) throw new HttpError(404, 'That chapter isn’t in the bin any more.');
      p.bin = p.bin.filter((y) => y !== x);
      p.retiredIds = (p.retiredIds || []).filter((id) => id !== d);
      p.entries.splice(Math.min(x.index, p.entries.length), 0, x.entry);
      store.saveProject(p);
      return ok(x.entry);
    }
    if (c === 'entries' && !d && method === 'POST') {
      const p = project(slug);
      const e = addEntry(p, body.type, body.title);
      store.saveProject(p);
      store.saveText(slug, e.id, '');
      return ok(e);
    }
    // The glossary (core §10). Terms are edited with the novel (PUT above); new ones get their id here.
    if (c === 'glossary' && !d && method === 'POST') {
      const p = project(slug);
      const t = Glossary.add(p, body || {});
      store.saveProject(p);
      return ok(t);
    }
    // Where each term is first named, and names that come up often but aren't in the glossary yet.
    if (c === 'glossary' && d === 'mentions' && method === 'GET') {
      const p = project(slug);
      const texts = store.texts(slug);
      const story = p.entries.filter((e) => e.type !== 'notice').sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      return ok({ mentions: Glossary.mentions(p.glossary || [], story, texts), candidates: Glossary.candidates(p.glossary || [], story, texts) });
    }
    if (c === 'texts' && d && method === 'GET') { project(slug); return ok({ text: store.getText(slug, d) }); }
    if (c === 'texts' && d && method === 'PUT') {
      const p = project(slug);
      if (!p.entries.some((e) => e.id === d)) throw new HttpError(404, 'No such chapter');
      const old = store.getText(slug, d);
      let text = String(body.text || '');
      // `base`: the text this page last saved or opened. Changed in another tab or on another device since?
      // Then both changes are kept in place, or, where they touch, the other one goes to History.
      const base = typeof body.base === 'string' ? normalizeText(body.base) : null;
      const other = base !== null && old !== base && old !== normalizeText(text);
      if (other) {
        const joined = normalizeText(text) === base ? old : mergeText(normalizeText(text), old, base);
        if (joined === null) History.keep(store, slug, d, old, { reason: 'device', now }); else text = joined;
      }
      const { words } = about(text);
      History.beforeSave(store, slug, d, old, text, now);
      store.saveText(slug, d, text);
      if (text !== old) store.saveData(null, 'last', { slug, id: d });
      // The writing journal: today's words (the day is the author's own, sent by the page).
      const day = Journal.isDay(body.day) ? body.day : now.slice(0, 10);
      const notTyped = Math.max(-1e6, Math.min(1e6, Math.round(Number(body.notTyped) || 0)));
      const j = Journal.record(store.getData(null, 'journal'), { day, key: `${slug}/${d}`, before: about(old).words, after: words, notTyped });
      store.saveData(null, 'journal', j);
      return ok({ ok: true, words, today: j.days[day] || 0, goal: j.goal, ...(other ? { text } : {}) });
    }
    if (c === 'files' && method === 'POST') {
      project(slug);
      const data = Buffer.from(body.data || '', 'base64');
      if (data.length > 2 * 1024 * 1024) throw new HttpError(400, 'Pictures should be under 2 MB (the format’s limit). Make it smaller and try again.');
      // The cover this browser drew from the title, for a novel without a picture of its own (lib/build.js publishes it).
      if (body.kind === 'drawn-cover') { store.saveFile(slug, 'drawn-cover.jpg', Buffer.from(cleanUpload('drawn-cover.jpg', data))); store.saveData(slug, 'drawn-cover', { of: String(body.of || '').slice(0, 500) }); return ok({ name: 'drawn-cover.jpg' }); }
      let name = body.kind === 'cover' ? 'cover' + path.extname(storedName(body.name, 'cover')) : 'images/' + storedName(body.name, 'picture');
      const clean = Buffer.from(cleanUpload(name, data));
      // Pasted pictures are all called "image.png": a different picture gets a name of its own.
      const ext = path.extname(name);
      const base = name.slice(0, -ext.length);
      for (let i = 2; body.kind !== 'cover'; i++) { await store.open(slug, name); const old = store.readFile(slug, name); if (!old || Buffer.from(old).equals(clean)) break; name = `${base}-${i}${ext}`; }
      store.saveFile(slug, name, clean);
      if (body.kind === 'cover') {
        const p = store.getProject(slug);
        p.novel.cover = name;
        if (!(p.novel.cover_alt || '').trim()) p.novel.cover_alt = `Cover of “${p.novel.title}”`; // until the author describes it
        store.saveProject(p);
      }
      return ok({ name });
    }
    if (c === 'files' && method === 'GET') {
      project(slug);
      const name = [d, ...rest].filter(Boolean).join('/');
      await store.open(slug, name);
      return file(store.readFile(slug, name), name);
    }
    // Pictures nothing in this novel uses any more (lib/unused.js): how many, and taking them out.
    if (c === 'unused-pictures' && (method === 'GET' || method === 'DELETE')) {
      project(slug);
      const found = unusedPictures(store, slug);
      if (method === 'DELETE') for (const f of found.files) store.removeFile(slug, f.name);
      return ok({ count: found.files.length, bytes: found.files.reduce((n, f) => n + f.size, 0), inHistory: found.inHistory });
    }
    // The cover maker's last choices for this novel (style, palette, colours...), kept on the desk so
    // the author can come back to them. Never published.
    if (c === 'drawn-cover' && method === 'GET') { project(slug); return ok(store.getData(slug, 'drawn-cover') || {}); }
    if (c === 'cover-design' && method === 'GET') { project(slug); return ok(store.getData(slug, 'cover-design') || {}); }
    if (c === 'cover-design' && method === 'PUT') {
      project(slug);
      const b = body || {};
      const word = (v, max = 40) => (typeof v === 'string' ? v.slice(0, max) : undefined);
      const colors = {};
      for (const k of ['bg', 'ink', 'accent', 'accent2']) if (/^#[0-9a-f]{6}$/i.test((b.colors || {})[k] || '')) colors[k] = b.colors[k];
      const design = { style: word(b.style), palette: word(b.palette), colors, seed: Number.isInteger(b.seed) ? Math.max(0, Math.min(1e6, b.seed)) : 0, subtitle: word(b.subtitle, 120), alt: word(b.alt, 1000) };
      store.saveData(slug, 'cover-design', design);
      return ok(design);
    }
    // Download as e-book: what readers see, or everything with drafts (lib/ebook.js).
    if (c === 'ebook' && method === 'GET') {
      project(slug);
      const kind = d === 'everything' ? 'everything' : 'published';
      await store.open();
      const ws = store.load();
      const proj = ws.projects.find((x) => x.project.slug === slug);
      const r = makeEbook(proj, ws.author, { kind, now });
      return { status: 200, file: { bytes: r.bytes, type: typeOf(r.name), name: r.name } };
    }
    // Proof of how this novel was written (lib/proof.js): with every kept draft, or short, for a host.
    if (c === 'proof' && method === 'GET') {
      project(slug);
      const r = await makeProof(env, slug, { now, drafts: d !== 'short' });
      return { status: 200, file: { bytes: r.bytes, type: 'application/zip', name: r.name } };
    }
    // The author's own host: its admin key, and its numbers, comments and links (lib/host-admin.js).
    if (c === 'host') {
      const p = project(slug);
      const keys = hostKeysOf(env);
      const address = (p.host && p.host.address) || '';
      let base = null;
      try { if (address) base = HostAdmin.hostBase(address); } catch {}
      const conn = () => {
        if (!base) throw new HttpError(400, 'Give your host’s address first.');
        return { address: base, key: keys.get(base) };
      };
      const self = () => {
        try { return new URL('novel.json', p.novel.address).href; } catch { throw new HttpError(400, 'Give your novel its web address first.'); }
      };
      const fetchFn = env.fetch || globalThis.fetch;
      if (!d && method === 'GET') return ok({ address, base, hasKey: Boolean(base && keys.get(base)), keyWhere: keys.where, reported: p.novel.reported || null });
      if (d === 'key' && method === 'PUT') {
        if (!base) throw new HttpError(400, 'Give your host’s address first.');
        const key = String((body && body.key) || '').trim();
        if (key && !/^[\x21-\x7e]{16,512}$/.test(key)) throw new HttpError(400, 'That doesn’t look like an admin key: it’s one long line of letters and numbers, at least 16 of them.');
        keys.set(base, key || null);
        return ok({ hasKey: Boolean(key) });
      }
      // Fees for the price editors: the host's own when it can be asked, else typical ones (lib/fees.js).
      if (d === 'fees' && method === 'GET') {
        if (!base) return ok({ source: 'typical', why: 'no-host' });
        if (!keys.get(base)) return ok({ source: 'typical', why: 'no-key' });
        try {
          const f = await HostAdmin.fees(fetchFn, conn());
          return ok(f ? { source: 'host', fees: f } : { source: 'typical', why: 'not-said' });
        } catch (err) { return ok({ source: 'typical', why: 'unreachable', message: err.message }); }
      }
      if (d === 'dashboard' && method === 'POST') return ok(await HostAdmin.dashboard(fetchFn, conn(), { novel: self(), day: body && body.day, offset: body && body.offset }));
      if (d === 'numbers' && method === 'POST') return ok(await HostAdmin.numbers(fetchFn, conn(), { novel: self(), period: body && body.period }));
      if (d === 'act' && method === 'POST') return ok(await HostAdmin.act(fetchFn, conn(), self(), body || {}));
      if (d === 'use-numbers' && method === 'POST') {
        const reported = await HostAdmin.reportedNumbers(fetchFn, conn(), self());
        p.novel.reported = reported;
        store.saveProject(p);
        return ok({ reported });
      }
    }
    // Find and replace across the whole novel: every chapter, side story and news item, drafts included.
    if (c === 'find' && method === 'POST') {
      const p = project(slug);
      const query = String(body.query || '');
      const list = readingOrder(p.entries).map((e) => ({ id: e.id, text: store.getText(slug, e.id) }));
      const r = query ? Editing.searchTexts(list, query, searchOptions(body)) : { total: 0, shown: 0, chapters: [] };
      return ok({ query, ...r, lastReplace: replaceSummary(store.getData(slug, 'last-replace')) });
    }
    if (c === 'replace' && !d && method === 'POST') {
      const p = project(slug);
      const query = String(body.query || '');
      const replacement = String(body.replacement ?? '');
      const opts = searchOptions(body);
      if (!query) throw new HttpError(400, 'Type what to find first.');
      const known = new Set(p.entries.map((e) => e.id));
      if (body.at) { // one match, where the search found it
        const id = String(body.at.id);
        if (!known.has(id)) throw new HttpError(404, 'No such chapter');
        const out = Editing.replaceOne(store.getText(slug, id), Number(body.at.start), query, replacement, opts);
        if (out === null) throw new HttpError(409, 'That text has changed since the search. Search again.');
        store.saveText(slug, id, out);
        return ok({ count: 1, chapters: 1 });
      }
      const ids = Array.isArray(body.ids) ? body.ids.map(String).filter((id) => known.has(id)) : readingOrder(p.entries).map((e) => e.id);
      const changed = [];
      let count = 0;
      const journal = store.getData(null, 'journal');
      for (const id of ids) {
        const before = store.getText(slug, id);
        const r = Editing.replaceAll(before, query, replacement, opts);
        if (!r.count) continue;
        History.keep(store, slug, id, before, { reason: 'replace', now });
        store.saveText(slug, id, r.text);
        Journal.shift(journal, `${slug}/${id}`, about(r.text).words - about(before).words); // not writing
        changed.push({ id, before, after: fingerprint(store.getText(slug, id)) });
        count += r.count;
      }
      if (journal) store.saveData(null, 'journal', journal);
      // Kept until the next "replace all", so it can be undone even after leaving the page.
      if (changed.length) store.saveData(slug, 'last-replace', { at: isoNow(now), query, replacement, ...opts, count, chapters: changed });
      return ok({ count, chapters: changed.length, lastReplace: replaceSummary(store.getData(slug, 'last-replace')) });
    }
    if (c === 'replace' && d === 'undo' && method === 'POST') {
      const p = project(slug);
      const last = store.getData(slug, 'last-replace');
      if (!last) throw new HttpError(404, 'There is no “replace all” to undo.');
      const restored = [];
      const kept = []; // changed again since (or deleted): left alone, so no later writing is lost
      const journal = store.getData(null, 'journal');
      for (const ch of last.chapters) {
        const nowText = store.getText(slug, ch.id);
        if (p.entries.some((e) => e.id === ch.id) && fingerprint(nowText) === ch.after) {
          History.keep(store, slug, ch.id, nowText, { reason: 'restore', now });
          store.saveText(slug, ch.id, ch.before);
          Journal.shift(journal, `${slug}/${ch.id}`, about(ch.before).words - about(nowText).words);
          restored.push(ch.id);
        } else kept.push(ch.id);
      }
      store.saveData(slug, 'last-replace', null);
      if (journal) store.saveData(null, 'journal', journal);
      return ok({ restored, kept });
    }
    // History: earlier versions of a chapter (lib/history.js).
    if (c === 'versions' && d && !rest[0] && method === 'GET') {
      project(slug);
      return ok({ versions: History.list(store, slug, d) });
    }
    if (c === 'versions' && d && rest[0] && method === 'GET') {
      project(slug);
      const v = History.get(store, slug, d, rest[0]);
      if (!v) throw new HttpError(404, 'That version isn’t kept any more.');
      return ok(v);
    }
    if (c === 'versions' && d && method === 'POST') { // keep the saved text now, before a big change
      const p = project(slug);
      if (!p.entries.some((e) => e.id === d)) throw new HttpError(404, 'No such chapter');
      const reason = ['replace', 'tidy', 'restore'].includes(body.reason) ? body.reason : 'restore';
      const v = History.keep(store, slug, d, store.getText(slug, d), { reason, now });
      return ok({ kept: Boolean(v), versions: History.list(store, slug, d) });
    }
    // "Preview in Serial Reader": this novel's download copy, built fresh from what is saved now (unpublished
    // changes included; drafts, chapters coming later and paid text never), even if download copies are off.
    if (c === 'preview-bundle' && method === 'POST') {
      project(slug);
      await store.open();
      const ws = store.load();
      for (const pr of ws.projects) if (pr.project.slug === slug) pr.project.copies = { ...(pr.project.copies || {}), allowed: true, bundle: true };
      const left = ws.projects.filter((x) => x.project.slug === slug).map((x) => fitPreview(x, now))[0];
      const r = await env.prepare(now, ws);
      const rep = r.built.reports.find((x) => x.slug === slug);
      const mine = (p) => p.level === 'error' && (p.slug === slug || p.where === 'Profile' || (rep && rep.folder && String(p.where).startsWith(rep.folder)));
      const errors = r.problems.filter(mine).map((p) => p.message);
      const zip = rep && rep.bundle && r.built.files.get(rep.bundle.path);
      if (!zip) throw new HttpError(400, errors[0] || 'This novel can’t be previewed yet. Check it on the Publish page.');
      return ok({ name: `${slug}.zip`, size: zip.length, data: Buffer.from(zip).toString('base64'), released: rep.released, left, problems: errors.slice(0, 5), problemCount: errors.length });
    }
    if (c === 'verify-bundle' && method === 'POST') {
      const p = project(slug);
      const author = store.getAuthor();
      const self = new URL('novel.json', p.novel.address).href;
      const zip = await env.exportFile(folderOf(self) + `${slug}.zip`);
      if (!zip) throw new HttpError(404, 'Publish first: there is no download copy yet.');
      const authorBytes = author && author.address ? await env.exportFile(folderOf(author.address) + path.posix.basename(new URL(author.address).pathname)) : null;
      const st = await env.keys.status(author);
      const r = await env.verifyBundle(zip, authorBytes ? JSON.parse(Buffer.from(authorBytes).toString('utf8')) : null, { pinned: st.publicKey ? [st.publicKey] : undefined });
      return ok({ ok: r.ok, problems: r.problems, files: r.files, size: zip.length });
    }
  }

  if ((a === 'check' || a === 'export') && method === 'POST') {
    if (a === 'export') History.beforePublish(store, now); // each chapter's text, as published, goes into its History
    const r = a === 'check' ? await env.prepare(now) : await env.publish(now);
    if (r.written) History.afterPublish(store, now);
    return ok({
      ok: r.ok, written: Boolean(r.written), outDir: env.exportDir, fullCheck: r.fullCheck,
      problems: r.problems, reports: r.built.reports, signed: r.signed, verified: r.verified, now,
      files: r.written ? [...r.built.files].map(([p, bytes]) => ({ path: p, size: bytes.length })) : undefined,
      // Locked chapters for the author's host: where they went, never with the files to upload.
      private: r.written && r.privateDir ? { dir: r.privateDir, files: [...r.built.privateFiles].map(([p, bytes]) => ({ path: p, size: bytes.length })) } : undefined,
    });
  }
  throw new HttpError(404, 'Unknown request');
}

module.exports = { handle, HttpError, mergeProject, typeOf, TYPES, cleanUpload };
