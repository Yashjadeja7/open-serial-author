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
//   PORT               default 5180
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Store, MARKER } = require('./lib/store');
const { prepare, publish } = require('./lib/publish');
const keys = require('./lib/keys');
const { verifyBundle } = require('./lib/bundle');
const { specRepo } = require('./lib/check');
const { handle, HttpError, mergeProject, typeOf } = require('./lib/api');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 5180);
const store = new Store(process.env.AUTHOR_WORKSPACE || path.join(ROOT, 'workspace'));
const KEYS_DIR = keys.defaultKeysDir();
const EXPORT_DIR = path.join(store.dir, 'export');
const MAX_BODY = 8 * 1024 * 1024;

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
    return { name, title: about.title || s.getAuthor().name, blurb: about.blurb || '', novels: s.slugs().map((x) => s.getProject(x).novel.title) };
  });
}

// This computer: files in the workspace folder, the secret seal in the user's home folder.
const env = {
  mode: 'local',
  store,
  exportDir: EXPORT_DIR,
  specRepo: specRepo(),
  exported: () => fs.existsSync(path.join(EXPORT_DIR, MARKER)),
  examples: listExamples,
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
  prepare: (now) => prepare(store, { now, keysDir: KEYS_DIR }),
  publish: (now) => publish(store, { now, keysDir: KEYS_DIR, outDir: EXPORT_DIR }),
  exportFile: (rel) => readIf(within(EXPORT_DIR, rel)),
  verifyBundle,
  openExport() {
    // Show the export folder in the computer's file manager.
    if (!fs.existsSync(EXPORT_DIR)) throw new HttpError(404, 'Publish first: there are no files yet.');
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(cmd, [EXPORT_DIR], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return { ok: true, dir: EXPORT_DIR };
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
// Wrap a CommonJS file so the browser can load it with a <script> tag as window[name].
function sendWrapped(res, file, name) {
  const src = fs.readFileSync(file, 'utf8');
  sendBytes(res, `(function(){var module={exports:{}};var exports=module.exports;\n${src}\nwindow.${name}=module.exports;})();\n`, 'text/javascript; charset=utf-8');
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
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : null;
      const r = await handle(env, { method: req.method, parts: parts.slice(1), body });
      return r.file ? sendBytes(res, r.file.bytes, r.file.type) : sendJson(res, r.status, r.json);
    }
    if (parts[0] === 'sites') {
      // A pretend static host: the exported files, with the headers the spec asks for (core 13.1).
      let file = within(EXPORT_DIR, path.join(...parts.slice(1)));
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
    console.log(env.specRepo ? `Full check:  using the validator in ${env.specRepo}` : 'Full check:  spec repo not found (set OPEN_SERIAL_SPEC); using the basic rules only');
  });
}

module.exports = { server, mergeProject, env };
