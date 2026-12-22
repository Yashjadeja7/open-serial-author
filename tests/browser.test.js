'use strict';
// The web version: the same engine, running with browser stand-ins instead of Node's built-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const shims = require('../lib/browser/shims');
const { main: buildWeb } = require('../bin/build-web');
const { build } = require('../lib/build');
const { exampleKey } = require('../lib/vendor/integrity');
const { verifyBundle } = require('../lib/bundle');
const { specRepo } = require('../lib/check');
const { exampleStore } = require('./helpers');

const NOW = '2026-11-29T12:00:00Z';

test('stand-in SHA-256 and SHA-1 give the same fingerprints as Node', () => {
  for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 1000, 70000]) {
    const data = crypto.randomBytes(n);
    assert.equal(shims.sha256(data).toString('hex'), crypto.createHash('sha256').update(data).digest('hex'), `sha256 of ${n} bytes`);
    assert.equal(shims.sha1(data).toString('hex'), crypto.createHash('sha1').update(data).digest('hex'), `sha1 of ${n} bytes`);
  }
  assert.equal(shims.crypto.createHash('sha256').update('héllo').update(Buffer.from(' wörld')).digest('base64'), crypto.createHash('sha256').update('héllo wörld').digest('base64'));
});

test('stand-in Buffer behaves like Node’s for everything the engine uses', () => {
  const B = shims.Buffer;
  for (const s of ['', 'plain', 'Ünïcödé ✓ नमक 🌊', 'a'.repeat(70000)]) {
    for (const enc of ['utf8', 'base64', 'base64url', 'hex', 'latin1']) {
      const node = Buffer.from(s).toString(enc);
      assert.equal(B.from(s).toString(enc), node, `${enc} of ${s.slice(0, 10)}`);
      if (enc !== 'utf8') assert.ok(B.from(node, enc).equals(Buffer.from(node, enc)), `from ${enc}`);
    }
  }
  const b = B.alloc(12);
  b.writeUInt32LE(0xdeadbeef, 0); b.writeUInt32BE(0xcafebabe, 4); b.writeUInt16LE(0xabcd, 8); b.writeUInt16BE(0x1234, 10);
  const n = Buffer.from(b);
  assert.equal(b.readUInt32LE(0), n.readUInt32LE(0)); assert.equal(b.readUInt32BE(4), n.readUInt32BE(4));
  assert.equal(b.readUInt16LE(8), n.readUInt16LE(8)); assert.equal(b.readUInt16BE(10), n.readUInt16BE(10));
  assert.ok(b.subarray(4, 8) instanceof B, 'subarray stays a Buffer');
  assert.ok(B.concat([B.from('ab'), B.from('cd')]).equals(B.from('abcd')));
  assert.ok(B.from('hello world').includes(B.from('o w')));
  assert.equal(B.from('hello').write('J', 0, 'latin1'), 1);
  assert.equal(shims.path.normalize('chapters/../images/./a.png'), 'images/a.png');
  assert.equal(shims.path.join('chapters', 'images/x.svg'), 'chapters/images/x.svg');
  assert.equal(shims.path.extname('cover.JPG'), '.JPG');
  assert.equal(shims.path.basename('a/b/photo.png', '.png'), 'photo');
});

// Load the web version's engine in a sandbox with only what a browser has (no require, no Buffer, no fs).
function loadEngine() {
  const out = buildWeb(fs.mkdtempSync(path.join(os.tmpdir(), 'osa-web-')));
  const ctx = { TextEncoder, TextDecoder, atob, btoa, crypto: globalThis.crypto, structuredClone, URL, console };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(out, 'engine.js'), 'utf8'), ctx);
  const examples = JSON.parse(fs.readFileSync(path.join(out, 'examples.json'), 'utf8'));
  return { OSA: ctx.OSA, examples, out };
}

test('web version: the engine loads without any of Node’s built-ins', () => {
  const { OSA, out } = loadEngine();
  for (const f of ['index.html', 'app.js', 'editor.js', 'style.css', 'engine.js', 'boot.js', 'examples.json', 'config.json', '_headers', 'lib/serial-markdown.js', 'lib/money.js', 'lib/offers.js', 'lib/editing.js', 'lib/reader-link.js', '.nojekyll']) {
    assert.ok(fs.existsSync(path.join(out, f)), f);
  }
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /<script src="engine.js\?v=\w+"><\/script>\s*<script src="boot.js\?v=\w+"><\/script>\s*<script src="app.js\?v=\w+">/);
  assert.equal(typeof OSA.require('lib/api.js').handle, 'function');
  assert.equal(typeof OSA.require('lib/browser/env.js').createEnv, 'function');
});

test('web version: publishing gives the same files as the local version, sealed with the browser’s Ed25519', async () => {
  const { OSA, examples } = loadEngine();
  const env = OSA.require('lib/browser/env.js');
  const B = OSA.require('lib/browser/shims.js').Buffer;
  const store = new env.BrowserStore(new Map());
  env.loadExampleInto(store, examples.find((x) => x.name === 'worked-example'));
  const seal = await env.keyFromSeed(env.EXAMPLE_SEED());
  assert.equal(seal.publicKeyB64, exampleKey().publicKeyB64, 'the browser derives the same public key');
  const key = { keyId: 'main', publicKeyB64: seal.publicKeyB64, example: true, sign: async (bytes) => B.from(new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, seal.privateKey, bytes))).toString('base64url') };
  const web = await OSA.require('lib/build.js').build(store.load(), { now: NOW, key });

  const local = await build(exampleStore().store.load(), { now: NOW, key: { keyId: 'main', ...exampleKey() } });
  assert.deepEqual([...web.files.keys()].sort(), [...local.files.keys()].sort());
  for (const [p, bytes] of local.files) {
    if (/\.(zip|torrent)$/.test(p)) continue; // the web version stores ZIP files without compressing them
    assert.ok(Buffer.from(web.files.get(p)).equals(bytes), `${p} is identical`);
  }
  // The web version's download copy checks out with the local version's checker.
  const zip = Buffer.from(web.files.get('cartographers-fox.example/the-cartographers-fox.zip'));
  assert.deepEqual((await verifyBundle(zip, null, { pinned: [exampleKey().publicKeyB64] })).problems, []);

  if (specRepo()) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-web-out-'));
    for (const [p, bytes] of web.files) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), Buffer.from(bytes)); }
    const { validateFolder } = require(path.join(specRepo(), 'tools', 'validate.js'));
    const res = validateFolder(dir, { now: NOW });
    assert.deepEqual(res.results.flatMap((r) => r.problems.filter((p) => p.level === 'error')), []);
    assert.equal(res.signed.length, 1);
  }
});

test('web version: with the author’s own host, the public and private files match the local version', async () => {
  const { OSA, examples } = loadEngine();
  const env = OSA.require('lib/browser/env.js');
  const store = new env.BrowserStore(new Map());
  env.loadExampleInto(store, examples.find((x) => x.name === 'worked-example'));
  const local = exampleStore().store;
  for (const s of [store, local]) {
    const p = s.getProject('the-cartographers-fox');
    p.host = { address: 'https://cartographers-fox.example/' };
    p.novel.reported = { views: 10, supporters: 2, updated: '2026-11-28T10:00:00Z' };
    s.saveProject(p);
    s.saveFile('the-cartographers-fox', 'images/map.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><metadata>Asha</metadata><rect width="4" height="4"/></svg>'));
    s.saveText('the-cartographers-fox', 'the-toll-keeper', `${s.getText('the-cartographers-fox', 'the-toll-keeper')}\n![A map.](images/map.svg)\n`);
  }
  const web = await OSA.require('lib/build.js').build(store.load(), { now: NOW });
  const here = await build(local.load(), { now: NOW });
  assert.deepEqual([...web.problems.filter((p) => p.level === 'error')], []);
  for (const [name, a, b] of [['public', web.files, here.files], ['private', web.privateFiles, here.privateFiles]]) {
    assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), name);
    for (const [p, bytes] of b) if (!/\.(zip|torrent)$/.test(p)) assert.ok(Buffer.from(a.get(p)).equals(bytes), `${name}: ${p} is identical`);
  }
  assert.equal(web.privateFiles.size, 2);
  assert.ok(!Buffer.from(web.privateFiles.get('cartographers-fox.example/images/map.svg')).includes(Buffer.from('Asha')));
});

test('web version: the e-book is the same file as the computer version’s', () => {
  const { OSA, examples } = loadEngine();
  const env = OSA.require('lib/browser/env.js');
  const store = new env.BrowserStore(new Map());
  env.loadExampleInto(store, examples.find((x) => x.name === 'worked-example'));
  const { makeEbook } = OSA.require('lib/ebook.js');
  const here = exampleStore().store.load();
  const there = store.load();
  for (const kind of ['published', 'everything']) {
    const a = makeEbook(there.projects.find((x) => x.project.slug === 'the-cartographers-fox'), there.author, { kind, now: NOW });
    const b = require('../lib/ebook').makeEbook(here.projects.find((x) => x.project.slug === 'the-cartographers-fox'), here.author, { kind, now: NOW });
    assert.equal(a.name, b.name);
    assert.ok(Buffer.from(a.bytes).equals(Buffer.from(b.bytes)), `${kind}: identical bytes`);
  }
});

test('web version: the same requests work against the browser’s workspace', async () => {
  const { OSA } = loadEngine();
  const { handle } = OSA.require('lib/api.js');
  const env = OSA.require('lib/browser/env.js');
  const store = new env.BrowserStore(new Map());
  const platform = { mode: 'browser', store, exported: () => false, examples: async () => [], keys: { status: async () => ({ has: false }) } };
  const call = async (method, p, body) => (await handle(platform, { method, parts: p.split('/'), body })).json;
  const novel = await call('POST', 'novels', { title: 'Paper Boats' });
  assert.equal(novel.slug, 'paper-boats');
  const e = await call('POST', `novels/${novel.slug}/entries`, { type: 'chapter' });
  await call('PUT', `novels/${novel.slug}/texts/${e.id}`, { text: 'One two three four.' });
  const got = await call('GET', `novels/${novel.slug}`);
  assert.equal(got.words[e.id], 4);
  const ws = await call('GET', 'workspace');
  assert.equal(ws.mode, 'browser');
  assert.equal(ws.novels[0].title, 'Paper Boats');
  assert.ok(store.changed.size > 0, 'changes are waiting to be saved to the browser’s database');

  // find and replace across the novel, and undo, kept in the browser's database
  await call('PUT', `novels/${novel.slug}/texts/${e.id}`, { text: 'Jon met jon. JON!' });
  assert.equal((await call('POST', `novels/${novel.slug}/find`, { query: 'jon' })).total, 3);
  const r = await call('POST', `novels/${novel.slug}/replace`, { query: 'jon', replacement: 'ann' });
  assert.equal(r.count, 3);
  assert.equal((await call('GET', `novels/${novel.slug}/texts/${e.id}`)).text, 'Ann met ann. ANN!\n');
  assert.ok(store.changed.has(`data/${novel.slug}/last-replace`));
  assert.deepEqual([...(await call('POST', `novels/${novel.slug}/replace/undo`, {})).restored], [e.id]); // (an array from the sandbox)
  assert.equal((await call('GET', `novels/${novel.slug}/texts/${e.id}`)).text, 'Jon met jon. JON!\n');
  assert.equal(store.getData(novel.slug, 'last-replace'), null);
  assert.throws(() => store.saveData(novel.slug, '../x', 1), /Bad record name/);
});

test('web version: importing a Word file and an e-book reads the same as the local version', async () => {
  const { docx, epub } = require('./manuscripts');
  const { OSA } = loadEngine();
  const { handle } = OSA.require('lib/api.js');
  const env = OSA.require('lib/browser/env.js');
  const store = new env.BrowserStore(new Map());
  const platform = { mode: 'browser', store, exported: () => false, examples: async () => [], keys: { status: async () => ({ has: false }) } };
  const local = { mode: 'local', store: exampleStore().store };
  for (const [name, bytes] of [['Salt Road.docx', docx()], ['lanterns.epub', epub()]]) {
    const body = { name, data: bytes.toString('base64') };
    const there = (await handle(platform, { method: 'POST', parts: ['import', 'read'], body, now: NOW })).json;
    const here = (await handle(local, { method: 'POST', parts: ['import', 'read'], body, now: NOW })).json;
    assert.equal(JSON.stringify(there), JSON.stringify(here), name);
  }
  const read = (await handle(platform, { method: 'POST', parts: ['import', 'read'], body: { name: 'Salt Road.docx', data: docx().toString('base64') }, now: NOW })).json;
  const Split = OSA.require('lib/import-split.js');
  const parts = [...Split.split(read, Split.cutsFor(read, read.split))].map((p) => ({ title: p.title, text: p.text }));
  const saved = (await handle(platform, { method: 'POST', parts: ['import', 'save'], body: { title: read.title, parts }, now: NOW })).json;
  assert.equal(saved.chapters, 2);
  assert.ok(store.changed.has(`texts/${saved.slug}/${saved.first}`) || [...store.changed].some((k) => k.includes(saved.first)), 'saved in the browser’s database');
});
