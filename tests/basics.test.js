'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { slugify, newId, ID_RE, newNovelId } = require('../lib/ids');
const Money = require('../lib/money');
const { writeZip, readZip } = require('../lib/zip');
const keys = require('../lib/keys');
const { writeExport, MARKER } = require('../lib/store');
const { torrentFor } = require('../lib/bundle');

test('ids: made from the title, valid, never reused', () => {
  assert.equal(slugify('The Map with No Ink!'), 'the-map-with-no-ink');
  assert.equal(slugify('Café Noir'), 'cafe-noir');
  assert.equal(newId('Low Tide', ['low-tide']), 'low-tide-2');
  assert.equal(newId('Low Tide', ['low-tide', 'low-tide-2']), 'low-tide-3');
  const hindi = newId('नमक की लालटेन', [], 'chapter');
  assert.match(hindi, /^chapter-[0-9a-f]{6}$/);
  assert.match(newId('x'.repeat(200), []), ID_RE);
  assert.match(newNovelId(), /^urn:uuid:[0-9a-f-]{36}$/);
});

test('money: normal amounts <-> smallest units, per currency', () => {
  assert.equal(Money.toSmallest('INR', '99'), 9900);
  assert.equal(Money.toSmallest('INR', '99.5'), 9950);
  assert.equal(Money.toSmallest('USD', '0.29'), 29); // no floating-point drift
  assert.equal(Money.toSmallest('JPY', '500'), 500);
  assert.equal(Money.toSmallest('KWD', '1.250'), 1250);
  assert.equal(Money.toSmallest('coins', '10'), 10);
  assert.equal(Money.toSmallest('USD', '1.999'), null);
  assert.equal(Money.toSmallest('USD', 'abc'), null);
  assert.equal(Money.toSmallest('USD', '0'), null);
  assert.equal(Money.fromSmallest('INR', 9950), '99.50');
  assert.equal(Money.fromSmallest('USD', 5), '0.05');
  assert.equal(Money.fromSmallest('JPY', 500), '500');
  assert.equal(Money.label({ amount: 10, currency: 'coins' }), '10 coins');
  assert.match(Money.label({ amount: 299, currency: 'USD' }), /2\.99/);
});

test('zip: round trip, same input gives same bytes, damage is caught', () => {
  const files = new Map([['novel.json', Buffer.from('{"a":1}\n')], ['chapters/one.md', Buffer.from('Hello '.repeat(100))]]);
  const z1 = writeZip(files, { date: '2026-11-29T12:00:00Z' });
  const z2 = writeZip(new Map([...files].reverse()), { date: '2026-11-29T12:00:00Z' });
  assert.ok(z1.equals(z2));
  const back = readZip(z1);
  assert.deepEqual([...back.keys()].sort(), ['chapters/one.md', 'novel.json']);
  assert.ok(back.get('chapters/one.md').equals(files.get('chapters/one.md')));
  const bad = Buffer.from(z1);
  bad[30 + "chapters/one.md".length + 3] ^= 0xff; // inside the first file's data
  assert.throws(() => readZip(bad));
  assert.throws(() => writeZip(new Map([['../evil', Buffer.from('x')]])));
});

test('keys: made outside the workspace, loaded back, restorable from backup', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-keys-'));
  const ws = path.join(root, 'workspace');
  assert.throws(() => keys.createKey(path.join(ws, 'keys'), ws), /inside the workspace/);
  const made = keys.createKey(path.join(root, 'keys'), ws);
  const loaded = keys.loadKey(path.join(root, 'keys'), { id: 'main', public_key: made.publicKey });
  assert.equal(loaded.publicKeyB64, made.publicKey);
  const backup = keys.backupText(path.join(root, 'keys'), made.publicKey);
  assert.match(backup, /^[0-9a-f]{64}$/);
  const restored = keys.importKey(path.join(root, 'other-computer'), backup, ws);
  assert.equal(restored.publicKey, made.publicKey);
  assert.equal(keys.loadKey(path.join(root, 'empty'), { id: 'main', public_key: made.publicKey }), null);
});

test('export folder: refuses a folder it did not make, and removes old files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-out-'));
  const foreign = path.join(root, 'foreign');
  fs.mkdirSync(foreign);
  fs.writeFileSync(path.join(foreign, 'precious.txt'), 'keep me');
  assert.throws(() => writeExport(foreign, new Map([['a.json', Buffer.from('{}')]])), /other files/);
  assert.ok(fs.existsSync(path.join(foreign, 'precious.txt')));
  const out = path.join(root, 'out');
  writeExport(out, new Map([['site/old.md', Buffer.from('old')]]));
  writeExport(out, new Map([['site/new.md', Buffer.from('new')]]));
  assert.ok(fs.existsSync(path.join(out, MARKER)));
  assert.ok(!fs.existsSync(path.join(out, 'site', 'old.md')));
  assert.ok(fs.existsSync(path.join(out, 'site', 'new.md')));
});

test('torrent: magnet link is a fingerprint of the bundle', () => {
  const a = torrentFor('novel.zip', Buffer.from('bundle bytes'));
  const b = torrentFor('novel.zip', Buffer.from('bundle bytes'));
  const c = torrentFor('novel.zip', Buffer.from('other bytes'));
  assert.match(a.magnet, /^magnet:\?xt=urn:btih:[0-9a-f]{40}&dn=novel\.zip&xl=12$/);
  assert.equal(a.magnet, b.magnet);
  assert.notEqual(a.magnet, c.magnet);
});
