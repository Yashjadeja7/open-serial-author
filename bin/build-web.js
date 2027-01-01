#!/usr/bin/env node
'use strict';
// Makes the web version: a folder of plain files that runs entirely in a browser, on any static host,
// at a domain's root or under a sub-path (every address inside is relative).
//
//   node bin/build-web.js [--out dist-web]          READER_APP_URL=… sets the Serial Reader address
//                                                   ACCOUNTS_URL=… turns on sign-in (needs APP_URL too)
//
// What goes in:
//   index.html, app.js, style.css…   the same interface as the local version (from public/), with its
//                                    fonts/ and the front page's pictures (welcome/)
//   lib/*.js                         the shared helpers the page uses (lib/page-libs.js lists them)
//   engine.js                        the app's engine (lib/*.js) wrapped so a browser can load it,
//                                    with small stand-ins for Node's built-ins (lib/browser/shims.js)
//   boot.js                          runs the engine in the page, in place of the local server
//   examples.json                    the example authors, to explore
//   config.json                      settings read when the app starts; edit it after uploading to change
//                                    them: { "readerAppUrl": the Serial Reader app to connect to,
//                                    "accountUrl": the account service, or null for a desk without sign-in }
//   openserial-client.json           says who this app is, so people can sign in to it (readers §6). Written
//                                    only when the address is known: APP_URL, or what Vercel and Netlify say
//   _headers                         the security headers, for Netlify and Cloudflare Pages
// No packages: this script is the whole "bundler".
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { PAGE_LIBS, wrapForPage } = require('../lib/page-libs');
const { readerAppUrl } = require('../lib/reader-link');
const { clubsUrl } = require('../lib/clubs');
const { bridgeUrl } = require('../lib/bridge');
const { appAddress, accountsUrl, clientInfo, CLIENT_FILE } = require('../lib/sign-in');
const { META_CSP, headersFile } = require('../lib/web-headers');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const DEFAULT_OUT = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : path.join(ROOT, 'dist-web');
const BUILTINS = ['path', 'crypto', 'zlib', 'fs', 'os'];
// Whatever boot.js asks for, with everything that needs in turn.
const ENTRIES = [...fs.readFileSync(path.join(ROOT, 'lib/browser/boot.js'), 'utf8').matchAll(/OSA\.require\('([^']+)'\)/g)].map((m) => m[1]);

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

// Find every module the entries need, following require('./...') calls.
function collect(entry, seen = new Map()) {
  if (seen.has(entry)) return seen;
  const src = fs.readFileSync(path.join(ROOT, entry), 'utf8');
  seen.set(entry, src);
  for (const m of src.matchAll(/require\('([^']+)'\)/g)) {
    const spec = m[1];
    if (BUILTINS.includes(spec)) continue;
    if (!spec.startsWith('.')) throw new Error(`${entry} needs "${spec}", which the web version doesn't have`);
    let p = path.posix.normalize(path.posix.join(path.posix.dirname(entry), spec));
    if (!p.endsWith('.js')) p += '.js';
    collect(p, seen);
  }
  return seen;
}

function engine() {
  const modules = new Map([['lib/browser/shims.js', fs.readFileSync(path.join(ROOT, 'lib/browser/shims.js'), 'utf8')]]);
  for (const e of ENTRIES) collect(e, modules);
  const defs = [...modules].map(([id, src]) => {
    // shims.js defines Buffer itself; everything else gets the stand-in Buffer, process and file names.
    const params = id === 'lib/browser/shims.js' ? 'module, exports, require' : 'module, exports, require, Buffer, process, __dirname, __filename';
    return `defs[${JSON.stringify(id)}] = function (${params}) {\n${src}\n};`;
  });
  return `// The Open Serial writing desk's engine, for the web version. Made by bin/build-web.js; don't edit.
// Each file below is one of the app's own modules (lib/), unchanged, wrapped so a browser can load it.
(function (global) {
  'use strict';
  const defs = {};
${defs.join('\n')}
  const BUILTINS = ${JSON.stringify(BUILTINS)};
  const cache = {};
  const process = { env: {}, platform: 'browser' };
  const norm = (p) => { const out = []; for (const s of p.split('/')) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); } return out.join('/'); };
  let shims = null;
  function load(id) {
    if (cache[id]) return cache[id].exports;
    if (!defs[id]) throw new Error('Missing module ' + id);
    const module = { exports: {} };
    cache[id] = module;
    const dir = id.slice(0, id.lastIndexOf('/'));
    const require = (spec) => {
      if (BUILTINS.includes(spec)) return shims[spec];
      let p = norm(dir + '/' + spec);
      if (!p.endsWith('.js')) p += '.js';
      return load(p);
    };
    defs[id](module, module.exports, require, shims && shims.Buffer, process, '/' + dir, '/' + id);
    return module.exports;
  }
  shims = load('lib/browser/shims.js');
  global.Buffer = global.Buffer || shims.Buffer;
  global.OSA = { require: load };
})(typeof self !== 'undefined' ? self : globalThis);
`;
}

// The example authors, packed into one file: text files as text, pictures as base64.
function examples() {
  const dirs = [['worked-example', path.join(ROOT, 'examples', 'workspace')]];
  const lib = path.join(ROOT, 'examples', 'library');
  for (const n of fs.readdirSync(lib).sort()) dirs.push([n, path.join(lib, n)]);
  return dirs.map(([name, dir]) => {
    const files = {};
    const walk = (d) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) { walk(p); continue; }
        const r = path.relative(dir, p).split(path.sep).join('/');
        if (r === 'about.json' || r.startsWith('export/')) continue;
        const b = fs.readFileSync(p);
        files[r] = /\.(json|md)$/.test(r) ? { t: b.toString('utf8') } : { b: b.toString('base64') };
      }
    };
    walk(dir);
    const about = fs.existsSync(path.join(dir, 'about.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')) : {};
    const author = JSON.parse(files['profile.json'].t);
    const novels = Object.entries(files).filter(([k]) => /^novels\/[^/]+\/project\.json$/.test(k)).map(([, v]) => JSON.parse(v.t).novel.title);
    return { name, title: about.title || author.name, blurb: about.blurb || '', novels, files };
  });
}

// Every file in a folder, as [relative path, bytes], in a fixed order.
function filesIn(dir, prefix = '') {
  return fs.readdirSync(dir).sort().flatMap((f) => {
    const p = path.join(dir, f);
    return fs.statSync(p).isDirectory() ? filesIn(p, `${prefix}${f}/`) : [[prefix + f, fs.readFileSync(p)]];
  });
}

function main(OUT = DEFAULT_OUT, { readerApp = process.env.READER_APP_URL, app = appAddress(process.env), accounts = process.env.ACCOUNTS_URL } = {}) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'lib'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true });
  for (const [url, file, name] of PAGE_LIBS) fs.writeFileSync(path.join(OUT, url), wrapForPage(fs.readFileSync(path.join(ROOT, file), 'utf8'), name));
  fs.writeFileSync(path.join(OUT, 'engine.js'), engine());
  fs.copyFileSync(path.join(ROOT, 'lib', 'browser', 'boot.js'), path.join(OUT, 'boot.js'));
  fs.writeFileSync(path.join(OUT, 'examples.json'), JSON.stringify(examples()));

  // A fingerprint of everything the page loads. index.html asks for "app.js?v=<it>", so after an update
  // no browser or host cache can mix the new page with old scripts.
  const version = crypto.createHash('sha256').update(filesIn(OUT).map(([p, b]) => `${p}:${crypto.createHash('sha256').update(b).digest('hex')}`).join('\n')).digest('hex').slice(0, 12);
  let html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
  if (!html.includes('<script src="app.js"></script>') || !html.includes('<meta charset="utf-8">')) throw new Error('index.html changed: update build-web.js');
  html = html
    .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${META_CSP}">`)
    .replace('<script src="app.js"></script>', '<script src="engine.js"></script>\n<script src="boot.js"></script>\n<script src="app.js"></script>')
    .replace(/(<script src="|<link rel="stylesheet" href=")([^"?#:]+)"/g, `$1$2?v=${version}"`);
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  fs.writeFileSync(path.join(OUT, 'config.json'), JSON.stringify({ readerAppUrl: readerAppUrl(readerApp), clubsUrl: clubsUrl(process.env.CLUBS_URL), ...(bridgeUrl(process.env.BRIDGE_URL) ? { bridgeUrl: bridgeUrl(process.env.BRIDGE_URL) } : {}), accountUrl: accountsUrl(accounts), version }, null, 2) + '\n');
  if (app) fs.writeFileSync(path.join(OUT, CLIENT_FILE), JSON.stringify(clientInfo(app), null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, '_headers'), headersFile());
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  return OUT;
}

if (require.main === module) console.log(`Web version written to ${main()}`);
module.exports = { main, engine, examples, collect };
