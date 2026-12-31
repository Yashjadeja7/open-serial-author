'use strict';
// Putting novels online at the author's address in their account (lib/browser/account.js sends them).
//
// The files for every planned release are built and sealed now, on this device: what readers see today,
// and what they'll see from each date a chapter comes out. The account keeps them and shows the right
// ones by the clock. So chapters come out while the author sleeps, and the seal never leaves home.
//
//   prepare(env, { address, now })  -> { ok, problems, reports, versions: [{ from, files }], novels, … }
//   remember(env, made, now)        once they are online: what was published, now and later
//   adopt(env, now)                 planned releases whose time has come become "published"
//   state(env, now)                 for the screens: is it online, are there changes since, what's next
const crypto = require('crypto');
const { folderOf, entryStatus } = require('./build');
const History = require('./history');
const { about, pause } = require('./texts');
const { makeSeal } = require('./keyring');
const Bridge = require('./bridge');

const LIVE = 'live'; // the desk's record: { address, at, print, planned: [{ from, projects }] }
const MAX_VERSIONS = 60;
const T = (s) => Date.parse(s);
const isPretend = (url) => !url || /^https?:\/\/[^/]*\.example(\/|$)/.test(url);
const isoSeconds = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');

// ---------- the desk's memory of what readers have ----------

// `before`: the same novel one release earlier. Then only what differs is kept: a planned release changes a chapter or
// two, and a long novel can have dozens of them planned.
function memoryOf(p, before) {
  const old = new Map(((before && before.entries) || []).map((e) => [e.id, JSON.stringify(e.released)]));
  const { archives, ...publishing } = p.publishing;
  if (!before || JSON.stringify(archives) !== JSON.stringify((before.publishing || {}).archives)) publishing.archives = archives;
  return { slug: p.slug, publishing, released: Object.fromEntries(p.entries.filter((e) => e.released && old.get(e.id) !== JSON.stringify(e.released)).map((e) => [e.id, e.released])) };
}

// Writes only that memory into the saved novels, so nothing typed since is touched.
function applyMemory(store, m, { sent } = {}) {
  const p = store.getProject(m.slug);
  if (!p) return;
  p.publishing = { ...p.publishing, ...m.publishing };
  for (const e of p.entries) {
    if (m.released[e.id]) e.released = m.released[e.id];
    const before = sent && sent.entries.find((x) => x.id === e.id);
    if (before && e.pending && JSON.stringify(before.pending) === JSON.stringify(e.pending)) delete e.pending; // its note went out
  }
  store.saveProject(p);
}

function adopt(env, now) {
  const { store } = env;
  const live = store.getData(null, LIVE);
  if (!live || !(live.planned || []).some((v) => T(v.from) <= T(now))) return;
  const due = live.planned.filter((v) => T(v.from) <= T(now));
  for (const v of due) for (const m of v.projects) applyMemory(store, m); // each one builds on the one before
  live.planned = live.planned.filter((v) => T(v.from) > T(now));
  store.saveData(null, LIVE, live);
}

// ---------- addresses ----------

// Novels with no real address of their own live at the author's address. One the author keeps on their
// own website stays theirs, and isn't sent.
function settleAddresses(store, address) {
  const author = store.getAuthor() || {};
  const old = (store.getData(null, LIVE) || {}).address;
  const ours = (url) => isPretend(url) || url.startsWith(address) || Boolean(old && url.startsWith(old));
  if (ours(author.address)) { author.address = `${address}author.json`; store.saveAuthor(author); }
  const here = [];
  for (const slug of store.slugs()) {
    const p = store.getProject(slug);
    if (!ours(p.novel.address)) continue;
    here.push(slug);
    if (p.novel.address === `${address}${slug}/`) continue;
    p.novel.address = `${address}${slug}/`;
    store.saveProject(p);
  }
  return here;
}

// ---------- building ----------

const publicAt = (p, t) => p.entries.some((e) => entryStatus(e, t) === 'released') || Boolean(p.publishing && p.publishing.main);

// Every later moment something changes for readers: a chapter comes out, or early access ends.
function moments(projects, now) {
  const out = new Set();
  for (const { project } of projects) {
    for (const e of project.entries) {
      if (e.published && T(e.published) > T(now)) out.add(isoSeconds(e.published));
      if (e.published && e.access === 'locked' && e.free_on && T(e.free_on) > T(now)) out.add(isoSeconds(e.free_on));
    }
  }
  return [...out].sort((a, b) => T(a) - T(b));
}

// This address is for reading; it doesn't take payments. Said plainly, instead of asking for payment addresses.
function needsPayments(projects) {
  const problems = [];
  for (const { project: p } of projects) {
    const nv = p.novel;
    if (nv.connect && nv.connect.page && nv.connect.token) continue;
    for (const e of p.entries) {
      if (e.type === 'notice' || e.access !== 'locked' || !e.published) continue;
      problems.push({ level: 'error', slug: p.slug, entry: e.id, where: `${nv.title} › “${e.title}”`, message: 'It’s set to early access, but your address here can’t take payments yet. Set it to free.' });
    }
    if ((nv.offers || []).length) problems.push({ level: 'error', slug: p.slug, where: nv.title, message: 'It has things for sale (Earnings), but your address here can’t take payments yet. Remove them for now.' });
  }
  return problems;
}

async function prepare(env, { address, now }) {
  const { store } = env;
  adopt(env, now);
  const here = new Set(settleAddresses(store, address));
  const key = await env.keys.status(store.getAuthor());
  if ((!key.has || key.example) && env.signing !== 'unsupported') await makeSeal(env, now).catch(() => {});
  History.beforePublish(store, now);

  await store.open();
  const ws = store.load();
  let mine = ws.projects.filter((x) => here.has(x.project.slug));
  const root = folderOf(address);
  const pick = (files) => new Map([...files].filter(([p]) => p.startsWith(root) && !p.endsWith('.torrent')).map(([p, b]) => [p.slice(root.length), b]));

  const buildAt = (t, projects) => env.prepare(t, { ...ws, projects: projects.filter((x) => publicAt(x.project, t)) });
  const attempt = async (projects) => {
    const money = needsPayments(projects);
    const built = await buildAt(now, projects);
    return { built, problems: [...money, ...built.problems.filter((p) => !(money.length && /payment host/.test(p.message)))] };
  };
  let { built: first, problems } = await attempt(mine);
  // A novel that isn't online yet and still has something to fix doesn't hold up the others.
  const live = new Set((store.getData(null, LIVE) || {}).novels || []);
  const errors = problems.filter((p) => p.level === 'error');
  const broken = new Set(errors.map((p) => p.slug));
  const held = [];
  const rest = mine.filter((x) => !broken.has(x.project.slug) && publicAt(x.project, now));
  if (errors.length && rest.length && [...broken].every((slug) => slug && !live.has(slug))) {
    for (const slug of broken) held.push({ slug, title: store.getProject(slug).novel.title, problems: errors.filter((p) => p.slug === slug) });
    mine = mine.filter((x) => !broken.has(x.project.slug));
    ({ built: first, problems } = await attempt(mine));
  }
  const result = { ok: !problems.some((p) => p.level === 'error'), problems, reports: first.built.reports, address, notPlanned: [], held };
  if (!result.ok) return result;

  // Each planned release is built on top of the one before it, so revisions and archives add up.
  const step = (projects, built) => { const by = new Map(built.projects.map((p) => [p.slug, p])); return projects.map((x) => (by.has(x.project.slug) ? { ...x, project: by.get(x.project.slug) } : x)); };
  let projects = step(mine, first.built);
  result.versions = [{ from: null, files: pick(first.built.files), projects: first.built.projects.map((p) => memoryOf(p)) }];
  for (const from of moments(mine, now).slice(0, MAX_VERSIONS - 1)) {
    await pause(); // the page stays usable meanwhile
    const r = await buildAt(from, projects);
    const bad = r.problems.filter((p) => p.level === 'error');
    if (bad.length) { result.notPlanned.push({ from, problems: bad }); break; } // an empty chapter, most often: later ones wait for it
    const before = new Map(projects.map((x) => [x.project.slug, x.project]));
    projects = step(projects, r.built);
    result.versions.push({ from, files: pick(r.built.files), projects: r.built.projects.map((p) => memoryOf(p, before.get(p.slug))) });
  }
  result.authorMemory = first.built.authorMemory;
  result.sent = mine.map((x) => x.project);
  result.print = printOf(store, mine.map((x) => x.project.slug));
  result.novels = first.built.reports.filter((r) => r.self).map((r) => ({ slug: r.slug, title: r.title, self: r.self, page: r.self.replace(/novel\.json$/, ''), released: r.released, scheduled: r.scheduled }));
  return result;
}

// ---------- after they are online ----------

function remember(env, made, now) {
  const { store } = env;
  const sent = new Map(made.sent.map((p) => [p.slug, p]));
  for (const m of made.versions[0].projects) applyMemory(store, m, { sent: sent.get(m.slug) });
  if (made.authorMemory) store.saveAuthor({ ...store.getAuthor(), publishing: made.authorMemory });
  store.saveData(null, LIVE, { address: made.address, at: now, print: made.print, novels: made.novels.map((n) => n.slug), planned: made.versions.slice(1).map(({ from, projects }) => ({ from, projects })) });
  History.afterPublish(store, now);
}
function forget(env) {
  const live = env.store.getData(null, LIVE);
  if (live) env.store.saveData(null, LIVE, { address: live.address, at: null, planned: [] });
}

// A fingerprint of everything readers could notice, to tell "there are changes that aren't online yet".
function printOf(store, slugs) {
  const h = crypto.createHash('sha256');
  const add = (v) => h.update(`${JSON.stringify(v)}\n`);
  const { keys, signingKey, handover, publishing, ...author } = store.getAuthor() || {};
  add([author, signingKey]);
  for (const slug of [...slugs].sort()) {
    const p = store.getProject(slug);
    if (!p) continue;
    const out = p.entries.filter((e) => e.published);
    add([slug, p.novel, p.copies, p.glossary, out.map(({ released, pending, target, ...e }) => e)]);
    add(out.map((e) => about(store.getText(slug, e.id)).hash));
    const bridge = !p.novel.unlisted && Bridge.extension(p.bridge); // it goes into the novel file. Nothing is added without it, so a desk that never had it has no "changes"
    if (bridge) add(bridge);
  }
  return h.digest('hex');
}

function state(env, now) {
  const { store } = env;
  const live = store.getData(null, LIVE);
  if (!live || !live.at) return { online: false };
  const here = store.slugs().filter((s) => { const a = (store.getProject(s).novel || {}).address || ''; return isPretend(a) || a.startsWith(live.address); });
  const next = (live.planned || []).map((v) => v.from).find((t) => T(t) > T(now)) || null;
  const listed = new Set(live.novels || []);
  const hidden = here.filter((s) => !listed.has(s) && !store.getProject(s).entries.some((e) => e.published)); // only drafts: not a change
  return { online: true, address: live.address, at: live.at, novels: live.novels || [], next, changed: live.print !== printOf(store, here) && printOf(store, here.filter((s) => !hidden.includes(s))) !== live.print };
}

module.exports = { prepare, remember, forget, adopt, state, moments, isPretend, MAX_VERSIONS };
