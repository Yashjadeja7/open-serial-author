#!/usr/bin/env node
'use strict';
// The author app's local server. No packages needed. Only listens on this computer (127.0.0.1).
//
//   /                     the app (public/)
//   /api/...              read and save the workspace, check, export
//   /sites/<host>/<path>  the exported files, served like a real static host (with CORS), for previewing
//
//   AUTHOR_WORKSPACE   workspace folder (default ./workspace)
//   AUTHOR_KEYS        secret key folder (default ~/.open-serial-author/keys, outside the workspace)
//   OPEN_SERIAL_SPEC   the spec repo, for the full validator (default ../Web novel)
//   PORT               default 5180
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Store, safeName, MARKER } = require('./lib/store');
const { newId } = require('./lib/ids');
const { prepare, publish } = require('./lib/publish');
const keys = require('./lib/keys');
const { verifyBundle } = require('./lib/bundle');
const { specRepo } = require('./lib/check');
const { folderOf, entryStatus } = require('./lib/build');
const md = require('./lib/vendor/serial-markdown');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 5180);
const store = new Store(process.env.AUTHOR_WORKSPACE || path.join(ROOT, 'workspace'));
const KEYS_DIR = keys.defaultKeysDir();
const EXPORT_DIR = path.join(store.dir, 'export');
const MAX_BODY = 8 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.sig': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.zip': 'application/zip', '.torrent': 'application/x-bittorrent',
};
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|svg)$/i;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function sendFile(res, file, extraHeaders = {}) {
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Not found');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...extraHeaders });
  fs.createReadStream(file).pipe(res);
}

// Wrap a CommonJS file so the browser can load it with a <script> tag as window[name].
function sendWrapped(res, file, name) {
  const src = fs.readFileSync(file, 'utf8');
  res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(`(function(){var module={exports:{}};var exports=module.exports;\n${src}\nwindow.${name}=module.exports;})();\n`);
}

// Find a file under a folder without ever leaving it.
function within(base, rel) {
  const p = path.resolve(base, '.' + path.sep + rel);
  return p === base || p.startsWith(path.resolve(base) + path.sep) ? p : null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'That file is too big (8 MB at most).')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new HttpError(400, 'Bad JSON')); }
    });
  });
}

// ---------- workspace helpers ----------

function getProjectOr404(slug) {
  if (!safeName(slug)) throw new HttpError(404, 'No such novel');
  const p = store.getProject(slug);
  if (!p) throw new HttpError(404, 'No such novel');
  return p;
}

function novelSummary(p, now) {
  const counts = { released: 0, scheduled: 0, draft: 0 };
  for (const e of p.entries) counts[entryStatus(e, now)]++;
  let self = null;
  try { self = new URL('novel.json', p.novel.address).href; } catch {}
  return { slug: p.slug, title: p.novel.title, address: p.novel.address, self, cover: p.novel.cover, created: p.created, counts, status: p.novel.status };
}

function keyStatus(author) {
  const rec = author && (author.keys || []).find((k) => k.id === author.signingKey);
  if (!rec) return { has: false, dir: KEYS_DIR };
  let present = false;
  try { present = Boolean(keys.loadKey(KEYS_DIR, rec)); } catch {}
  return { has: true, id: rec.id, publicKey: rec.public_key, example: Boolean(rec.example), present, backedUp: Boolean(rec.backedUp), dir: KEYS_DIR, file: rec.example ? null : keys.seedPath(KEYS_DIR, rec.public_key) };
}

// The browser sends the whole project; the app keeps control of ids and publishing memory.
function mergeProject(disk, incoming) {
  const out = { ...disk, novel: incoming.novel || disk.novel, copies: incoming.copies || disk.copies };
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
  out.entries = kept;
  out.publishing = disk.publishing;
  return out;
}

// Ready-made workspaces to explore: examples/workspace (the worked example) and examples/library/*.
// Each may have an about.json: { "title", "blurb" }.
function listExamples() {
  const dirs = [['worked-example', path.join(ROOT, 'examples', 'workspace')]];
  const lib = path.join(ROOT, 'examples', 'library');
  if (fs.existsSync(lib)) for (const n of fs.readdirSync(lib).sort()) dirs.push([n, path.join(lib, n)]);
  return dirs.filter(([, d]) => fs.existsSync(path.join(d, 'profile.json'))).map(([name, dir]) => {
    const about = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); } catch { return {}; } })();
    const s = new Store(dir);
    const novels = s.slugs().map((x) => s.getProject(x).novel.title);
    return { name, dir, title: about.title || s.getAuthor().name, blurb: about.blurb || '', novels };
  }).map(({ dir, ...rest }) => Object.defineProperty(rest, 'dir', { value: dir, enumerable: false }));
}

function nextNumber(p) {
  const nums = p.entries.filter((e) => e.type !== 'notice' && typeof e.number === 'number').map((e) => e.number);
  return nums.length ? Math.floor(Math.max(...nums)) + 1 : 1;
}

function storedName(name, fallback) {
  const ext = (path.extname(name || '') || '').toLowerCase();
  if (!IMAGE_EXT.test(ext)) throw new HttpError(400, 'Pictures must be PNG, JPEG, WebP, GIF, AVIF or SVG.');
  const base = path.basename(name, path.extname(name)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || fallback;
  return base + ext;
}

// ---------- routes ----------

async function api(req, res, parts) {
  const now = new Date().toISOString();
  const method = req.method;
  const body = method === 'POST' || method === 'PUT' ? await readBody(req) : null;
  const [, a, b, c, d, ...rest] = parts; // parts[0] === 'api'

  if (a === 'workspace' && method === 'GET') {
    const author = store.getAuthor();
    const novels = store.slugs().map((s) => novelSummary(store.getProject(s), now)).sort((x, y) => Date.parse(y.created) - Date.parse(x.created));
    const exported = fs.existsSync(path.join(EXPORT_DIR, MARKER));
    return sendJson(res, 200, { exists: store.exists(), dir: store.dir, exportDir: EXPORT_DIR, exported, author, novels, key: keyStatus(author), specRepo: specRepo() });
  }
  if (a === 'examples' && method === 'GET') return sendJson(res, 200, { examples: listExamples() });
  if (a === 'example' && method === 'POST') {
    if (store.exists()) throw new HttpError(409, 'You already have work here; loading an example would overwrite it.');
    const ex = listExamples().find((x) => x.name === body.name);
    if (!ex) throw new HttpError(404, 'No such example');
    fs.cpSync(ex.dir, store.dir, { recursive: true });
    fs.rmSync(path.join(store.dir, 'about.json'), { force: true });
    return sendJson(res, 200, { ok: true });
  }
  if (a === 'open-export' && method === 'POST') {
    // Show the export folder in the computer's file manager.
    if (!fs.existsSync(EXPORT_DIR)) throw new HttpError(404, 'Publish first: there are no files yet.');
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(cmd, [EXPORT_DIR], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return sendJson(res, 200, { ok: true, dir: EXPORT_DIR });
  }

  if (a === 'author' && !b && method === 'PUT') {
    const old = store.getAuthor() || {};
    const author = { ...body, keys: old.keys || [], signingKey: old.signingKey };
    store.saveAuthor(author);
    return sendJson(res, 200, author);
  }
  if (a === 'author' && b === 'avatar' && method === 'POST') {
    const name = 'avatar' + path.extname(storedName(body.name, 'avatar'));
    store.saveAuthorFile(name, Buffer.from(body.data, 'base64'));
    const author = store.getAuthor() || {};
    author.avatar = name;
    store.saveAuthor(author);
    return sendJson(res, 200, { avatar: name });
  }
  if (a === 'profile-files' && method === 'GET') return sendFile(res, within(path.join(store.dir, 'profile-files'), b || ''));

  if (a === 'keys' && b === 'new' && method === 'POST') {
    const author = store.getAuthor() || {};
    const made = keys.createKey(KEYS_DIR, store.dir);
    author.keys = author.keys || [];
    const id = newId(author.keys.length ? 'key' : 'main', author.keys.map((k) => k.id));
    // A new key replaces the public example key straight away (that one must never sign real work).
    for (const k of author.keys) if (k.example && !k.revoked) k.revoked = now.replace(/\.\d+Z$/, 'Z');
    author.keys.push({ id, public_key: made.publicKey, created: now.replace(/\.\d+Z$/, 'Z') });
    author.signingKey = id;
    store.saveAuthor(author);
    return sendJson(res, 200, keyStatus(author));
  }
  if (a === 'keys' && b === 'backup' && method === 'POST') {
    const author = store.getAuthor();
    const st = keyStatus(author);
    if (!st.present || st.example) throw new HttpError(404, 'There is no seal to back up yet.');
    const text = [
      'MY AUTHOR SEAL - BACKUP (Open Serial)',
      'Keep this file private and safe. Never upload it or share it: anyone who has it can seal stories as you.',
      'To use it on a new computer: open the author app, go to My profile, "Moving to a new computer?", and paste this whole file.',
      '',
      `Public key: ${st.publicKey}`,
      `Secret seed: ${keys.backupText(KEYS_DIR, st.publicKey)}`,
      '',
    ].join('\n');
    return sendJson(res, 200, { filename: `my-author-seal-backup.txt`, text });
  }
  if (a === 'keys' && b === 'backed-up' && method === 'POST') {
    const author = store.getAuthor();
    const rec = (author.keys || []).find((k) => k.id === author.signingKey);
    if (rec) rec.backedUp = true;
    store.saveAuthor(author);
    return sendJson(res, 200, keyStatus(author));
  }
  if (a === 'keys' && b === 'import' && method === 'POST') {
    const author = store.getAuthor() || {};
    const seed = /secret seed:\s*([0-9a-fA-F]{64})/i.exec(body.seed || '')?.[1] || (body.seed || '').trim();
    let made;
    try { made = keys.importKey(KEYS_DIR, seed, store.dir); } catch (e) { throw new HttpError(400, 'That doesn’t look like a key backup (it should contain 64 letters and digits).'); }
    author.keys = author.keys || [];
    let rec = author.keys.find((k) => k.public_key === made.publicKey);
    if (!rec) {
      rec = { id: newId('main', author.keys.map((k) => k.id)), public_key: made.publicKey, created: now.replace(/\.\d+Z$/, 'Z') };
      author.keys.push(rec);
    }
    rec.backedUp = true;
    author.signingKey = rec.id;
    store.saveAuthor(author);
    return sendJson(res, 200, keyStatus(author));
  }

  if (a === 'novels' && !b && method === 'POST') {
    if (!(body.title || '').trim()) throw new HttpError(400, 'Give your novel a title.');
    const p = store.createProject({ title: body.title.trim(), address: body.address });
    return sendJson(res, 200, p);
  }
  if (a === 'novels' && b) {
    const slug = b;
    if (!c && method === 'GET') {
      const p = getProjectOr404(slug);
      const texts = store.texts(slug);
      const words = Object.fromEntries(p.entries.map((e) => [e.id, texts.has(e.id) ? md.stats(texts.get(e.id)).words : 0]));
      return sendJson(res, 200, { project: p, words, images: [...store.files(slug).keys()].filter((f) => f.startsWith('images/')), now });
    }
    if (!c && method === 'PUT') {
      const merged = mergeProject(getProjectOr404(slug), body);
      store.saveProject(merged);
      return sendJson(res, 200, merged);
    }
    if (c === 'entries' && method === 'POST') {
      const p = getProjectOr404(slug);
      const type = ['chapter', 'extra', 'notice'].includes(body.type) ? body.type : 'chapter';
      const title = (body.title || '').trim() || (type === 'notice' ? 'News' : type === 'extra' ? 'Side story' : `Chapter ${nextNumber(p)}`);
      const id = newId(title, [...p.entries.map((e) => e.id), ...(p.retiredIds || [])], type === 'notice' ? 'notice' : 'chapter');
      const e = { id, type, title, published: null, access: 'free' };
      if (type === 'chapter') e.number = nextNumber(p);
      if (type === 'extra') { e.number = Math.max(0, nextNumber(p) - 1) + 0.5; e.label = 'Side Story'; }
      const lastVol = [...p.entries].reverse().find((x) => x.volume);
      if (type !== 'notice' && lastVol) e.volume = lastVol.volume;
      p.entries.push(e);
      store.saveProject(p);
      store.saveText(slug, id, '');
      return sendJson(res, 200, e);
    }
    if (c === 'texts' && d && method === 'GET') { getProjectOr404(slug); return sendJson(res, 200, { text: store.getText(slug, d) }); }
    if (c === 'texts' && d && method === 'PUT') {
      const p = getProjectOr404(slug);
      if (!p.entries.some((e) => e.id === d)) throw new HttpError(404, 'No such chapter');
      store.saveText(slug, d, String(body.text || ''));
      return sendJson(res, 200, { ok: true, words: md.stats(String(body.text || '')).words });
    }
    if (c === 'files' && method === 'POST') {
      getProjectOr404(slug);
      const data = Buffer.from(body.data || '', 'base64');
      if (data.length > 2 * 1024 * 1024) throw new HttpError(400, 'Pictures should be under 2 MB (the format’s limit). Make it smaller and try again.');
      const name = body.kind === 'cover' ? 'cover' + path.extname(storedName(body.name, 'cover')) : 'images/' + storedName(body.name, 'picture');
      store.saveFile(slug, name, data);
      if (body.kind === 'cover') {
        const p = store.getProject(slug);
        p.novel.cover = name;
        store.saveProject(p);
      }
      return sendJson(res, 200, { name });
    }
    if (c === 'files' && method === 'GET') {
      getProjectOr404(slug);
      return sendFile(res, store.filePath(slug, [d, ...rest].filter(Boolean).join('/')));
    }
    if (c === 'verify-bundle' && method === 'POST') {
      const p = getProjectOr404(slug);
      const author = store.getAuthor();
      const self = new URL('novel.json', p.novel.address).href;
      const zipPath = path.join(EXPORT_DIR, ...folderOf(self).split('/'), `${slug}.zip`);
      const authorPath = author && author.address ? path.join(EXPORT_DIR, ...folderOf(author.address).split('/'), path.posix.basename(new URL(author.address).pathname)) : null;
      if (!fs.existsSync(zipPath)) throw new HttpError(404, 'Export first: there is no bundle yet.');
      const authorJson = authorPath && fs.existsSync(authorPath) ? JSON.parse(fs.readFileSync(authorPath, 'utf8')) : null;
      const st = keyStatus(author);
      const r = verifyBundle(fs.readFileSync(zipPath), authorJson, { pinned: st.publicKey ? [st.publicKey] : undefined });
      return sendJson(res, 200, { ok: r.ok, problems: r.problems, files: r.files, size: fs.statSync(zipPath).size, path: zipPath });
    }
  }

  if ((a === 'check' || a === 'export') && method === 'POST') {
    const r = a === 'check' ? prepare(store, { now, keysDir: KEYS_DIR }) : publish(store, { now, keysDir: KEYS_DIR, outDir: EXPORT_DIR });
    return sendJson(res, 200, {
      ok: r.ok, written: Boolean(r.written), outDir: r.outDir || EXPORT_DIR, fullCheck: r.fullCheck,
      problems: r.problems, reports: r.built.reports, signed: r.signed, verified: r.verified, now,
    });
  }
  throw new HttpError(404, 'Unknown request');
}

const server = http.createServer(async (req, res) => {
  try {
    // Only answer pages opened on this computer by this app (stops other websites using the API).
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) throw new HttpError(403, 'Forbidden');
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    const parts = pathname.split('/').filter(Boolean);

    if (parts[0] === 'api') {
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) throw new HttpError(403, 'Forbidden');
        if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON');
      }
      return await api(req, res, parts);
    }
    if (parts[0] === 'sites') {
      // A pretend static host: the exported files, with the headers the spec asks for (core 13.1).
      const site = parts[1] || '';
      let file = within(EXPORT_DIR, path.join(site, ...parts.slice(2)));
      if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!file || parts.slice(1).some((x) => x.startsWith('.'))) throw new HttpError(404, 'Not found');
      return sendFile(res, file, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag, Last-Modified, Retry-After' });
    }
    if (pathname === '/lib/serial-markdown.js') return sendWrapped(res, path.join(ROOT, 'lib', 'vendor', 'serial-markdown.js'), 'SerialMarkdown');
    if (pathname === '/lib/offers.js') return sendWrapped(res, path.join(ROOT, 'lib', 'vendor', 'offers.js'), 'Offers');
    if (pathname === '/lib/money.js') return sendFile(res, path.join(ROOT, 'lib', 'money.js'));
    return sendFile(res, within(path.join(ROOT, 'public'), pathname === '/' ? 'index.html' : pathname.slice(1)));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? `Something went wrong: ${e.message}` : e.message });
    else res.end();
  }
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Open Serial author app: http://localhost:${PORT}/`);
    console.log(`Workspace:   ${store.dir}`);
    console.log(`Secret keys: ${KEYS_DIR}`);
    console.log(specRepo() ? `Full check:  using the validator in ${specRepo()}` : 'Full check:  spec repo not found (set OPEN_SERIAL_SPEC); using the basic rules only');
  });
}

module.exports = { server, mergeProject };
