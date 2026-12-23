'use strict';
// Hosting the web version anywhere: one header policy (lib/web-headers.js), written out for every kind of
// host, and a build that works at a domain's root or under a sub-path without being rebuilt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { main: buildWeb } = require('../bin/build-web');
const { createServer, cleanBase } = require('../bin/serve-web');
const { CSP, META_CSP, HEADERS, headersFile } = require('../lib/web-headers');
const { DEFAULT_READER_APP_URL } = require('../lib/reader-link');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BUILD = 'node bin/build-web.js --out dist-web';

let built;
const out = () => (built ||= buildWeb(fs.mkdtempSync(path.join(os.tmpdir(), 'osa-host-')), { readerApp: '' }));

test('the header policy is complete and never cuts the link to the reader window', () => {
  const names = HEADERS.map(([k]) => k);
  for (const k of ['Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy', 'Cache-Control']) assert.ok(names.includes(k), k);
  assert.ok(!names.some((k) => /Cross-Origin-Opener-Policy/i.test(k)), 'COOP would break “Preview in Serial Reader”');
  assert.match(CSP, /script-src 'self';/);
  assert.match(CSP, /frame-ancestors 'none'/);
  assert.doesNotMatch(CSP, /unsafe-eval/);
  assert.equal(META_CSP, CSP.replace(/; frame-ancestors 'none'/, ''), 'the <meta> copy is the same, minus what <meta> can’t say');
});

test('every per-host file carries the same headers as lib/web-headers.js', () => {
  // Vercel
  const vercel = JSON.parse(read('vercel.json'));
  assert.equal(vercel.buildCommand, BUILD);
  assert.equal(vercel.outputDirectory, 'dist-web');
  assert.equal(vercel.headers.length, 1);
  assert.equal(vercel.headers[0].source, '/(.*)');
  assert.deepEqual(vercel.headers[0].headers.map(({ key, value }) => [key, value]), HEADERS);

  // Netlify and Cloudflare Pages: _headers, made by the build
  const file = fs.readFileSync(path.join(out(), '_headers'), 'utf8');
  assert.equal(file, headersFile());
  const lines = file.split('\n').filter((l) => /^\s+\S/.test(l)).map((l) => l.trim().split(/:\s(.*)/s).slice(0, 2));
  assert.deepEqual(lines, HEADERS);
  assert.match(file, /^\/\*$/m, 'for every path');

  // GitHub Pages can't send headers: the policy goes in index.html
  const html = fs.readFileSync(path.join(out(), 'index.html'), 'utf8');
  assert.equal(html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)[1], META_CSP);

  // Netlify builds the same way and publishes the same folder
  const netlify = read('netlify.toml');
  assert.match(netlify, new RegExp(`command = "${BUILD}"`));
  assert.match(netlify, /publish = "dist-web"/);

  // GitHub Pages workflow and Docker build the same way; Docker serves with bin/serve-web.js
  assert.ok(read('.github/workflows/pages.yml').includes(`run: ${BUILD}`));
  const docker = read('Dockerfile');
  assert.match(docker, new RegExp(`RUN ${BUILD}`));
  assert.match(docker, /CMD \["node", "bin\/serve-web\.js", "--dir", "dist-web"\]/);
  assert.match(docker, /USER node/);
});

test('the build works under any path: every address in index.html is relative, scripts are versioned', () => {
  const dir = out();
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  // A link a person can follow may lead to another site; everything the page loads must be its own.
  const own = html.replace(/<a\s[^>]*href="https:\/\/[^>]*>/g, '');
  const refs = [...own.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 8);
  for (const ref of refs) {
    assert.doesNotMatch(ref, /^(\/|[a-z]+:)/i, `${ref} is relative`);
    if (ref.startsWith('#')) continue;
    assert.ok(fs.existsSync(path.join(dir, ref.replace(/\?.*$/, ''))), `${ref} exists`);
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.match(version, /^[0-9a-f]{12}$/);
  const scripts = refs.filter((r) => /\.js(\?|$)/.test(r));
  assert.ok(scripts.length >= 9);
  for (const s of scripts) assert.ok(s.endsWith(`?v=${version}`), `${s} carries the version`);
  assert.ok(refs.includes(`style.css?v=${version}`));
  assert.doesNotMatch(html, /<script>|<script [^>]*>[^<]/, 'no inline scripts (the policy forbids them)');
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'no inline event handlers');
  for (const f of fs.readdirSync(path.join(ROOT, 'public')).filter((f) => f.endsWith('.js'))) {
    assert.doesNotMatch(read(`public/${f}`), /\beval\(|new Function\(/, `${f} needs no eval`);
  }
});

test('config.json holds the Serial Reader address, read when the app starts (not baked into the scripts)', () => {
  const config = JSON.parse(fs.readFileSync(path.join(out(), 'config.json'), 'utf8'));
  assert.equal(config.readerAppUrl, DEFAULT_READER_APP_URL);
  for (const f of ['app.js', 'engine.js', 'boot.js']) {
    assert.ok(!fs.readFileSync(path.join(out(), f), 'utf8').includes('reader.example.net'), f);
  }
  const custom = buildWeb(fs.mkdtempSync(path.join(os.tmpdir(), 'osa-host-')), { readerApp: 'https://reader.example.net/app' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(custom, 'config.json'), 'utf8')).readerAppUrl, 'https://reader.example.net/app/');
  for (const f of ['app.js', 'engine.js', 'boot.js', 'index.html']) {
    assert.ok(!fs.readFileSync(path.join(custom, f), 'utf8').includes('reader.example.net'), `${f} doesn’t contain the address`);
  }
  const bad = buildWeb(fs.mkdtempSync(path.join(os.tmpdir(), 'osa-host-')), { readerApp: 'javascript:alert(1)' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(bad, 'config.json'), 'utf8')).readerAppUrl, DEFAULT_READER_APP_URL);
  assert.match(read('lib/browser/boot.js'), /fetch\('config\.json'/);
});

async function serve(options) {
  const server = createServer({ dir: out(), ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${server.address().port}`;
  return { at, close: () => new Promise((resolve) => server.close(resolve)) };
}

for (const base of ['/', '/open-serial-author/']) {
  test(`bin/serve-web.js serves the web version at ${base} with every header`, async () => {
    const { at, close } = await serve({ base, readerApp: '' });
    try {
      const html = await fetch(`${at}${base}`);
      assert.equal(html.status, 200);
      assert.match(html.headers.get('content-type'), /text\/html/);
      const body = await html.text();
      const { version } = JSON.parse(fs.readFileSync(path.join(out(), 'config.json'), 'utf8'));
      const pages = [`${base}`, `${base}app.js?v=${version}`, `${base}config.json`, `${base}lib/reader-link.js`, `${base}nothing-here`];
      for (const p of pages) {
        const res = await fetch(at + p);
        for (const [k, v] of HEADERS) assert.equal(res.headers.get(k), v, `${p}: ${k}`);
        await res.arrayBuffer();
      }
      assert.ok(body.includes('<script src="app.js?v='));
      assert.equal((await fetch(`${at}${base}nothing-here`)).status, 404);
      assert.equal((await fetch(`${at}${base}..%2fpackage.json`)).status, 404, 'no way out of the folder');
      assert.equal((await fetch(`${at}${base}%2e%2e/server.js`)).status, 404);
      if (base !== '/') {
        const r = await fetch(`${at}/open-serial-author`, { redirect: 'manual' });
        assert.equal(r.status, 302);
        assert.equal(r.headers.get('location'), base);
        assert.equal((await fetch(`${at}/index.html`)).status, 404, 'only under the base path');
      }
      assert.equal((await (await fetch(`${at}${base}config.json`)).json()).readerAppUrl, DEFAULT_READER_APP_URL);
    } finally {
      await close();
    }
  });
}

test('bin/serve-web.js: READER_APP_URL replaces the address in config.json without rebuilding', async () => {
  const { at, close } = await serve({ readerApp: 'https://reader.example.net' });
  try {
    const config = await (await fetch(`${at}/config.json`)).json();
    assert.equal(config.readerAppUrl, 'https://reader.example.net/');
    assert.match(config.version, /^[0-9a-f]{12}$/);
  } finally {
    await close();
  }
  assert.equal(cleanBase('open-serial-author'), '/open-serial-author/');
  assert.equal(cleanBase('//a/b//'), '/a/b/');
  assert.equal(cleanBase('/'), '/');
  assert.equal(cleanBase(''), '/');
});

test('the README links the one-click deploys and lists every host', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FYashjadeja7%2Fopen-serial-author&env=READER_APP_URL'));
  assert.ok(readme.includes('https://app.netlify.com/start/deploy?repository=https://github.com/Yashjadeja7/open-serial-author'));
  for (const host of ['Vercel', 'Netlify', 'Cloudflare Pages', 'GitHub Pages', 'Docker']) assert.ok(readme.includes(host), host);
  assert.ok(readme.includes('READER_APP_URL'));
});

test('signing in: the build says who this copy is, and only when it knows its own address', async () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'osa-host-'));
  const json = (d, f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
  const on = buildWeb(dir(), { app: 'https://desk.example/write/', accounts: 'https://accounts.example/anything' });
  assert.equal(json(on, 'config.json').accountUrl, 'https://accounts.example/');
  assert.deepEqual(json(on, 'openserial-client.json'), { spec: '1.0', kind: 'client', client_id: 'https://desk.example/write/openserial-client.json', name: 'Writing desk', website: 'https://desk.example/write/', return_to: ['https://desk.example/write/'] });
  const off = buildWeb(dir(), { app: null, accounts: undefined });
  assert.equal(json(off, 'config.json').accountUrl, null, 'without a service, a desk without sign-in');
  assert.ok(!fs.existsSync(path.join(off, 'openserial-client.json')));
  assert.equal(json(buildWeb(dir(), { app: null, accounts: 'http://accounts.example/' }), 'config.json').accountUrl, null, 'never without https');
  // Docker: both can be set when the server starts, without building again.
  const { at, close } = await serve({ app: 'http://localhost:8080/', accounts: 'https://accounts.example/' });
  try {
    assert.equal((await (await fetch(`${at}/config.json`)).json()).accountUrl, 'https://accounts.example/');
    assert.deepEqual((await (await fetch(`${at}/openserial-client.json`)).json()).return_to, ['http://localhost:8080/']);
  } finally { await close(); }
  for (const name of ['ACCOUNTS_URL', 'APP_URL']) assert.ok(read('README.md').includes(name), name);
  assert.ok(read('.github/workflows/pages.yml').includes('ACCOUNTS_URL'));
});
