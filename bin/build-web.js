#!/usr/bin/env node
'use strict';
// Makes the web version: a folder of plain files that runs entirely in a browser (for GitHub Pages).
//
//   node bin/build-web.js [--out dist-web]
//
// What goes in:
//   index.html, app.js, style.css   the same interface as the local version (from public/)
//   lib/*.js                         the text, money and offers helpers the page uses
//   engine.js                        the app's engine (lib/*.js) wrapped so a browser can load it,
//                                    with small stand-ins for Node's built-ins (lib/browser/shims.js)
//   boot.js                          runs the engine in the page, in place of the local server
//   examples.json                    the example authors, to explore
// No packages: this script is the whole "bundler".
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const DEFAULT_OUT = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : path.join(ROOT, 'dist-web');
const BUILTINS = ['path', 'crypto', 'zlib', 'fs', 'os'];
const ENTRIES = ['lib/api.js', 'lib/browser/env.js'];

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

// Wrap a CommonJS file for a <script> tag, as the local server does.
const wrapped = (file, name) => `(function(){var module={exports:{}};var exports=module.exports;\n${fs.readFileSync(path.join(ROOT, file), 'utf8')}\nwindow.${name}=module.exports;})();\n`;

function main(OUT = DEFAULT_OUT) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'lib'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'public'))) fs.copyFileSync(path.join(ROOT, 'public', f), path.join(OUT, f));
  const html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
  if (!html.includes('<script src="app.js"></script>')) throw new Error('index.html changed: update build-web.js');
  fs.writeFileSync(path.join(OUT, 'index.html'), html.replace('<script src="app.js"></script>', '<script src="engine.js"></script>\n<script src="boot.js"></script>\n<script src="app.js"></script>'));
  fs.writeFileSync(path.join(OUT, 'lib', 'serial-markdown.js'), wrapped('lib/vendor/serial-markdown.js', 'SerialMarkdown'));
  fs.writeFileSync(path.join(OUT, 'lib', 'offers.js'), wrapped('lib/vendor/offers.js', 'Offers'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'money.js'), path.join(OUT, 'lib', 'money.js'));
  fs.writeFileSync(path.join(OUT, 'engine.js'), engine());
  fs.copyFileSync(path.join(ROOT, 'lib', 'browser', 'boot.js'), path.join(OUT, 'boot.js'));
  fs.writeFileSync(path.join(OUT, 'examples.json'), JSON.stringify(examples()));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  return OUT;
}

if (require.main === module) console.log(`Web version written to ${main()}`);
module.exports = { main, engine, examples, collect };
