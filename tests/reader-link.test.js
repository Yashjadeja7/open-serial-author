'use strict';
// The connection to Serial Reader: its address, the "Open in Serial Reader" link, and the preview handoff.
const test = require('node:test');
const assert = require('node:assert/strict');
const RL = require('../lib/reader-link');
const { handle } = require('../lib/api');
const { readZip } = require('../lib/zip');
const { exampleStore } = require('./helpers');
const { prepare } = require('../lib/publish');

const APP = 'https://reader.example.net/app/';

test('the reader app address: https (or this computer), always ending in /, anything else falls back', () => {
  assert.equal(RL.readerAppUrl(''), RL.DEFAULT_READER_APP_URL);
  assert.equal(RL.readerAppUrl(undefined), RL.DEFAULT_READER_APP_URL);
  assert.equal(RL.readerAppUrl('https://reader.example.net/app'), APP);
  assert.equal(RL.readerAppUrl(' https://reader.example.net/app/?x=1#/home '), APP);
  assert.equal(RL.readerAppUrl('http://localhost:5199'), 'http://localhost:5199/');
  assert.equal(RL.readerAppUrl('http://127.0.0.1:8080/r/'), 'http://127.0.0.1:8080/r/');
  for (const bad of ['http://reader.example.net/', 'javascript:alert(1)', 'data:text/html,hi', 'not a url', 'ftp://x.org/']) {
    assert.equal(RL.readerAppUrl(bad), RL.DEFAULT_READER_APP_URL, bad);
  }
  assert.equal(RL.previewUrl('https://reader.example.net/app'), `${APP}#/preview`);
  assert.equal(RL.originOf(APP), 'https://reader.example.net');
});

test('“Open in Serial Reader” only for real addresses', () => {
  assert.equal(RL.liveNovelLink('https://fox.example/'), null);
  assert.equal(RL.liveNovelLink('https://cartographers-fox.example/novel/'), null);
  assert.equal(RL.liveNovelLink('https://my.test/'), null);
  assert.equal(RL.liveNovelLink('http://jane.github.io/fox/'), null, 'not https');
  assert.equal(RL.liveNovelLink(''), null);
  assert.equal(RL.liveNovelLink('nonsense'), null);
  assert.equal(RL.liveNovelLink('https://jane.github.io/fox/'), 'https://jane.github.io/fox/novel.json');
  assert.equal(RL.liveNovelLink('https://jane.github.io/fox/novel.json'), 'https://jane.github.io/fox/novel.json');
  const link = RL.liveNovelLink('https://jane.github.io/fox/');
  assert.equal(RL.openUrl(APP, link), `${APP}#/open?link=https%3A%2F%2Fjane.github.io%2Ffox%2Fnovel.json`);
});

test('messages: the bundle is checked before it is sent, replies are read strictly', () => {
  const bytes = new ArrayBuffer(4);
  assert.deepEqual(RL.bundleMessage('the-fox.zip', bytes), { type: 'open-serial/preview-bundle', version: 1, name: 'the-fox.zip', bytes });
  assert.throws(() => RL.bundleMessage('../x.zip', bytes));
  assert.throws(() => RL.bundleMessage('fox.exe', bytes));
  assert.throws(() => RL.bundleMessage('fox.zip', Buffer.from('abc')), /ArrayBuffer/);
  assert.deepEqual(RL.readReply({ type: 'open-serial/preview-opened', version: 1 }), { ok: true });
  assert.deepEqual(RL.readReply({ type: 'open-serial/preview-failed', version: 1, reason: ' Bad ZIP ' }), { ok: false, reason: 'Bad ZIP' });
  assert.deepEqual(RL.readReply({ type: 'open-serial/preview-failed', version: 1 }), { ok: false, reason: 'it didn’t say why' });
  assert.equal(RL.readReply({ type: 'open-serial/preview-failed', version: 2, reason: 'x' }), null);
  assert.equal(RL.readReply({ type: 'open-serial/preview-opened', version: 2 }), null);
  assert.equal(RL.readReply({ type: 'open-serial/preview-opened', version: '1' }), null);
  assert.equal(RL.readReply('open-serial/preview-opened'), null);
  assert.equal(RL.readReply(null), null);
  assert.equal(RL.readReply({ type: 'something-else', version: 1 }), null);
  assert.equal(RL.readReply({ type: 'open-serial/preview-failed', version: 1, reason: 'x'.repeat(1000) }).reason.length, 300);
});

// A pretend browser: a popup window, message listeners and timers we control.
function fakeBrowser({ blocked = false } = {}) {
  const sent = [];
  const popup = { closed: false, postMessage: (data, origin, transfer) => sent.push({ data, origin, transfer }), close() { this.closed = true; } };
  const listeners = new Set();
  const timers = new Set();
  const opened = [];
  const results = [];
  return {
    sent, popup, opened, results, listeners, timers,
    open: (url) => { opened.push(url); return blocked ? null : popup; },
    listen: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    later: (fn, ms) => { const t = { fn, ms }; timers.add(t); return () => timers.delete(t); },
    done: (r) => results.push(r),
    message: (event) => { for (const fn of [...listeners]) fn(event); },
    fire: () => { for (const t of [...timers]) t.fn(); },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const ready = (b, extra = {}) => b.message({ source: b.popup, origin: 'https://reader.example.net', data: { type: RL.TYPES.ready, version: 1 }, ...extra });
const reply = (b, data, extra = {}) => b.message({ source: b.popup, origin: 'https://reader.example.net', data: { version: 1, ...data }, ...extra });

function start(b, bundle = async () => ({ name: 'the-fox.zip', bytes: new Uint8Array([80, 75, 3, 4]).buffer })) {
  RL.previewInReader({ app: APP, open: b.open, listen: b.listen, later: b.later, done: b.done, bundle });
}

test('preview handoff: ready → one bundle, transferred → opened', async () => {
  const b = fakeBrowser();
  start(b);
  assert.deepEqual(b.opened, [`${APP}#/preview`]);
  assert.equal([...b.timers][0].ms, 20000);
  ready(b);
  await tick();
  assert.equal(b.sent.length, 1);
  const [{ data, origin, transfer }] = b.sent;
  assert.equal(origin, 'https://reader.example.net', 'sent only to the reader app’s origin');
  assert.deepEqual({ ...data, bytes: undefined }, { type: 'open-serial/preview-bundle', version: 1, name: 'the-fox.zip', bytes: undefined });
  assert.ok(data.bytes instanceof ArrayBuffer);
  assert.deepEqual(transfer, [data.bytes], 'the bytes are transferred, not copied');
  ready(b); // asks again: still only one answer
  await tick();
  assert.equal(b.sent.length, 1);
  reply(b, { type: RL.TYPES.opened });
  assert.deepEqual(b.results, [{ ok: true, message: 'Your preview is open in Serial Reader. Nothing was uploaded.', sent: true }]);
  assert.equal(b.listeners.size, 0, 'stops listening');
  assert.equal(b.timers.size, 0, 'stops the clock');
  reply(b, { type: RL.TYPES.failed, reason: 'late' });
  b.fire();
  assert.equal(b.results.length, 1, 'done exactly once');
});

test('preview handoff: once the copy is sent, the reader app may ask its reader first, so the desk waits longer', async () => {
  const b = fakeBrowser();
  start(b);
  assert.deepEqual([...b.timers].map((t) => t.ms), [20000]);
  ready(b);
  assert.equal(b.timers.size, 0, 'the reader app answered: the 20-second clock stops');
  await tick();
  assert.equal(b.sent.length, 1);
  assert.deepEqual([...b.timers].map((t) => t.ms), [RL.SENT_TIMEOUT_MS]);
  assert.ok(RL.SENT_TIMEOUT_MS >= 120000);
  assert.equal(b.results.length, 0, 'no “didn’t answer” while its reader decides (an unknown site, an unsealed copy)');
  reply(b, { type: RL.TYPES.opened }); // the reader said “Open anyway”, a minute later
  assert.deepEqual(b.results, [{ ok: true, message: 'Your preview is open in Serial Reader. Nothing was uploaded.', sent: true }]);

  const c = fakeBrowser();
  start(c);
  ready(c);
  await tick();
  c.fire(); // three minutes, and still no word
  assert.deepEqual(c.results, [{ ok: true, message: 'Sent to Serial Reader. Check its window to finish opening the preview.', sent: true }]);
  assert.equal(c.listeners.size, 0);
});

test('preview handoff: ignores other windows and other origins', async () => {
  const b = fakeBrowser();
  start(b);
  ready(b, { source: {} });
  ready(b, { origin: 'https://evil.example.org' });
  ready(b, { origin: 'http://reader.example.net' });
  await tick();
  assert.equal(b.sent.length, 0);
  reply(b, { type: RL.TYPES.opened }, { origin: 'https://evil.example.org' });
  reply(b, { type: RL.TYPES.opened }, { source: null });
  assert.equal(b.results.length, 0);
  ready(b);
  await tick();
  assert.equal(b.sent.length, 1);
});

test('preview handoff: reader says it failed, or says nothing, or the window is blocked', async () => {
  let b = fakeBrowser();
  start(b);
  ready(b);
  await tick();
  reply(b, { type: RL.TYPES.failed, reason: 'This ZIP has no novel.json' });
  assert.deepEqual(b.results, [{ ok: false, message: 'Serial Reader couldn’t open the preview: This ZIP has no novel.json', sent: true }]);

  b = fakeBrowser();
  start(b);
  b.fire();
  assert.equal(b.results.length, 1);
  assert.equal(b.results[0].ok, false);
  assert.match(b.results[0].message, /didn’t answer within 20 seconds/);
  assert.equal(b.listeners.size, 0);

  b = fakeBrowser({ blocked: true });
  let made = false;
  start(b, async () => { made = true; });
  assert.deepEqual(b.results, [{ ok: false, message: 'Your browser blocked the new window. Allow pop-ups for this page, then try again.', sent: false }]);
  assert.equal(made, false, 'nothing is built when the window was blocked');
  assert.equal(b.listeners.size, 0);
});

test('preview handoff: if the bundle can’t be made, the reader window is closed and the author told why', async () => {
  const b = fakeBrowser();
  start(b, async () => { throw new Error('Chapter 2 has a broken picture'); });
  await tick();
  assert.equal(b.popup.closed, true);
  assert.deepEqual(b.results, [{ ok: false, message: 'The preview couldn’t be made: Chapter 2 has a broken picture', sent: false }]);
  ready(b);
  await tick();
  assert.equal(b.sent.length, 0);

  const c = fakeBrowser();
  start(c, async () => ({ name: '../escape.zip', bytes: new ArrayBuffer(2) }));
  ready(c);
  await tick();
  assert.equal(c.sent.length, 0);
  assert.equal(c.results.length, 1);
  assert.match(c.results[0].message, /couldn’t be sent: Bad bundle name/);
});

test('preview bundle: a fresh build of the public files, even with download copies off, never drafts', async () => {
  const { store, keysDir } = exampleStore();
  const env = {
    mode: 'local', store, readerAppUrl: '', exported: () => false, keys: { status: async () => ({ has: false }) },
    prepare: (now, ws) => prepare(store, { now, keysDir, workspace: ws }),
  };
  const now = '2026-11-29T12:00:00Z';
  const { json: ws } = await handle(env, { method: 'GET', parts: ['workspace'], now });
  assert.equal(ws.readerApp, RL.DEFAULT_READER_APP_URL);

  const project = store.getProject('the-cartographers-fox');
  project.copies = { ...project.copies, allowed: false, bundle: false };
  store.saveProject(project);
  const draft = project.entries.find((e) => !e.published);
  assert.ok(draft, 'the example has a draft');
  const draftText = store.getText(project.slug, draft.id);

  const { json: r } = await handle(env, { method: 'POST', parts: ['novels', 'the-cartographers-fox', 'preview-bundle'], body: {}, now });
  assert.equal(r.name, 'the-cartographers-fox.zip');
  assert.ok(r.size > 1000);
  const zip = readZip(Buffer.from(r.data, 'base64'));
  const names = [...zip.keys()];
  assert.ok(names.includes('novel.json'));
  assert.ok(names.some((n) => /^chapters\//.test(n)));
  const all = [...zip.values()].map((b) => b.toString('utf8')).join('\n');
  assert.ok(!all.includes(draftText.slice(0, 80)), 'the draft is not in the bundle');
  assert.ok(!names.some((n) => n.includes(draft.id)), 'no file for the draft');
  for (const id of ['the-toll-keeper', 'under-the-lowest-bridge']) { // locked; and locked and not out yet
    const body = store.getText(project.slug, id).split('\n').find((l) => l.length > 60);
    assert.ok(!all.includes(body), `${id}: its text is not in the bundle`);
  }
  assert.ok(all.includes(store.getText(project.slug, 'bridges-that-move').split('\n').find((l) => l.length > 60)), 'free chapters are');
  assert.equal(typeof r.problemCount, 'number');
  assert.equal(store.getProject('the-cartographers-fox').copies.allowed, false, 'the saved settings are untouched');

  await assert.rejects(handle(env, { method: 'POST', parts: ['novels', 'no-such-novel', 'preview-bundle'], body: {}, now }));
});
