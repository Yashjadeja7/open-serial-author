#!/usr/bin/env node
'use strict';
// The author app's local server. No packages needed. Only listens on this computer (127.0.0.1).
//
//   /                     the app (public/)
//   /api/...              read and save the workspace, check, publish (the logic is in lib/api.js)
//   /sites/<host>/<path>  the exported files, served like a real static host (with CORS), for previewing
//
//   AUTHOR_WORKSPACE   workspace folder (default ./workspace)
//   AUTHOR_KEYS        secret key folder (default ~/.open-serial-author/keys, outside the workspace)
//   OPEN_SERIAL_SPEC   the spec repo, for the full validator (default ../Web novel)
//   CLUBS_URL          the club service novels can be listed at (default: the public one)
//   BRIDGE_URL         a bridge to Mastodon, to let people follow novels from there (default: none)
//   READER_APP_URL     the Serial Reader app for "Preview in Serial Reader" (default: the public one)
//   PORT               default 5180
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { describeExample } = require('./lib/examples');
const { Store, MARKER } = require('./lib/store');
const { prepare, publish } = require('./lib/publish');
const keys = require('./lib/keys');
const { verifyBundle } = require('./lib/bundle');
const { specRepo } = require('./lib/check');
const { handle, HttpError, mergeProject, typeOf } = require('./lib/api');
const DeskCopy = require('./lib/desk-copy');
const { PAGE_LIBS, wrapForPage } = require('./lib/page-libs');
const { readerAppUrl } = require('./lib/reader-link');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 5180);
const store = new Store(process.env.AUTHOR_WORKSPACE || path.join(ROOT, 'workspace'));
const KEYS_DIR = keys.defaultKeysDir();
const EXPORT_DIR = path.join(store.dir, 'export');
const PRIVATE_DIR = path.join(store.dir, 'private'); // locked chapters for the author's host (never uploaded)
const MAX_BODY = 8 * 1024 * 1024;
const MAX_IMPORT_BODY = 42 * 1024 * 1024; // a 30 MB manuscript, sent as base64

// Find a file under a folder without ever leaving it.
function within(base, rel) {
  const p = path.resolve(base, '.' + path.sep + rel);
  return p === base || p.startsWith(path.resolve(base) + path.sep) ? p : null;
}
const readIf = (p) => (p && fs.existsSync(p) && fs.statSync(p).isFile() ? fs.readFileSync(p) : null);

// Ready-made workspaces to explore: examples/workspace (the worked example) and examples/library/*.
// Each may have an about.json: { "title", "blurb" }.
function exampleDirs() {
  const dirs = [['worked-example', path.join(ROOT, 'examples', 'workspace')]];
  const lib = path.join(ROOT, 'examples', 'library');
  if (fs.existsSync(lib)) for (const n of fs.readdirSync(lib).sort()) dirs.push([n, path.join(lib, n)]);
  return dirs.filter(([, d]) => fs.existsSync(path.join(d, 'profile.json')));
}
function listExamples() {
  return exampleDirs().map(([name, dir]) => {
    const about = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); } catch { return {}; } })();
    const s = new Store(dir);
    return describeExample(name, about, s.getAuthor(), s.slugs().map((x) => ({ project: s.getProject(x), text: (id) => s.getText(x, id) })));
  });
}
function exampleCover(name, slug) {
  const found = exampleDirs().find(([n]) => n === name);
  const s = found && new Store(found[1]);
  const p = s && s.slugs().includes(slug) && s.getProject(slug);
  return p && p.novel.cover ? { name: p.novel.cover, bytes: s.files(slug).get(p.novel.cover) } : null;
}

// This computer: files in the workspace folder, the secret seal in the user's home folder.
const env = {
  mode: 'local',
  store,
  readerAppUrl: readerAppUrl(process.env.READER_APP_URL),
  clubsUrl: process.env.CLUBS_URL,
  bridgeUrl: process.env.BRIDGE_URL,
  exportDir: EXPORT_DIR,
  privateDir: PRIVATE_DIR,
  specRepo: specRepo(),
  exported: () => fs.existsSync(path.join(EXPORT_DIR, MARKER)),
  fetch: (...a) => fetch(...a), // to the author's own host only
  hostKeys: keys.hostKeys(KEYS_DIR),
  examples: listExamples,
  exampleCover,
  loadExample(name) {
    const [, dir] = exampleDirs().find(([n]) => n === name);
    fs.cpSync(dir, store.dir, { recursive: true });
    fs.rmSync(path.join(store.dir, 'about.json'), { force: true });
  },
  keys: {
    status(author) {
      const rec = author && (author.keys || []).find((k) => k.id === author.signingKey);
      if (!rec) return { has: false, dir: KEYS_DIR };
      let present = false;
      try { present = Boolean(keys.loadKey(KEYS_DIR, rec)); } catch {}
      return { has: true, id: rec.id, publicKey: rec.public_key, example: Boolean(rec.example), present, backedUp: Boolean(rec.backedUp), dir: KEYS_DIR, file: rec.example ? null : keys.seedPath(KEYS_DIR, rec.public_key) };
    },
    create: () => keys.createKey(KEYS_DIR, store.dir),
    backupSeed: (publicKey) => keys.backupText(KEYS_DIR, publicKey),
    import: (seed) => keys.importKey(KEYS_DIR, seed, store.dir),
  },
  prepare: (now, workspace) => prepare(store, { now, keysDir: KEYS_DIR, workspace, readerApp: env.readerAppUrl }),
  publish: (now) => publish(store, { now, keysDir: KEYS_DIR, outDir: EXPORT_DIR, privateDir: PRIVATE_DIR, readerApp: env.readerAppUrl }),
  exportFile: (rel) => readIf(within(EXPORT_DIR, rel)),
  verifyBundle,
  // Show the export folder (or the locked chapters' folder) in the computer's file manager.
  openExport(which) {
    const dir = which === 'private' ? PRIVATE_DIR : EXPORT_DIR;
    if (!fs.existsSync(dir)) throw new HttpError(404, 'Publish first: there are no files yet.');
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return { ok: true, dir };
  },
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
function sendBytes(res, bytes, type, extraHeaders = {}) {
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...extraHeaders });
  res.end(bytes);
}
function sendFile(res, file, extraHeaders = {}) {
  const bytes = readIf(file);
  if (!bytes) throw new HttpError(404, 'Not found');
  sendBytes(res, bytes, typeOf(file), extraHeaders);
}
const asJson = (bytes) => { try { return bytes.length ? JSON.parse(bytes.toString('utf8')) : {}; } catch { throw new HttpError(400, 'Bad JSON'); } };
function readBody(req, max, said) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new HttpError(413, `That file is too big (${said} at most).`)); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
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
        // Another website's page can't send either of these without asking first, and this server never says yes.
        if (!(parts[1] === 'desk-copy' ? /^application\/zip$/ : /^application\/json/).test(req.headers['content-type'] || '')) throw new HttpError(415, parts[1] === 'desk-copy' ? 'Send a ZIP' : 'Send JSON');
      }
      let body = null;
      if (req.method === 'POST' || req.method === 'PUT') {
        if (parts[1] === 'desk-copy') body = { bytes: await readBody(req, DeskCopy.MAX_BYTES, '2 GB'), choices: asJson(Buffer.from(url.searchParams.get('choices') || '')) };
        else { const max = parts[1] === 'import' && parts[2] === 'read' ? MAX_IMPORT_BODY : MAX_BODY; body = asJson(await readBody(req, max, `${Math.round(max / 1048576 / 1.4)} MB`)); }
      }
      const r = await handle(env, { method: req.method, parts: parts.slice(1), body });
      if (r.file) return sendBytes(res, r.file.bytes, r.file.type, r.file.name ? { 'Content-Disposition': `attachment; filename="${r.file.name.replace(/[^\w.-]/g, '_')}"` } : {});
      return sendJson(res, r.status, r.json);
    }
    if (parts[0] === 'sites') {
      // A pretend static host: the exported files, with the headers the spec asks for (core 13.1).
      let file = within(EXPORT_DIR, path.join(...parts.slice(1)));
      if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!file || parts.slice(1).some((x) => x.startsWith('.'))) throw new HttpError(404, 'Not found');
      return sendFile(res, file, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag, Last-Modified, Retry-After' });
    }
    const lib = PAGE_LIBS.find(([url]) => pathname === `/${url}`);
    if (lib) return sendBytes(res, wrapForPage(fs.readFileSync(path.join(ROOT, lib[1]), 'utf8'), lib[2]), 'text/javascript; charset=utf-8');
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
    console.log(`Reader app:  ${env.readerAppUrl}`);
    console.log(env.specRepo ? `Full check:  using the validator in ${env.specRepo}` : 'Full check:  spec repo not found (set OPEN_SERIAL_SPEC); using the basic rules only');
  });
}

module.exports = { server, mergeProject, env };
