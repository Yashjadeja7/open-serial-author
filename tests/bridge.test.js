'use strict';
// Following from Mastodon (lib/bridge.js): what goes into the novel file, and how the bridge's answers are told.
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../lib/bridge');
const { handle } = require('../lib/api');
const { build } = require('../lib/build');
const { exampleStore, readJson } = require('./helpers');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Releases = require('../lib/releases');

const S = 'https://bridge.example.net/';
const NOVEL = 'https://fox.example.net/novel.json';
const NOW = Date.parse('2026-12-22T12:00:00Z');
const answering = (status, body) => { const asked = []; return { asked, now: NOW, fetch: async (url, o) => { asked.push([url, JSON.parse(o.body)]); return new Response(JSON.stringify(body), { status }); } }; };

test('without a bridge in the settings there is none; an address is https and the top of a domain', () => {
  for (const v of ['', undefined, 'javascript:alert(1)', 'http://bridge.example/', 'x']) assert.equal(B.bridgeUrl(v), null);
  assert.equal(B.bridgeUrl('https://bridge.example.net'), S);
  assert.equal(B.bridgeUrl('http://localhost:7400/'), 'http://localhost:7400/');
});

test('a name is made from the title, and never one Mastodon can’t take', () => {
  assert.equal(B.nameFrom('The Salt Lantern'), 'the-salt-lantern');
  assert.equal(B.nameFrom('Größe & Ähre: Café’s Ende!'), 'grosse-ahre-cafes-ende');
  assert.equal(B.nameFrom('A very long title that goes on and on and on'), 'a-very-long-title-that-goes-on');
  assert.equal(B.nameFrom('紙の狐'), '');
  for (const t of ['The Salt Lantern', 'x'.repeat(80), 'A very long title that goes on and on and on']) assert.equal(B.nameOk(B.nameFrom(t)), true, t);
  for (const n of ['', 'a', '-ab', 'ab-', 'A-B', 'a b', 'x'.repeat(31)]) assert.equal(B.nameOk(n), false, n);
});

test('the bridge gets the novel’s address and nothing else, and its answer is kept', async () => {
  const b = { service: S, name: 'fox', state: 'waiting' };
  const yes = answering(200, { state: 'on', handle: '@fox@bridge.example.net', page: `${S}@fox`, followers: 3 });
  assert.deepEqual(await B.ask(b, NOVEL, yes), { service: S, name: 'fox', at: '2026-12-22T12:00:00.000Z', state: 'on', handle: '@fox@bridge.example.net', page: `${S}@fox`, followers: 3 });
  assert.deepEqual(yes.asked, [[`${S}novels`, { novel: NOVEL }]]);
  assert.match((await B.ask(b, NOVEL, answering(422, { error: 'switched-off' }))).words, /Publish once more to switch it on/);
  assert.match((await B.ask(b, NOVEL, answering(422, { error: 'not-reachable' }))).words, /files are online/);
  const taken = await B.ask(b, NOVEL, answering(409, { error: 'name-taken', message: '“fox” is taken here.' }));
  assert.deepEqual([taken.state, taken.error, taken.words], ['problem', 'name-taken', '“fox” is taken here.']);
  const down = { now: NOW, fetch: async () => { throw new Error('offline'); } };
  assert.equal((await B.ask({ ...b, state: 'on', handle: 'x' }, NOVEL, down)).handle, 'x', 'a bad moment doesn’t look like switched off');
  // Switched off here: kept until the bridge has seen it too.
  const off = { ...b, off: true };
  assert.match((await B.ask(off, NOVEL, yes)).words, /Publish once more to switch it off/);
  assert.equal(await B.ask(off, NOVEL, answering(422, { error: 'switched-off' })), null);
  assert.equal((await B.ask(off, NOVEL, down)).off, true);
  assert.deepEqual([B.due(null, NOW), B.due({ at: new Date(NOW - 60e3).toISOString() }, NOW), B.due({ at: new Date(NOW - 11 * 60e3).toISOString() }, NOW), B.due({}, NOW)], [false, false, true, true]);
});

test('only the service and the name are published, and not while the novel is kept out of lists or it’s off', async () => {
  const { store } = exampleStore();
  const env = { mode: 'local', store, exported: () => false, keys: { status: async () => ({ has: false }) } };
  const slug = store.slugs()[0];
  const put = (body) => handle(env, { method: 'PUT', parts: ['novels', slug], body, now: '2026-12-22T12:00:00Z' });
  const novelFile = async () => { const f = (await build(store.load(), { now: new Date(NOW) })).files; return readJson(f, [...f.keys()].find((k) => /novel\.json$/.test(k))); };
  assert.equal('extensions' in await novelFile(), false);
  await put({ bridge: { service: S, name: 'fox', state: 'on', handle: '@fox@bridge.example.net', followers: 3 } });
  assert.deepEqual((await novelFile()).extensions, { [B.EXTENSION]: { service: S, name: 'fox' } });
  // A page that was open longer saves the whole novel with an old state: the switch stays as it is.
  const { bridge: _, ...old } = store.getProject(slug);
  await put({ ...old, bridge: null });
  assert.equal(store.getProject(slug).bridge.name, 'fox');
  const p = store.getProject(slug);
  p.novel.unlisted = true;
  store.saveProject(p);
  assert.equal('extensions' in await novelFile(), false);
  p.novel.unlisted = false;
  store.saveProject(p);
  await put({ bridge: { service: S, name: 'fox', off: true } });
  assert.equal('extensions' in await novelFile(), false);
  await put({ bridge: null });
  assert.equal('bridge' in store.getProject(slug), false);
});

test('switching it on or off is a change that isn’t online yet, so the Publish page offers "Update"', async () => {
  const { store } = exampleStore();
  const env = { store };
  const [slug] = store.slugs();
  const now = '2026-12-22T12:00:00Z';
  const set = (bridge, unlisted) => { const p = store.getProject(slug); p.bridge = bridge; p.novel.address = `https://pages.test/@me/${slug}/`; p.novel.unlisted = unlisted; store.saveProject(p); };
  const changed = () => Releases.state(env, now).changed;
  const publish = async () => {
    // The print is only made while publishing: the same novel, put online as it is now.
    const made = await Releases.prepare({ store, signing: 'unsupported', keys: { status: async () => ({ has: false }) }, prepare: async (t, ws) => { const built = await build(ws || store.load(), { now: t }); return { built, problems: [] }; } }, { address: 'https://pages.test/@me/', now });
    Releases.remember(env, made, now);
    assert.equal(changed(), false);
  };
  const on = { service: S, name: 'fox', state: 'waiting' };
  set(undefined);
  await publish();
  set(on);
  assert.equal(changed(), true, 'on');
  await publish();
  set({ ...on, state: 'on', followers: 9, at: now });
  assert.equal(changed(), false, 'what the bridge says about it isn’t in the novel file');
  set({ ...on, off: true });
  assert.equal(changed(), true, 'off');
  set({ ...on, name: 'fox-2' });
  assert.equal(changed(), true, 'another name');
  set(undefined, true);
  await publish();
  set(on, true);
  assert.equal(changed(), false, 'a novel kept out of lists has nothing about it in its file');
});

// The page's own code, with a bridge that takes its time.
function page(bridge) {
  let answer;
  const saved = [];
  const ctx = vm.createContext({
    ws: { novels: [{ slug: 'x', address: 'a', bridge }] }, saved,
    Bridge: { ...B, ask: () => new Promise((ok) => { answer = ok; }) },
    liveLink: () => NOVEL, isOnline: () => false,
    api: async (method, url, body) => { saved.push(body.bridge); },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'bridge.js'), 'utf8'), ctx);
  return { ctx, saved, say: (b) => answer(b) };
}
test('an answer that comes late never undoes what the author did meanwhile', async () => {
  const on = { service: S, name: 'fox', state: 'on', handle: '@fox@bridge.example.net' };
  for (const [what, next] of [['switched off', { ...on, off: true, state: 'waiting' }], ['taken back', null], ['another name', { ...on, name: 'fox-2', state: 'waiting' }]]) {
    for (const reloaded of [false, true]) {
      const p = page(on);
      const asking = p.ctx.tellBridges();
      const shown = p.ctx.ws.novels[0]; // what the switch on the page holds
      if (reloaded) p.ctx.ws = { novels: [{ slug: 'x', address: 'a', bridge: { ...on } }] };
      await p.ctx.saveBridge(shown, next);
      p.say({ ...on, followers: 3 });
      assert.equal(await asking, false);
      assert.deepEqual([p.saved, p.ctx.ws.novels[0].bridge], [[next], next], `${what}${reloaded ? ', the desk loaded again' : ''}`);
    }
  }
  const p = page(on);
  const asking = p.ctx.tellBridges();
  p.ctx.ws = { novels: [{ slug: 'x', address: 'a', bridge: { ...on, at: 'later' } }] };
  p.say({ ...on, followers: 3 });
  assert.equal(await asking, true);
  assert.equal(p.ctx.ws.novels[0].bridge.followers, 3, 'nothing happened meanwhile: it’s kept');
});
