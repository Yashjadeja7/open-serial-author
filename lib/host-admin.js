'use strict';
// The author's own host, seen from the desk: its author's API (/admin/api/* of the reference host,
// host/lib/admin.mjs in the standard's repo), reached with the admin key the author gave. Both versions
// use this the same way: `fetchFn` is Node's fetch on a computer and the browser's in the web version.
// The key is sent only to the host address the author typed, and only in the Authorization header.
//
// dashboard() turns the host's answers into what the desk shows: money in and out for today, the last 7
// and the last 30 days (by the author's own calendar), earnings per day, supporters by level, recent
// sales, the comments inbox, personal links and the numbers for the novel file's "reported".

const TIMEOUT_MS = 15000;
const MAX_ITEMS = 300; // comments, links and sales shown at once

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// The host's address as a base for its API: https://, or a test copy on this computer over http.
function hostBase(address) {
  let u;
  try { u = new URL(String(address || '').trim()); } catch { throw fail(400, 'Your host’s address isn’t a web address. Give it in Readers & money.'); }
  const local = u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (u.protocol !== 'https:' && !local) throw fail(400, 'Your host’s address must start with https:// (http:// only for a test copy on this computer).');
  if (u.username || u.password) throw fail(400, 'Leave names and passwords out of your host’s address.');
  u.search = '';
  u.hash = '';
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.href;
}

function adminUrl(address, path, query = {}) {
  const u = new URL(`admin/api/${path}`, hostBase(address));
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return u.href;
}

// One request to the author's API. Problems come back in plain words, with the status to answer.
async function call(fetchFn, { address, key }, method, path, { query, body } = {}) {
  if (!key) throw fail(400, 'Add your host’s admin key first.');
  const url = adminUrl(address, path, query);
  const where = new URL(url).host;
  let res;
  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    res = await fetchFn(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
    });
  } catch {
    throw fail(502, `Couldn’t reach your host at ${where}. Check its address, that it’s running, and your connection.`);
  }
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.ok) return data;
  const said = data && (data.error_description || data.error);
  if (res.status === 401) throw fail(401, 'Your host didn’t accept this admin key. Check it, or make a new one on your host.');
  if (res.status === 404 && data && data.error === 'not_found' && /admin API is off/.test(said || '')) throw fail(409, 'Your host’s admin API is off: give it an admin key in its settings first.');
  if (res.status === 404 && data && data.error === 'unknown_novel') throw fail(404, 'Your host doesn’t have this novel yet. Publish, then give your host the new files.');
  if (res.status === 429) throw fail(429, 'Your host asks to slow down. Try again in a minute.');
  throw fail(res.status >= 500 ? 502 : res.status, said ? `Your host said: ${said}` : `Your host answered with an error (${res.status}).`);
}

// "YYYY-MM-DD" of a moment on the author's calendar: `offset` is Date#getTimezoneOffset() (minutes).
const dayOf = (isoTime, offset = 0) => new Date(Date.parse(isoTime) - offset * 60000).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function sumBy(sales) {
  const by = new Map();
  for (const s of sales) {
    const t = by.get(s.currency) || { currency: s.currency, count: 0, gross: 0, fee: 0, net: 0 };
    t.count++;
    t.gross += s.gross || 0;
    t.fee += s.fee || 0;
    t.net += s.net || 0;
    by.set(s.currency, t);
  }
  // Amounts in different currencies can't be compared, so the one with the most sales comes first.
  return [...by.values()].sort((a, b) => b.count - a.count || b.gross - a.gross || (a.currency < b.currency ? -1 : 1));
}

// Everything the dashboard shows, for one novel. `day` is today on the author's calendar.
async function dashboard(fetchFn, conn, { novel, day, offset = 0 }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw fail(400, 'Bad day.');
  offset = Math.max(-900, Math.min(900, Number(offset) || 0));
  const overview = await call(fetchFn, conn, 'GET', 'overview');
  const here = (overview.novels || []).find((n) => n.novel === novel);
  const base = { site: overview.site, payments: overview.payments || null, fees: overview.fees || null };
  if (!here) return { ...base, missing: true, novels: (overview.novels || []).map((n) => n.novel) };
  const q = { query: { novel } };
  const [sales, supporters, comments, links, reported] = await Promise.all([
    call(fetchFn, conn, 'GET', 'sales', q),
    call(fetchFn, conn, 'GET', 'supporters', q),
    call(fetchFn, conn, 'GET', 'comments', q),
    call(fetchFn, conn, 'GET', 'links', q),
    call(fetchFn, conn, 'GET', 'reported', q),
  ]);
  const all = (sales.items || []).filter((s) => s.novel === novel || (s.what && s.what.author_wide));
  const paid = all.filter((s) => s.status === 'paid' && (s.paid_at || s.created));
  const local = (s) => dayOf(s.paid_at || s.created, offset);
  const since = (n) => paid.filter((s) => local(s) > addDays(day, -n) && local(s) <= day);
  const month = since(30);
  const currency = (sumBy(month)[0] || sumBy(paid)[0] || {}).currency || null;
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = addDays(day, -i);
    days.push({ day: d, net: month.filter((s) => s.currency === currency && local(s) === d).reduce((t, s) => t + (s.net || 0), 0) });
  }
  const levels = new Map();
  for (const s of supporters.items || []) {
    const k = `${s.level || 0}|${s.label || 'Reader'}`;
    const l = levels.get(k) || { level: s.level || 0, label: s.label || 'Reader', count: 0 };
    l.count++;
    levels.set(k, l);
  }
  const commentList = (comments.items || []).slice(0, MAX_ITEMS);
  const linkList = (links.items || []).sort((a, b) => Boolean(b.suspected_leak) - Boolean(a.suspected_leak) || Date.parse(b.created) - Date.parse(a.created)).slice(0, MAX_ITEMS);
  return {
    ...base,
    novel: here,
    day,
    currency,
    periods: { today: sumBy(since(1)), week: sumBy(since(7)), month: sumBy(month) },
    refunds: all.filter((s) => s.status === 'refunded' && s.refunded_at && dayOf(s.refunded_at, offset) > addDays(day, -30)).length,
    days,
    supporters: { total: (supporters.items || []).length, levels: [...levels.values()].sort((a, b) => b.level - a.level) },
    sales: all.slice(0, 20),
    salesTotal: all.length,
    comments: commentList,
    commentCounts: {
      all: (comments.items || []).length,
      reported: (comments.items || []).filter((c) => (c.reports || []).length && !c.deleted).length,
      hidden: (comments.items || []).filter((c) => c.hidden).length,
    },
    links: linkList,
    linkCounts: {
      active: (links.items || []).filter((l) => l.status === 'active').length,
      suspected: (links.items || []).filter((l) => l.suspected_leak && l.status === 'active').length,
    },
    reported,
  };
}

// The author's moves: answer or moderate a comment, block a reader, stop a personal link.
const MODERATE = ['hide', 'unhide', 'pin', 'unpin', 'delete'];
const ID = { comment: /^c_[A-Za-z0-9_-]{1,80}$/, reader: /^rd_[A-Za-z0-9_-]{1,80}$/, link: /^ln_[A-Za-z0-9_-]{1,80}$/ };
const ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
function checkId(kind, id) {
  if (!ID[kind].test(String(id || ''))) throw fail(400, `That isn’t a ${kind} on your host.`);
  return id;
}
async function act(fetchFn, conn, novel, a = {}) {
  if (MODERATE.includes(a.do)) return call(fetchFn, conn, 'POST', `comments/${checkId('comment', a.id)}/${a.do}`, { body: {} });
  if (a.do === 'block' || a.do === 'unblock') return call(fetchFn, conn, 'POST', `readers/${checkId('reader', a.id)}/${a.do}`, { body: {} });
  if (a.do === 'reply') {
    const text = String(a.text || '').trim();
    if (!text) throw fail(400, 'Write your answer first.');
    if (text.length > 10000) throw fail(400, 'That answer is too long (10,000 characters at most).');
    if (!ENTRY_ID.test(String(a.entry || ''))) throw fail(400, 'Say which chapter the comment is on.');
    const body = { novel, entry: a.entry, text };
    if (a.parent) body.parent = checkId('comment', a.parent);
    if (Number.isInteger(a.paragraph) && a.paragraph > 0) body.paragraph = a.paragraph;
    return call(fetchFn, conn, 'POST', 'comments', { body });
  }
  if (a.do === 'revoke') {
    return call(fetchFn, conn, 'POST', `links/${checkId('link', a.id)}/revoke`, { body: { reason: String(a.reason || 'stopped by the author').slice(0, 500), restorable: a.restorable !== false } });
  }
  throw fail(400, 'Unknown action.');
}

// The author's numbers for one period (community §7). The overview says where they are; the key only goes to
// the address the author typed.
async function numbers(fetchFn, conn, { novel, period }) {
  const overview = await call(fetchFn, conn, 'GET', 'overview');
  const here = (overview.novels || []).find((n) => n.novel === novel);
  if (!here) throw fail(404, 'Your host doesn’t have this novel yet. Publish, then give your host the new files.');
  if (!here.analytics || !here.analytics.url) return { none: true };
  const url = new URL(here.analytics.url, conn.address);
  if (url.origin !== new URL(conn.address).origin) throw fail(502, 'Your host points to another website for its numbers, so the desk didn’t ask there.');
  return readNumbers(await fetchFn(ask(url.href, period), { headers: { Authorization: `Bearer ${conn.key}`, Accept: 'application/json' }, redirect: 'error', credentials: 'omit', cache: 'no-store' }), here.analytics.since);
}
const ask = (url, period) => { const u = new URL(url); if (!/^(\d{4}-W\d{2}|\d{4}-\d{2}|all)$/.test(String(period || ''))) throw fail(400, 'Not a week or a month.'); u.searchParams.set('period', period); return u.href; };
// What came back, for the page: { since, file } or { since, file: null } when there is nothing for that time yet.
async function readNumbers(res, since) {
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.ok && data && data.kind === 'analytics') return { since: since || null, file: data };
  if (res.status === 404) return { since: since || null, file: null };
  throw fail(res.status === 401 ? 401 : 502, (data && data.error_description) || `The numbers didn’t come through (${res.status}). Try again in a minute.`);
}

// The numbers for the novel file's "reported" (community 4.3), as the host counts them.
async function reportedNumbers(fetchFn, conn, novel) {
  const r = await call(fetchFn, conn, 'GET', 'reported', { query: { novel } });
  const out = {};
  for (const k of ['views', 'downloads', 'supporters', 'unlocks', 'comments', 'likes']) if (Number.isInteger(r[k]) && r[k] >= 0) out[k] = r[k];
  if (r.since && !Number.isNaN(Date.parse(r.since))) out.since = r.since;
  out.updated = r.updated && !Number.isNaN(Date.parse(r.updated)) ? r.updated : new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return out;
}

// The fees the host says it takes (its overview's `fees`), for the price editors' small-price warning
// (lib/fees.js). Only the parts lib/fees.js reads are passed on; an empty answer means "not said".
const feeParts = (f) => {
  if (!f || typeof f !== 'object') return null;
  const money = (m) => Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {}).filter(([c, n]) => /^[A-Z]{3}$/.test(c) && Number.isInteger(n) && n >= 0));
  const part = (x) => (x && typeof x === 'object' ? { percent: Math.max(0, Math.min(100, Number(x.percent) || 0)), fixed: money(x.fixed) } : undefined);
  const out = { platform: part(f.platform), payment: part(f.payment), minimum: f.minimum ? money(f.minimum) : undefined };
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return Object.keys(out).length ? out : null;
};
async function fees(fetchFn, conn) {
  const overview = await call(fetchFn, conn, 'GET', 'overview');
  return feeParts(overview.fees);
}

module.exports = { numbers, ask, readNumbers, hostBase, adminUrl, call, dashboard, act, reportedNumbers, dayOf, fees, feeParts };
