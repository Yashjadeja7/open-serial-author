#!/usr/bin/env node
'use strict';
// Try the web version on this computer, served the way GitHub Pages serves it:
//   node bin/build-web.js && node bin/serve-web.js     ->  http://localhost:5190/open-serial-author/
const http = require('http');
const fs = require('fs');
const path = require('path');
const { typeOf } = require('../lib/api');

const DIR = path.join(__dirname, '..', 'dist-web');
const BASE = '/open-serial-author/';
const PORT = Number(process.env.PORT || 5190);

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === BASE.slice(0, -1)) { res.writeHead(302, { Location: BASE }); return res.end(); }
  if (!url.pathname.startsWith(BASE)) { res.writeHead(404); return res.end('Not found'); }
  let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(DIR, rel);
  if (!file.startsWith(DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': typeOf(file), 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`Web version: http://localhost:${PORT}${BASE}`));
