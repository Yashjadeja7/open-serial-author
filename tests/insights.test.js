'use strict';
// What the numbers mean (lib/insights.js), and how they get to the desk.
const { test } = require('node:test');
const assert = require('node:assert');
const I = require('../lib/insights');
const HostAdmin = require('../lib/host-admin');
const { build } = require('../lib/build');

const now = Date.parse('2026-12-23T12:00:00Z');
const entries = [1, 2, 3, 4].map((n) => ({ id: `c${n}`, type: 'chapter', number: n, title: `Chapter ${n}`, published: `2026-11-0${n}T10:00:00Z` }));

test('the times to choose from: weeks, months, everything, from the day counting began', () => {
  assert.strictEqual(I.weekName(Date.parse('2027-01-01T00:00:00Z')), '2026-W53');
  assert.strictEqual(I.weekName(Date.parse('2026-01-01T00:00:00Z')), '2026-W01');
  assert.deepStrictEqual(I.periods('2026-11-10T00:00:00Z', now).map((p) => p.name), ['2026-W52', '2026-W51', '2026-12', '2026-11', 'all']);
  assert.deepStrictEqual(I.periods('2026-12-22T00:00:00Z', now).map((p) => p.name), ['2026-W52', '2026-12'], 'nothing to look back on yet');
  assert.strictEqual(I.periods('2026-12-22T00:00:00Z', now)[0].before, null);
});

test('where readers stop: only a real loss, only chapters that had time to be found', () => {
  const file = (n) => ({ chapters: n.map((opens, i) => ({ entry: `c${i + 1}`, ...(opens === null ? { few: ['opens'] } : { opens }) })) });
  const stop = (n, list = entries, at = now) => { const s = I.biggestStop(I.perChapter(file(n), list), list, at); return s && [s.from.id, s.to.id]; };
  assert.deepStrictEqual(stop([200, 180, 90, 85]), ['c2', 'c3']);
  assert.strictEqual(stop([200, 150, 130, 120]), null, 'a slow slope is normal');
  assert.strictEqual(stop([9, 3, 1, 1]), null, 'too few to say');
  assert.strictEqual(stop([200, 190, 180, 20], entries, Date.parse('2026-11-10T00:00:00Z')), null, 'too new to say');
  assert.deepStrictEqual(stop([200, 190, null, 20]), ['c2', 'c4'], 'a chapter without a number is stepped over');
  assert.strictEqual(I.perChapter(file([200, null]), entries).list[1].value, null, 'too few is never zero');
  const p = I.perChapter({ chapters: [{ entry: 'c1', opens: 90, starts: 40 }] }, entries);
  assert.ok(p.readers && p.list[0].value === 40, 'readers when the file knows them');
});

test('when they read: moved to the author’s clock', () => {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  grid[4][14] = 30; grid[4][15] = 40; grid[4][16] = 30; // Friday, 14:00 to 17:00 world time
  const india = I.localHours(grid, -330);
  assert.deepStrictEqual([I.busiest(india).day, I.busiest(india).from, I.busiest(india).to], [4, 20, 23]);
  const late = I.localHours(grid, 60 * -10); // ten hours ahead: Saturday morning
  assert.deepStrictEqual([I.busiest(late).day, I.busiest(late).from], [5, 0]);
  assert.strictEqual(I.localHours(undefined), null);
});

test('a link of its own for each place: only its tag is published', async () => {
  assert.strictEqual(I.tagOf('  My Newsletter! '), 'my-newsletter');
  assert.strictEqual(I.tagOf('Été à Paris'), 'ete-a-paris');
  assert.match(I.tagOf('x'.repeat(80)), /^x{32}$/);
  const project = { slug: 'n', created: '2026-11-01T00:00:00Z', novel: { id: 'urn:uuid:6b1e7a4e-2c1b-4d6e-9f3a-8b0c1d2e3f41', title: 'N', language: 'en', status: 'ongoing', address: 'https://n.example/', summary: 'x', rating: 'all', campaigns: [{ tag: 'my-newsletter', name: 'My newsletter, the paid one' }, { tag: 'NOT OK' }] }, entries: [{ id: 'c1', type: 'chapter', number: 1, title: 'One', published: '2026-11-01T00:00:00Z', access: 'free', notes: [] }], copies: {}, publishing: {} };
  const r = await build({ author: null, projects: [{ project, texts: new Map([['c1', 'Hello.\n']]), files: new Map() }] }, { now: '2026-12-01T00:00:00Z' });
  const novel = JSON.parse(r.files.get('n.example/novel.json').toString());
  assert.deepStrictEqual(novel.campaigns, ['my-newsletter']);
  assert.ok(!r.files.get('n.example/novel.json').toString().includes('paid one'));
});

test('the host’s key goes only to the host the author typed', async () => {
  const asked = [];
  const fetchFn = (analytics) => async (url, o) => { asked.push([url, o.headers.Authorization]); return new Response(JSON.stringify(/overview/.test(url) ? { novels: [{ novel: 'https://n.example/novel.json', analytics }] } : { kind: 'analytics', chapters: [] }), { status: 200 }); };
  const conn = { address: 'https://h.example/', key: 'k'.repeat(20) };
  const q = { novel: 'https://n.example/novel.json', period: '2026-W51' };
  const r = await HostAdmin.numbers(fetchFn({ url: 'https://h.example/analytics/n', since: '2026-12-01T00:00:00Z' }), conn, q);
  assert.strictEqual(r.since, '2026-12-01T00:00:00Z');
  assert.strictEqual(asked[1][0], 'https://h.example/analytics/n?period=2026-W51');
  asked.length = 0;
  await assert.rejects(HostAdmin.numbers(fetchFn({ url: 'https://evil.example/analytics/n' }), conn, q), /another website/);
  assert.strictEqual(asked.length, 1);
  assert.deepStrictEqual(await HostAdmin.numbers(fetchFn(undefined), conn, q), { none: true });
  await assert.rejects(HostAdmin.numbers(fetchFn({ url: 'https://h.example/a' }), conn, { ...q, period: '../x' }), /Not a week/);
});
