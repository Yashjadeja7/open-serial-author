#!/usr/bin/env node
'use strict';
// A tiny web server for the web version (dist-web/, made by bin/build-web.js), with the same security
// headers as every other host (lib/web-headers.js). For trying it on this computer, and for the Docker
// image. No packages.
//
//   node bin/serve-web.js [--base /open-serial-author/] [--port 5190] [--host 127.0.0.1] [--dir dist-web]
//
//   --base   serve under a sub-path, as GitHub Pages does (default: the root, "/")
//   Also from the environment: PORT, HOST, WEB_BASE, and READER_APP_URL, which (when set) replaces the
//   Serial Reader address in config.json without rebuilding.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { typeOf } = require('../lib/api');
const { HEADERS } = require('../lib/web-headers');
const { readerAppUrl } = require('../lib/reader-link');

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const TEXT = 'text/plain; charset=utf-8';

// "/", "open-serial-author", "/a/b/" -> "/", "/open-serial-author/", "/a/b/"
const cleanBase = (base) => `/${String(base || '/').replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');

function createServer({ dir = path.join(__dirname, '..', 'dist-web'), base = '/', readerApp = process.env.READER_APP_URL } = {}) {
  const DIR = path.resolve(dir);
  const BASE = cleanBase(base);
  const respond = (res, status, type, body) => {
    res.writeHead(status, { ...Object.fromEntries(HEADERS), 'Content-Type': type });
    res.end(body);
  };
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === BASE.slice(0, -1)) { res.writeHead(302, { ...Object.fromEntries(HEADERS), Location: BASE }); return res.end(); }
    if (!url.pathname.startsWith(BASE)) return respond(res, 404, TEXT, 'Not found');
    let rel;
    try { rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html'; } catch { return respond(res, 400, TEXT, 'Bad address'); }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(DIR, rel);
    if (!file.startsWith(DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return respond(res, 404, TEXT, 'Not found');
    if (rel === 'config.json' && readerApp) {
      const config = { ...JSON.parse(fs.readFileSync(file, 'utf8')), readerAppUrl: readerAppUrl(readerApp) };
      return respond(res, 200, typeOf(file), JSON.stringify(config, null, 2) + '\n');
    }
    if (req.method === 'HEAD') return respond(res, 200, typeOf(file), '');
    res.writeHead(200, { ...Object.fromEntries(HEADERS), 'Content-Type': typeOf(file) });
    fs.createReadStream(file).pipe(res);
  });
}

if (require.main === module) {
  const base = cleanBase(arg('--base', process.env.WEB_BASE || '/'));
  const port = Number(arg('--port', process.env.PORT || 5190));
  const host = arg('--host', process.env.HOST || '127.0.0.1');
  createServer({ dir: arg('--dir', undefined), base }).listen(port, host, () => console.log(`Web version: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}${base}`));
}
module.exports = { createServer, cleanBase };
