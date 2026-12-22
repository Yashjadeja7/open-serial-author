'use strict';
// Readers & money: the desk talking to the author's own host (its /admin/api/*), here a pretend host
// that answers like host/lib/admin.mjs in the standard's repo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { handle } = require('../lib/api');
const HostAdmin = require('../lib/host-admin');
const { prepare } = require('../lib/publish');
const { exampleStore, readJson } = require('./helpers');

const SLUG = 'the-cartographers-fox';
const SELF = 'https://cartographers-fox.example/novel.json';
const KEY = 'admin-key-0123456789abcdefghij';
const NOW = '2026-11-29T12:00:00Z';

function fakeHost({ base = 'https://cartographers-fox.example/', key = KEY } = {}) {
  const calls = [];
  const sale = (id, created, gross, extra = {}) => ({ id, novel: SELF, action: 'unlock', title: `Sale ${id}`, what: { entry: 'the-toll-keeper' }, currency: 'USD', gross, fee: Math.round(gross * 0.1), net: gross - Math.round(gross * 0.1), status: 'paid', created, paid_at: created, reader: 'rd_a', link: 'ln_1', ...extra });
  const data = {
    overview: { site: 'https://cartographers-fox.example', novels: [{ novel: SELF, title: 'The Cartographer’s Fox', locked_entries: 1, locked_without_text: [] }], store: 'file', payments: { adapter: 'test', live: false }, fees: {} },
    sales: { items: [
      sale('sl_1', '2026-11-29T03:00:00Z', 500), // 08:30 on the 29th in India: today
      sale('sl_2', '2026-11-28T20:00:00Z', 300), // 01:30 on the 29th in India: today, though the 28th in UTC
      sale('sl_3', '2026-11-25T10:00:00Z', 1000),
      sale('sl_4', '2026-11-10T10:00:00Z', 250),
      sale('sl_5', '2026-11-20T10:00:00Z', 9900, { currency: 'INR' }),
      sale('sl_6', '2026-11-26T10:00:00Z', 700, { status: 'refunded', refunded_at: '2026-11-27T10:00:00Z' }),
      sale('sl_7', '2026-11-29T05:00:00Z', 400, { status: 'pending', paid_at: null }),
    ] },
    supporters: { items: [{ link: 'ln_1', level: 2, label: 'Subscriber' }, { link: 'ln_2', level: 1, label: 'Supporter' }, { link: 'ln_3', level: 1, label: 'Supporter' }] },
    comments: { items: [
      { id: 'c_1', novel: SELF, entry: 'the-toll-keeper', paragraph: 2, parent: null, author: { reader: 'rd_a', name: 'Mara' }, text: 'Loved it', published: '2026-11-29T01:00:00Z', hidden: false, pinned: false, deleted: null, likes: 2, reports: [] },
      { id: 'c_2', novel: SELF, entry: 'the-toll-keeper', paragraph: null, parent: null, author: { reader: 'rd_b', name: 'Troll' }, text: 'Spam', published: '2026-11-28T01:00:00Z', hidden: true, pinned: false, deleted: null, likes: 0, reports: [{ reason: 'spam' }] },
    ] },
    links: { items: [
      { id: 'ln_1', novel: SELF, status: 'active', created: '2026-11-01T00:00:00Z', grants: 2 },
      { id: 'ln_2', novel: SELF, status: 'active', created: '2026-11-02T00:00:00Z', grants: 1, suspected_leak: { at: '2026-11-20T00:00:00Z', addresses: 40 } },
    ] },
    reported: { views: 900, downloads: 30, supporters: 3, unlocks: 4, comments: 1, likes: 2, since: '2026-11-01T00:00:00Z', updated: '2026-11-29T11:00:00Z' },
  };
  const fetchFn = async (url, opts) => {
    calls.push({ url, ...opts });
    if (url.includes('down.example')) throw new TypeError('fetch failed');
    const u = new URL(url);
    assert.ok(url.startsWith(base), `only the host’s own address: ${url}`);
    const answer = (status, body) => ({ ok: status < 300, status, json: async () => body });
    if (opts.headers.Authorization !== `Bearer ${key}`) return answer(401, { error: 'invalid_token' });
    const path = u.pathname.slice(new URL(base).pathname.length);
    if (u.searchParams.get('novel') && u.searchParams.get('novel') !== SELF) return answer(404, { error: 'unknown_novel', error_description: 'That novel is not on this site.' });
    if (opts.method === 'GET') {
      const k = path.replace(/^admin\/api\//, '');
      return data[k] ? answer(200, data[k]) : answer(404, { error: 'not_found' });
    }
    return answer(200, { ok: true, path, body: opts.body ? JSON.parse(opts.body) : null });
  };
  return { fetchFn, calls, data };
}

function setup(address = 'https://cartographers-fox.example/') {
  const { store } = exampleStore();
  const p = store.getProject(SLUG);
  p.host = { address };
  store.saveProject(p);
  const host = fakeHost();
  const saved = new Map();
  const env = { mode: 'local', store, fetch: host.fetchFn, hostKeys: { where: '/keys/host-keys.json', get: (b) => saved.get(b) || null, set: (b, k) => (k ? saved.set(b, k) : saved.delete(b)) } };
  const req = (method, parts, body) => handle(env, { method, parts: ['novels', SLUG, 'host', ...parts], body, now: NOW });
  return { store, env, host, saved, req };
}

test('the admin key: kept by the platform (never in the workspace or sent back to the page)', async () => {
  const { req, saved, store } = setup();
  assert.deepEqual((await req('GET', [])).json, { address: 'https://cartographers-fox.example/', base: 'https://cartographers-fox.example/', hasKey: false, keyWhere: '/keys/host-keys.json', reported: null });
  await assert.rejects(req('PUT', ['key'], { key: 'short' }), /doesn’t look like an admin key/);
  assert.equal((await req('PUT', ['key'], { key: ` ${KEY} ` })).json.hasKey, true);
  assert.equal(saved.get('https://cartographers-fox.example/'), KEY);
  const info = (await req('GET', [])).json;
  assert.equal(info.hasKey, true);
  assert.ok(!JSON.stringify(info).includes(KEY));
  assert.ok(!JSON.stringify(store.getProject(SLUG)).includes(KEY));
  await req('PUT', ['key'], { key: '' });
  assert.equal(saved.size, 0, 'forgotten');
});

test('dashboard: money by the author’s own days, earnings per day, supporters by level, inbox and links', async () => {
  const { req } = setup();
  await req('PUT', ['key'], { key: KEY });
  const d = (await req('POST', ['dashboard'], { day: '2026-11-29', offset: -330 })).json; // India, UTC+5:30
  assert.equal(d.currency, 'USD', 'the currency with the most sales');
  assert.deepEqual(d.periods.today, [{ currency: 'USD', count: 2, gross: 800, fee: 80, net: 720 }]);
  assert.deepEqual(d.periods.week.map((t) => [t.currency, t.count, t.gross]), [['USD', 3, 1800]]);
  assert.deepEqual(d.periods.month.map((t) => [t.currency, t.count, t.gross]), [['USD', 4, 2050], ['INR', 1, 9900]]);
  assert.equal(d.days.length, 30);
  assert.equal(d.days[29].day, '2026-11-29');
  assert.equal(d.days[29].net, 720);
  assert.equal(d.days[25].net, 900, 'the 25th');
  assert.equal(d.days.reduce((t, x) => t + x.net, 0), 720 + 900 + 225);
  assert.equal(d.refunds, 1);
  assert.deepEqual(d.supporters, { total: 3, levels: [{ level: 2, label: 'Subscriber', count: 1 }, { level: 1, label: 'Supporter', count: 2 }] });
  assert.deepEqual(d.commentCounts, { all: 2, reported: 1, hidden: 1 });
  assert.equal(d.links[0].id, 'ln_2', 'possible leaks first');
  assert.deepEqual(d.linkCounts, { active: 2, suspected: 1 });
  assert.equal(d.sales.length, 7);
  assert.equal(d.reported.views, 900);
  // In UTC the late-evening sale belongs to the 28th.
  const utc = (await req('POST', ['dashboard'], { day: '2026-11-29', offset: 0 })).json;
  assert.deepEqual(utc.periods.today.map((t) => t.count), [1]);
});

test('moves: reply as the author, moderate, block, stop a link; ids can’t reach other addresses', async () => {
  const { req, host } = setup();
  await req('PUT', ['key'], { key: KEY });
  const r = (await req('POST', ['act'], { do: 'reply', entry: 'the-toll-keeper', parent: 'c_1', paragraph: 2, text: ' Thank you! ' })).json;
  assert.equal(r.path, 'admin/api/comments');
  assert.deepEqual(r.body, { novel: SELF, entry: 'the-toll-keeper', text: 'Thank you!', parent: 'c_1', paragraph: 2 });
  assert.equal((await req('POST', ['act'], { do: 'pin', id: 'c_1' })).json.path, 'admin/api/comments/c_1/pin');
  assert.equal((await req('POST', ['act'], { do: 'block', id: 'rd_b' })).json.path, 'admin/api/readers/rd_b/block');
  const revoked = (await req('POST', ['act'], { do: 'revoke', id: 'ln_2', reason: 'shared on a forum', restorable: true })).json;
  assert.equal(revoked.path, 'admin/api/links/ln_2/revoke');
  assert.deepEqual(revoked.body, { reason: 'shared on a forum', restorable: true });
  const before = host.calls.length;
  await assert.rejects(req('POST', ['act'], { do: 'hide', id: '../../sales/sl_1/refund' }), /isn’t a comment/);
  await assert.rejects(req('POST', ['act'], { do: 'revoke', id: 'c_1' }), /isn’t a link/);
  await assert.rejects(req('POST', ['act'], { do: 'refund', id: 'sl_1' }), /Unknown action/);
  await assert.rejects(req('POST', ['act'], { do: 'reply', entry: 'the-toll-keeper', text: '   ' }), /Write your answer/);
  assert.equal(host.calls.length, before, 'nothing sent');
  for (const c of host.calls) assert.equal(c.redirect, 'error');
});

test('use these numbers: saved into the novel and written as "reported" on the next publish', async () => {
  const { req, store } = setup();
  await req('PUT', ['key'], { key: KEY });
  const r = (await req('POST', ['use-numbers'])).json.reported;
  assert.deepEqual(r, { views: 900, downloads: 30, supporters: 3, unlocks: 4, comments: 1, likes: 2, since: '2026-11-01T00:00:00Z', updated: '2026-11-29T11:00:00Z' });
  assert.deepEqual(store.getProject(SLUG).novel.reported, r);
  const { built } = await prepare(store, { now: NOW, keysDir: '/nonexistent' });
  assert.deepEqual(readJson(built.files, 'cartographers-fox.example/novel.json').reported, r);
});

test('plain words when something is wrong: bad key, unreachable host, novel not there, unsafe address', async () => {
  const { req } = setup();
  await req('PUT', ['key'], { key: 'a-wrong-key-0123456789abcdef' });
  await assert.rejects(req('POST', ['dashboard'], { day: '2026-11-29' }), /didn’t accept this admin key/);
  const local = setup('http://127.0.0.1:7400/sites/cartographers-fox.example');
  assert.equal((await local.req('GET', [])).json.base, 'http://127.0.0.1:7400/sites/cartographers-fox.example/');
  const down = setup('https://down.example/');
  await down.req('PUT', ['key'], { key: KEY });
  await assert.rejects(down.req('POST', ['dashboard'], { day: '2026-11-29' }), (e) => e.status === 502 && /Couldn’t reach your host at down\.example/.test(e.message));
  // A novel the host doesn't have yet.
  const other = setup();
  await other.req('PUT', ['key'], { key: KEY });
  other.host.data.overview.novels = [];
  assert.equal((await other.req('POST', ['dashboard'], { day: '2026-11-29' })).json.missing, true);
  // Only https (or a test copy on this computer), never with a password in it.
  assert.throws(() => HostAdmin.hostBase('http://cartographers-fox.example/'), /must start with https/);
  assert.throws(() => HostAdmin.hostBase('https://me:pw@cartographers-fox.example/'), /Leave names and passwords out/);
  assert.equal(HostAdmin.adminUrl('https://h.example/x?y=1#z', 'sales', { novel: SELF }), `https://h.example/x/admin/api/sales?novel=${encodeURIComponent(SELF)}`);
});

test('fees for the price editors: the host’s own when it can be asked, typical ones otherwise', async () => {
  const { req, host, saved } = setup();
  assert.deepEqual((await req('GET', ['fees'])).json, { source: 'typical', why: 'no-key' });
  saved.set('https://cartographers-fox.example/', KEY);
  assert.deepEqual((await req('GET', ['fees'])).json, { source: 'typical', why: 'not-said' }, 'a host with no fees set');
  host.data.overview.fees = { platform: { percent: 5 }, payment: { percent: 2.9, fixed: { USD: 30, INR: 'x', usd: 1 } }, minimum: { USD: 50 }, secret: 'not passed on' };
  assert.deepEqual((await req('GET', ['fees'])).json, { source: 'host', fees: { platform: { percent: 5, fixed: {} }, payment: { percent: 2.9, fixed: { USD: 30 } }, minimum: { USD: 50 } } });
  saved.set('https://cartographers-fox.example/', 'wrong-key-0123456789abcdef');
  const wrong = (await req('GET', ['fees'])).json;
  assert.equal(wrong.source, 'typical');
  assert.equal(wrong.why, 'unreachable', 'a problem with the host never stops the price editor');
  const { store, env } = setup('');
  const p = store.getProject(SLUG);
  delete p.host;
  store.saveProject(p);
  assert.deepEqual((await handle(env, { method: 'GET', parts: ['novels', SLUG, 'host', 'fees'], now: NOW })).json, { source: 'typical', why: 'no-host' });
});
