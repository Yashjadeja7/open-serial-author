'use strict';
// Getting a novel found: asking Discover and clubs to list it (lib/clubs.js), and what's kept and published.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/clubs');
const { handle } = require('../lib/api');
const { build } = require('../lib/build');
const { exampleStore, readJson } = require('./helpers');

const NOVEL = 'https://fox.example.net/novel.json';
const S = 'https://clubs.example.net/';
// A stand-in for the club service: pages by address, and what each POST answers.
function service(pages, answers) {
  const asked = [];
  const fetch = async (url, { method = 'GET', body } = {}) => {
    if (method === 'POST') { asked.push([url, JSON.parse(body)]); const [status, r] = answers(url); return new Response(JSON.stringify(r), { status }); }
    const page = pages[url];
    return new Response(page === undefined ? 'no' : typeof page === 'string' ? page : JSON.stringify(page), { status: page === undefined ? 404 : 200 });
  };
  return { fetch, asked, service: S };
}
const club = { kind: 'directory', name: 'Night Readers', submit: 'add', adding: 'anyone' };
const pages = {
  [`${S}482913`]: `<html><head><link rel="alternate" type="application/vnd.openserial+json" href="${S}c/482913/" title="x"></head>`,
  [`${S}c/482913/`]: club,
  [`${S}c/111111/`]: { ...club, adding: 'owner' },
  [`${S}.well-known/openserial-directory.json`]: { kind: 'directory', name: 'Open Serial', submit: `${S}c/100000/add` },
};

test('a club is found by its code, with or without a space, or by its link', async () => {
  const s = service(pages);
  for (const typed of ['482913', ' 482 913 ', '482-913', `${S}482913`, `${S}c/482913/`]) assert.deepEqual((await C.find(typed, s)).club, { address: `${S}c/482913/`, name: 'Night Readers', submit: `${S}c/482913/add` }, typed);
  assert.match((await C.find('999999', s)).error, /No club/);
  assert.match((await C.find('12', s)).error, /six numbers/);
  assert.match((await C.find('hello there', s)).error, /code or a link/);
  assert.match((await C.find(`${S}c/111111/`, s)).error, /Only the person/);
  assert.match((await C.find('482913', { ...s, fetch: async () => { throw new Error('offline'); } })).error, /Couldn’t reach/);
});

test('each place is asked again by itself until the novel is in, and only its address is sent', async () => {
  let online = false;
  const s = service(pages, (url) => (!online ? [422, { error: 'not-reachable', message: 'x' }] : /100000/.test(url) ? [200, { state: 'listed' }] : [200, { state: 'waiting', why: 'same-title' }]));
  let clubs = [{ address: C.DISCOVER, name: 'Discover' }, { address: `${S}c/482913/`, name: 'Night Readers', submit: `${S}c/482913/add` }];
  const at = Date.parse('2026-12-22T12:00:00Z');
  clubs = await C.announce(clubs, NOVEL, { ...s, now: at });
  assert.deepEqual(clubs.map((c) => c.state), ['offline', 'offline']);
  assert.deepEqual(s.asked.sort(), [[`${S}c/100000/add`, { novel: NOVEL }], [`${S}c/482913/add`, { novel: NOVEL }]]);
  assert.equal(await C.announce(clubs, NOVEL, { ...s, now: at + 60e3 }), null, 'not every minute');
  online = true;
  clubs = await C.announce(clubs, NOVEL, { ...s, now: at + 11 * 60e3 });
  assert.deepEqual(clubs.map((c) => c.state), ['listed', 'waiting']);
  assert.match(clubs[1].words, /same title/);
  s.asked.length = 0;
  await C.announce(clubs, NOVEL, { ...s, now: at + 60 * 60e3 });
  assert.equal(s.asked.length, 1, 'a place it is in isn’t asked again');
  assert.equal(await C.announce(clubs, null, s), null, 'a pretend address is never sent');
});

test('where a novel should be found is kept on the desk and never published; "keep it out" is', async () => {
  const { store } = exampleStore();
  const env = { mode: 'local', store, exported: () => false, keys: { status: async () => ({ has: false }) } };
  const slug = store.slugs()[0];
  const clubs = [{ address: C.DISCOVER, name: 'Discover', state: 'listed' }];
  const before = store.getProject(slug);
  await handle(env, { method: 'PUT', parts: ['novels', slug], body: { clubs }, now: '2026-12-22T12:00:00Z' });
  assert.deepEqual(store.getProject(slug).clubs, clubs);
  assert.deepEqual(store.getProject(slug).entries.map((e) => e.id), before.entries.map((e) => e.id));
  const files = async () => (await build(store.load(), { now: new Date('2026-12-22T12:00:00Z') })).files;
  const novelFile = async () => { const f = await files(); return readJson(f, [...f.keys()].find((k) => /novel\.json$/.test(k))); };
  const out = await novelFile();
  assert.ok(!('clubs' in out) && !('unlisted' in out));
  const p = store.getProject(slug);
  p.novel.unlisted = true;
  store.saveProject(p);
  assert.equal((await novelFile()).unlisted, true);
});

test('the club service’s address: https, or this computer while testing', () => {
  assert.equal(C.clubsUrl(''), C.DEFAULT_CLUBS_URL);
  assert.equal(C.clubsUrl('javascript:alert(1)'), C.DEFAULT_CLUBS_URL);
  assert.equal(C.clubsUrl('https://clubs.example.net'), 'https://clubs.example.net/');
  assert.equal(C.clubsUrl('http://localhost:7300/'), 'http://localhost:7300/');
});
