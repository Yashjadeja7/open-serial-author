'use strict';
// Turns the author's workspace into the public files, ready to upload. Does every publishing chore:
// release times, revisions, fingerprints, word counts, archives, total_entries, the author profile's
// novel list, signatures and the permanent-copy bundle.
//
// build(workspace, { now, key }) never touches the disk. It returns the files to write, plus the
// updated projects (their "publishing" memory: what was released, archive contents, last dates),
// which the caller saves only after a successful export.
const path = require('path');
const md = require('./vendor/serial-markdown');
const { sign } = require('./vendor/integrity');
const { about, ready, hashOf, normalizeText } = require('./texts');
const { unlockOptions } = require('./vendor/offers');
const { writeZip } = require('./zip');
const pages = require('./pages');
const { cleanPicture } = require('./images');
const Glossary = require('./glossary');
const Rights = require('./rights');
const Strip = require('./strip');
const { sizeOf } = require('./picture-size');
const Bridge = require('./bridge');

const SPEC = '1.0';
const DEFAULTS = { mainLimit: 200, archiveSize: 100 };
const T = (s) => Date.parse(s);
const iso = (d) => new Date(d).toISOString().replace(/\.\d+Z$/, 'Z');
const json = (o) => Buffer.from(JSON.stringify(o, null, 2) + '\n', 'utf8');

// permanence 4.4: every change to a sealed file comes with a later `updated`, even two within one second or
// after the device's clock was set back.
const later = (nowIso, before) => (before && T(nowIso) <= T(before) ? iso(T(before) + 1000) : nowIso);

// "https://me.example/lamp/" -> folder "me.example/lamp/" inside the export folder.
function folderOf(url) {
  const u = new URL(url);
  return u.host.replace(/:/g, '_') + u.pathname.replace(/[^/]*$/, '');
}

const typeOf = (e) => e.type || 'chapter';
const entryWord = (e) => (typeOf(e) === 'notice' ? 'Notice' : typeOf(e) === 'extra' ? e.label || 'Side story' : `Chapter ${e.number}`);
const whereEntry = (p, e) => `${p.novel.title || p.slug} › ${entryWord(e)} “${e.title || 'untitled'}”`;

// Release order: by release time, then number. Notices have no number.
const releaseOrder = (a, b) => T(a.published) - T(b.published) || (a.number ?? Infinity) - (b.number ?? Infinity) || (a.id < b.id ? -1 : 1);

// Where a project entry stands at time `now`.
function entryStatus(e, now) {
  if (!e.published) return 'draft';
  if (T(e.published) > T(now)) return 'scheduled';
  return 'released';
}

function addFile(files, problems, p, bytes, where) {
  const old = files.get(p);
  if (old && !old.equals(bytes)) problems.push({ level: 'error', where, message: `Two things want to be published at the same place (${p}). Give each novel its own address.` });
  files.set(p, bytes);
}

// Every published picture loses its hidden details (camera, dates, GPS location) first (identity 2.5).
const pictures = new WeakMap(); // each picture is cleaned once, however often the novel is built
function publishPicture(name, bytes, problems, where, cleaned) {
  let r = pictures.get(bytes);
  if (!r) pictures.set(bytes, (r = cleanPicture(name, bytes)));
  if (r.unsupported) problems.push({ level: 'error', where, message: `The picture “${name}”: ${r.reason}, so hidden details inside it (like where a photo was taken) can’t be removed. Save it as a PNG, JPEG, WebP or GIF and add it again.` });
  if (r.rotated) problems.push({ level: 'warning', where, message: `The picture “${name}” was taken turned sideways. After its hidden details are removed it may show turned. If it does, turn it in a photo program, save, and add it again.` });
  if (r.removed.length && cleaned) cleaned.add(name);
  return r.bytes;
}

// A comic (drafts D10): the picture list of one chapter, for readers' apps. It says how big each picture is, so nothing
// moves while they load, its fingerprint, and what is said in it (lib/strip.js reads that from the description).
// bytesOf(src): the picture as it is published. page(src): where a page belongs, if the author said so. Returns { items, size }, or null without pictures.
function pictureList(text, bytesOf, problem, { sealed = true, page = () => undefined } = {}) {
  const items = new Map();
  let size = 0;
  for (const { src: link, alt } of Strip.toBlocks(text)) {
    const src = link && path.posix.normalize(link);
    const bytes = src !== undefined && !items.has(src) && bytesOf(src);
    if (!bytes) continue; // text, the same picture again, or one that is missing (said already)
    const wh = sizeOf(bytes);
    if (!wh) { problem('error', `The picture “${src.split('/').pop()}” doesn’t say how big it is. Save it as a PNG or JPEG and add it again.`); continue; }
    if (Math.max(wh.width, wh.height) > Strip.MAX_SIDE || bytes.length > 2 * 1024 * 1024) problem('warning', `The picture “${src.split('/').pop()}” is over ${Strip.MAX_SIDE} pixels or 2 MB, and some phones can’t show it. Take it out and add it again: the desk cuts it into slices.`);
    const transcript = Strip.transcriptOf(alt);
    const at = page(src);
    items.set(src, { url: src, ...wh, ...(at ? { page: at } : {}), ...(sealed ? { hash: hashOf(bytes) } : {}), ...(transcript ? { transcript } : {}) });
    size += bytes.length;
  }
  if (!items.size) return null;
  const silent = [...items.values()].filter((i) => !i.transcript).length;
  if (silent) problem('warning', `${silent === items.size ? (silent === 1 ? 'Its picture has' : `Its ${silent} pictures have`) : `${silent} of ${items.size} pictures ${silent === 1 ? 'has' : 'have'}`} no words yet. Write what is said and what happens under “What’s said”, for readers who can’t see ${silent === 1 ? 'it' : 'them'}, for search and for translation.`);
  return { items: [...items.values()], size };
}
const listFile = (list) => json({ spec: SPEC, kind: 'pictures', items: list.items });

// The author's own Open Serial host (host/ in the standard's repo) runs this novel's site: sales and
// sign-in through its connect pages (monetization §7), comments through its API (community §2). Readers
// always reach it at the novel's own site, whatever address the desk uses to talk to it.
function hostAddresses(self) {
  const origin = new URL(self).origin;
  return { connect: { page: `${origin}/unlock`, token: `${origin}/unlock/token` }, comments: { api: new URL('api/comments', self).href } };
}
const usesHost = (p) => Boolean(p.host && String(p.host.address || '').trim());
// A local test copy of the host ("http://127.0.0.1:7400/sites/<site>/") stands in for the real site.
const LOCAL_HOST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;
function hostMatches(address, self) {
  let u;
  try { u = new URL(String(address).trim()); } catch { return false; }
  const site = new URL(self);
  if (u.origin === site.origin) return true;
  return LOCAL_HOST.test(u.href) && `${u.pathname}/`.startsWith(`/sites/${site.host}/`);
}

// community §4.3: numbers the author reports (from their host), never shown as verified.
const REPORTED = ['views', 'downloads', 'supporters', 'unlocks', 'comments', 'likes'];
function reportedOut(r, hide) {
  if (!r || !r.updated || Number.isNaN(Date.parse(r.updated))) return null;
  const out = {};
  for (const k of REPORTED) if (Number.isInteger(r[k]) && r[k] >= 0) out[k] = r[k];
  if (r.since && !Number.isNaN(Date.parse(r.since))) out.since = timeOut(iso(r.since), hide);
  out.updated = timeOut(iso(r.updated), hide);
  return out;
}

// identity 2.5: "hide my time zone" writes every time in UTC, so "+05:30" can't hint where the author lives.
const timeOut = (s, hide) => (s && hide ? iso(s) : s);
const pricesOut = (price, hide) => price.map((p) => (p.until ? { ...p, until: timeOut(p.until, hide) } : p));

// A rights contact (identity 4.5) is a web page or an email address; a bare address becomes "mailto:".
function contactOut(v) {
  v = String(v || '').trim();
  if (!v) return undefined;
  if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return `mailto:${v}`;
  if (/^(https:\/\/|mailto:)\S+$/.test(v)) return v;
  return null;
}

async function buildNovel(proj, author, ctx) {
  const { now, key, files, privateFiles, problems } = ctx;
  const p = structuredClone(proj.project);
  const texts = proj.texts;
  const pfiles = proj.files;
  const nv = p.novel;
  const pub = (p.publishing = { ...DEFAULTS, archives: [], ...(p.publishing || {}) });
  const where = nv.title || p.slug;
  const hideTz = Boolean(author && author.hideTimeZone);
  const cleaned = new Set(); // pictures that had hidden details removed
  const comic = Strip.isComic(nv);
  const turns = nv.layout === 'pages' ? Strip.pageDirection(nv) : null;
  const pageIn = (e) => (src) => (turns && e.sides ? Strip.pageOf(e.sides[`images/${src.split('/').pop()}`], turns) : undefined);
  const report = { slug: p.slug, title: nv.title, released: 0, scheduled: [], drafts: 0, nextChange: null, signed: false, files: [] };

  if (!nv.address) { problems.push({ level: 'error', where, message: 'Choose the web address where this novel will live (for example https://my-novel.example/).' }); return { project: p, report }; }
  let self;
  try { self = new URL('novel.json', nv.address).href; } catch { problems.push({ level: 'error', where, message: `"${nv.address}" is not a web address.` }); return { project: p, report }; }
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(self)) problems.push({ level: 'error', where, message: 'The novel address must start with https:// (http:// only for localhost while testing).' });
  const folder = folderOf(self);
  report.self = self;
  report.folder = folder;
  if (!nv.title) problems.push({ level: 'error', where, message: 'Your novel needs a title.' });
  // Something for readers who can't see the cover, until the author says more.
  if (nv.cover && !(nv.cover_alt || '').trim()) { nv.cover_alt = `Cover of “${nv.title || p.slug}”`; problems.push({ level: 'warning', where, message: 'Describe your cover in a few words, for readers who can’t see it.' }); }
  if (!nv.rating) problems.push({ level: 'warning', where, message: 'Choose an age rating, so reader apps can show your novel to the right readers.' });

  // ---- entries ----
  const released = [];
  const nowIso = iso(now);
  for (const e of p.entries) {
    const status = entryStatus(e, now);
    if (status === 'draft') { report.drafts++; continue; }
    const its = about(texts.get(e.id));
    const { text } = its;
    const type = typeOf(e);
    if (status === 'scheduled') {
      report.scheduled.push({ id: e.id, title: e.title, published: e.published });
      if (!report.nextChange || T(e.published) < T(report.nextChange)) report.nextChange = e.published;
      for (const l of its.problems) if (l.level === 'error') problems.push({ level: 'warning', where: whereEntry(p, e), entry: e.id, message: `(scheduled) line ${l.line}: ${l.message}` });
      continue;
    }
    // A locked chapter whose "free for everyone" date has passed is published as free (monetization §8).
    const becameFree = e.access === 'locked' && e.free_on && T(e.free_on) <= T(now);
    const access = type === 'notice' || becameFree ? 'free' : e.access === 'locked' ? 'locked' : 'free';
    if (e.access === 'locked' && !becameFree && e.free_on && (!report.nextChange || T(e.free_on) < T(report.nextChange))) report.nextChange = e.free_on;
    if (access === 'free' && !text.trim()) problems.push({ level: 'error', where: whereEntry(p, e), entry: e.id, message: 'This is released but has no text yet. Write it, or move its release time into the future.' });
    for (const l of its.problems) problems.push({ level: l.level, where: whereEntry(p, e), entry: e.id, message: (l.line ? `line ${l.line}: ` : '') + l.message });

    // Revisions (core 3.4): compare with the text that was out last time.
    const textHash = its.hash;
    const r = e.released;
    if (!r) e.released = { hash: textHash, first: nowIso, public: access === 'free' };
    else if (r.hash !== textHash) {
      const pending = e.pending || {};
      r.revision = { number: ((r.revision && r.revision.number) || 1) + 1, note: (pending.note || '').trim() || 'Small corrections.' };
      if (pending.major) r.revision.major = true;
      if (r.public) r.revision.previous_hash = r.hash;
      r.updated = nowIso;
      r.hash = textHash;
      r.public = access === 'free';
      delete e.pending;
    } else if (access === 'free') r.public = true;

    const out = { id: e.id };
    if (type !== 'chapter') out.type = type;
    if (type !== 'notice') out.number = e.number;
    if (e.label && type !== 'notice') out.label = e.label;
    if (e.volume && type !== 'notice') out.volume = e.volume;
    out.title = e.title;
    if ((e.summary || '').trim()) out.summary = e.summary.trim().slice(0, 1000); // core 3.1: teaser / "previously on"
    out.published = timeOut(e.published, hideTz);
    out.access = access;
    let textFile = null;
    if (access === 'free') {
      textFile = `${type === 'notice' ? 'notices' : 'chapters'}/${e.id}.md`;
      out.content = textFile;
    } else {
      const price = (e.price || []).filter((x) => x.amount); // half-filled rows from the editor are skipped
      if (price.length) out.price = pricesOut(price, hideTz);
      if (e.tier) out.tier = e.tier;
      if (e.free_on) out.free_on = timeOut(e.free_on, hideTz);
    }
    if (type !== 'notice' && text.trim() && !comic) out.word_count = its.words; // a comic has no reading time to guess from it
    if (e.warnings && e.warnings.length) out.warnings = e.warnings;
    const notes = (e.notes || []).filter((n) => (n.text || '').trim()).map((n) => ({ text: n.text.trim(), position: n.position || 'after' }));
    if (notes.length) out.extras = { notes };
    if (e.released.updated) out.updated = e.released.updated;
    if (e.released.revision) out.revision = e.released.revision;
    if (textFile) out.content_hash = textHash;
    released.push({ e, out, its, text, textFile });
  }
  report.released = released.length;

  // ---- text files and their pictures (only for public text: locked pictures stay private) ----
  const siteFiles = new Map(); // path inside the novel folder -> bytes
  for (const r of released) {
    if (!r.textFile) continue;
    siteFiles.set(r.textFile, r.its.bytes);
    for (const src of r.its.pictures) {
      if (!md.isRelativeLink(src)) continue; // lint already reported it
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(r.textFile), src));
      const stored = src.replace(/^\.\//, '');
      if (target.startsWith('..') || !stored.startsWith('images/') || !pfiles.has(stored)) {
        problems.push({ level: 'error', where: whereEntry(p, r.e), entry: r.e.id, message: `The picture "${src}" isn't in this novel. Add pictures with the "Add picture" button.` });
        continue;
      }
      siteFiles.set(target, publishPicture(stored, pfiles.get(stored), problems, whereEntry(p, r.e), cleaned));
    }
    const list = comic && typeOf(r.e) !== 'notice' && pictureList(r.text, (src) => siteFiles.get(path.posix.normalize(path.posix.join(path.posix.dirname(r.textFile), src))), (level, message) => problems.push({ level, where: whereEntry(p, r.e), entry: r.e.id, message }), { page: pageIn(r.e) });
    if (!list) continue;
    const bytes = listFile(list);
    const url = r.textFile.replace(/\.md$/, '.pictures.json');
    siteFiles.set(url, bytes);
    r.out.pictures = { url, hash: hashOf(bytes), size: list.size };
    r.pictures = list.items;
  }
  if (nv.cover) {
    if (pfiles.has(nv.cover)) siteFiles.set(nv.cover, publishPicture(nv.cover, pfiles.get(nv.cover), problems, where, cleaned));
    else problems.push({ level: 'error', where, message: 'The cover picture is missing. Upload it again.' });
  }
  // No picture of the author's own: the one the app drew from the title (public/cover.js), so readers and shared links never get a blank.
  const drawn = !nv.cover && pfiles.has(DRAWN_COVER);
  if (drawn) siteFiles.set('cover.jpg', Buffer.from(pfiles.get(DRAWN_COVER)));
  // ---- glossary (core §10): only terms whose first chapter is out (10.1), with their pictures and
  // longer articles ----
  const glossary = Glossary.publishable(p.glossary || [], new Set(released.map((r) => r.e.id)), p.entries);
  const termWhere = (name) => `${where} › Glossary “${name || 'untitled'}”`;
  for (const u of glossary.unfinished) {
    const why = u.why === 'name' ? 'A glossary term has no name yet, so it isn’t listed.' : u.why === 'description' ? 'It needs a description before it’s listed.' : 'Describe its picture in words (for readers who can’t see it) before it’s listed.';
    problems.push({ level: 'warning', where: termWhere(u.name), term: u.id, message: why });
  }
  for (const w of glossary.waiting.filter((x) => x.gone)) problems.push({ level: 'warning', where: termWhere(w.name), term: w.id, message: 'It first appears in a chapter that no longer exists, so it’s never listed. Choose another chapter.' });
  const waiting = glossary.waiting.filter((x) => !x.gone);
  if (waiting.length) problems.push({ level: 'note', where, message: `${waiting.length} glossary term${waiting.length > 1 ? 's wait' : ' waits'} for ${waiting.length > 1 ? 'their' : 'its'} first chapter, so readers aren’t spoiled: ${waiting.slice(0, 5).map((x) => x.name).join(', ')}${waiting.length > 5 ? '…' : ''}.` });
  if (glossary.terms.length) {
    for (const img of glossary.pictures) {
      if (pfiles.has(img)) siteFiles.set(img, publishPicture(img, pfiles.get(img), problems, where, cleaned));
      else problems.push({ level: 'error', where, message: `The glossary picture “${img}” is missing. Add it again.` });
    }
    for (const a of glossary.articles) {
      const { bytes, problems: found, pictures: shown } = about(a.text);
      const name = glossary.terms.find((t) => t.id === a.id).name;
      for (const l of found) problems.push({ level: l.level, where: termWhere(name), term: a.id, message: (l.line ? `line ${l.line}: ` : '') + l.message });
      siteFiles.set(a.path, bytes);
      for (const src of shown) {
        if (!md.isRelativeLink(src)) continue;
        const target = path.posix.normalize(path.posix.join('glossary', src));
        if (!target.startsWith('images/') || !pfiles.has(target)) { problems.push({ level: 'error', where: termWhere(name), term: a.id, message: `The picture "${src}" isn't in this novel. Use ../images/ and a picture you added to a chapter.` }); continue; }
        siteFiles.set(target, publishPicture(target, pfiles.get(target), problems, termWhere(name), cleaned));
      }
    }
    siteFiles.set('glossary.json', json({ spec: SPEC, kind: 'glossary', terms: glossary.terms }));
  }
  // ---- locked chapters, for the author's host only: a private folder laid out the way the host reads it
  // (<novel folder>/texts/<id>.md and <novel folder>/images/…), never among the public files. Their
  // pictures lose their hidden details too. ----
  const host = usesHost(p);
  const privateHere = new Map();
  if (host) {
    if (!hostMatches(p.host.address, self)) problems.push({ level: 'warning', where, message: `Your host's address (${p.host.address}) isn't your novel's site (${new URL(self).origin}). Readers reach sales and comments on your novel's own site, so your host must run it.` });
    for (const r of released) {
      if (r.out.access !== 'locked') continue;
      if (!r.text.trim()) problems.push({ level: 'error', where: whereEntry(p, r.e), entry: r.e.id, message: 'This chapter is for paying readers but has no text yet. Write it, or move its release time into the future.' });
      privateHere.set(`texts/${r.e.id}.md`, r.its.bytes);
      for (const src of r.its.pictures) {
        if (!md.isRelativeLink(src)) continue;
        const stored = path.posix.normalize(src);
        if (!stored.startsWith('images/') || !pfiles.has(stored)) {
          problems.push({ level: 'error', where: whereEntry(p, r.e), entry: r.e.id, message: `The picture "${src}" isn't in this novel. Add pictures with the "Add picture" button.` });
          continue;
        }
        privateHere.set(stored, publishPicture(stored, pfiles.get(stored), problems, whereEntry(p, r.e), cleaned));
      }
      // Its picture list tells the story, so it goes the same way as its text, never into a public file.
      const list = comic && pictureList(r.text, (src) => privateHere.get(path.posix.normalize(src)), (level, message) => problems.push({ level, where: whereEntry(p, r.e), entry: r.e.id, message }), { sealed: false, page: pageIn(r.e) });
      if (list) privateHere.set(`texts/${r.e.id}.pictures.json`, listFile(list));
    }
  }
  if (cleaned.size) problems.push({ level: 'note', where, message: `Removed hidden details (such as camera, dates or the place a photo was taken) from ${cleaned.size} picture${cleaned.size > 1 ? 's' : ''} before publishing.` });

  // ---- archives (core §5): the oldest entries move out when the main file grows; old archives stay put ----
  released.sort((a, b) => releaseOrder(a.e, b.e));
  const releasedIds = new Set(released.map((r) => r.e.id));
  for (const a of pub.archives) a.ids = a.ids.filter((id) => releasedIds.has(id));
  pub.archives = pub.archives.filter((a) => a.ids.length);
  const archived = new Set(pub.archives.flatMap((a) => a.ids));
  const main = released.filter((r) => !archived.has(r.e.id));
  while (main.length > pub.mainLimit) {
    const chunk = main.splice(0, pub.archiveSize);
    const n = Math.max(0, ...pub.archives.map((a) => Number(/(\d+)/.exec(a.file)[1]))) + 1;
    pub.archives.push({ file: `archive-${String(n).padStart(3, '0')}.json`, ids: chunk.map((r) => r.e.id) });
  }
  const byId = new Map(released.map((r) => [r.e.id, r]));
  const archiveRecords = [];
  for (const a of pub.archives) {
    const items = a.ids.map((id) => byId.get(id)).sort((x, y) => releaseOrder(x.e, y.e));
    const bytes = json({ spec: SPEC, kind: 'archive', novel: self, entries: items.map((r) => r.out) });
    const h = hashOf(bytes);
    if (a.fingerprint !== h) { a.fingerprint = h; a.updated = later(nowIso, a.updated); } // core 5.5: changed -> new "updated"
    const nums = items.map((r) => r.out.number).filter((x) => typeof x === 'number');
    archiveRecords.push({ url: a.file, from: nums.length ? Math.min(...nums) : 0, to: nums.length ? Math.max(...nums) : 0, count: items.length, updated: a.updated, hash: h });
    siteFiles.set(a.file, bytes);
  }

  // ---- offers: only list chapters that are out (an offer can't name a chapter readers can't see yet) ----
  const offers = [];
  for (const o of nv.offers || []) {
    const copy = structuredClone(o);
    if (copy.price) {
      copy.price = copy.price.filter((x) => x.amount);
      if (!copy.price.length && copy.type !== 'wait') { problems.push({ level: 'error', where, message: `Offer “${o.title}” needs a price.` }); continue; }
      if (!copy.price.length) delete copy.price;
      else copy.price = pricesOut(copy.price, hideTz);
    }
    if (copy.entries) {
      copy.entries = copy.entries.filter((id) => releasedIds.has(id));
      if (!copy.entries.length) { problems.push({ level: 'note', where, message: `Offer “${o.title}” isn’t listed yet: none of its chapters are out.` }); continue; }
    }
    offers.push(copy);
  }

  // ---- the novel file ----
  const novel = { spec: SPEC, kind: nv.kind || 'novel' };
  if (nv.id) novel.id = nv.id;
  novel.self = self;
  novel.page = nv.page || new URL('./', self).href;
  for (const f of ['title', 'subtitle', 'summary', 'language', 'direction']) if (nv[f]) novel[f] = nv[f];
  if (comic) novel.layout = nv.layout;
  if (turns) novel.page_direction = turns;
  novel.authors = [];
  if (author && author.name) {
    const a = { name: author.name };
    if (author.page) a.url = author.page;
    if (author.address) a.profile = author.address;
    a.role = 'author';
    novel.authors.push(a);
  }
  for (const c of nv.credits || []) if (c.name) novel.authors.push({ name: c.name, ...(c.url ? { url: c.url } : {}), role: c.role || 'author' });
  if (!novel.authors.length) delete novel.authors;
  if (nv.cover) { novel.cover = nv.cover; novel.cover_alt = nv.cover_alt; }
  else if (drawn) { novel.cover = 'cover.jpg'; novel.cover_alt = `Cover of “${nv.title || p.slug}”`; }
  for (const f of ['tags', 'warnings']) if (nv[f] && nv[f].length) novel[f] = nv[f];
  for (const f of ['status', 'rating', 'rights']) if (nv[f]) novel[f] = nv[f];
  if (!(nv.rights || '').trim() && author && author.name) {
    const first = released.filter((r) => r.e.type !== 'notice').map((r) => r.e.published).sort((a, b) => Date.parse(a) - Date.parse(b))[0] || now;
    novel.rights = Rights.rightsLine((nv.license && nv.license.id) || 'all-rights-reserved', new Date(first).getUTCFullYear(), author.name);
  }
  // identity 4.2: the license in a form apps understand, next to the author's own words.
  if (nv.license && nv.license.id) {
    novel.license = { id: nv.license.id };
    if (nv.license.id === 'custom') {
      if (/^https:\/\/\S+$/.test(nv.license.url || '')) novel.license.url = nv.license.url;
      else problems.push({ level: 'error', where, message: 'You chose your own licence: add the web address (starting with https://) of the page that explains it.' });
    }
  }
  // identity 4.5 and 4.6: what AI services may do with it, and how it was made, as far as the author said.
  const said = (o, names, ok) => Object.fromEntries(names.filter((k) => o && ok(o[k])).map((k) => [k, o[k]]));
  const ai = said(nv.ai, ['training', 'answers', 'translate', 'summarize'], (v) => typeof v === 'boolean');
  if (Object.keys(ai).length) novel.ai = ai;
  const made = said(nv.made, ['text', 'cover', 'translation'], (v) => ['human', 'ai-assisted', 'ai'].includes(v));
  if (Object.keys(made).length) novel.made = { ...made, ...((nv.made.note || '').trim() ? { note: nv.made.note.trim().slice(0, 500) } : {}) };
  // core 3.7: the days the next chapters come out. Never their text or titles.
  const soon = nv.hide_upcoming ? [] : p.entries.filter((e) => typeOf(e) !== 'notice' && entryStatus(e, now) === 'scheduled').sort((a, b) => T(a.published) - T(b.published)).slice(0, 10);
  if (soon.length) novel.upcoming = soon.map((e) => ({ published: timeOut(e.published, hideTz), id: e.id, ...(typeOf(e) !== 'chapter' ? { type: typeOf(e) } : {}), ...(typeof e.number === 'number' ? { number: e.number } : {}), access: e.access === 'locked' ? 'locked' : 'free' }));
  const contact = contactOut(nv.rights_contact);
  const tags = [...new Set((nv.campaigns || []).map((c) => c && c.tag))].filter((t) => /^[a-z0-9][a-z0-9-]{0,31}$/.test(t || '')).slice(0, 50);
  if (tags.length) novel.campaigns = tags; // the links whose visits are counted (community §6); the author's names for them stay on the desk
  if (nv.unlisted) novel.unlisted = true; // asks clubs and directories to leave it out (discovery 10.4)
  const followed = !nv.unlisted && Bridge.extension(p.bridge); // from Mastodon, if the author switched that on (drafts D11)
  if (followed) novel.extensions = followed;
  if (contact) novel.rights_contact = contact;
  else if (contact === null) problems.push({ level: 'error', where, message: 'The rights contact must be an email address or a web page starting with https://.' });
  if (nv.original && nv.original.url) novel.original = nv.original;
  for (const f of ['translations', 'related']) {
    const list = (nv[f] || []).filter((x) => x && (x.url || '').trim()); // rows the author left empty are skipped
    if (list.length) novel[f] = list;
  }
  if (nv.links && nv.links.length) novel.links = nv.links;
  const copies = p.copies || {};
  if (copies.allowed) {
    novel.copies = { allowed: true };
    if ((copies.mirrors || []).length) novel.copies.mirrors = copies.mirrors;
    if (copies.bundle !== false) novel.copies.bundles = [{ url: `${p.slug}.zip`, updated: '' }];
    if ((copies.p2p || []).length) novel.copies.p2p = copies.p2p;
  }
  if (glossary.terms.length) novel.glossary = 'glossary.json';
  if (nv.volumes && nv.volumes.length) novel.volumes = nv.volumes;
  const lockedOut = released.some((r) => r.out.access === 'locked');
  if (host) {
    // Sign-in is needed to comment, so the host's addresses go in even for a free novel.
    const a = hostAddresses(self);
    novel.connect = a.connect;
    novel.comments = a.comments;
  } else if (nv.connect && nv.connect.page && (lockedOut || offers.length)) novel.connect = nv.connect;
  else if (lockedOut || offers.length) problems.push({ level: 'error', where, message: 'You have locked chapters or offers, so fill in the two payment host addresses (Earnings, Selling).' });
  if (offers.length) novel.offers = offers;
  const reported = reportedOut(nv.reported, hideTz);
  if (reported) novel.reported = reported;
  // core 2.1: a hint telling apps where the signature is. It sits inside the signed bytes, so set it first.
  const willSign = Boolean(key && author && author.address);
  if (willSign) novel.signature = 'novel.json.sig';
  novel.updated = '';
  novel.total_entries = released.length;
  novel.total_chapters = released.filter((r) => r.out.type !== 'notice').length; // core 5.3: chapters and extras only
  if (archiveRecords.length) novel.archives = archiveRecords;
  novel.entries = main.map((r) => r.out);

  for (const r of released) {
    if (r.out.access !== 'locked') continue;
    const ways = unlockOptions(novel, r.out).filter((o) => o.route !== 'free_on');
    if (!ways.length) problems.push({ level: 'error', where: whereEntry(p, r.e), entry: r.e.id, message: 'This chapter is locked, but readers have no way to get it. Give it a price, or add an offer (subscription, pass, bundle, whole book…) that covers it.' });
  }

  // "updated" changes only when something public changed, so readers' apps aren't woken for nothing.
  const fpParts = [JSON.stringify(novel), ...[...siteFiles].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => k + ':' + hashOf(v))];
  const fingerprint = hashOf(Buffer.from(fpParts.join('\n')));
  if (!pub.main || pub.main.fingerprint !== fingerprint) pub.main = { fingerprint, updated: later(nowIso, pub.main && pub.main.updated) };
  novel.updated = pub.main.updated;
  if (novel.copies && novel.copies.bundles) novel.copies.bundles[0].updated = pub.main.updated;
  const novelBytes = json(novel);
  siteFiles.set('novel.json', novelBytes);

  // ---- signature (same format as the spec's tools/seal.js) ----
  if (willSign) {
    const sigKey = `${author.address}#${key.keyId}`;
    const bytesHash = hashOf(novelBytes);
    if (!pub.lastSig || pub.lastSig.bytesHash !== bytesHash || pub.lastSig.sig.key !== sigKey || pub.lastSig.publicKey !== key.publicKeyB64) {
      pub.lastSig = { bytesHash, publicKey: key.publicKeyB64, sig: { spec: SPEC, kind: 'signature', key: sigKey, algorithm: 'ed25519', signature: await signBytes(key, novelBytes), signed: nowIso } };
    }
    siteFiles.set('novel.json.sig', json(pub.lastSig.sig));
    report.signed = true;
  } else if (copies.allowed) {
    problems.push({ level: 'warning', where, message: 'Not sealed yet: make your seal (on the You page), so reading apps can check that every chapter comes from the same person.' });
  }

  // ---- permanent-copy bundle (permanence 5.3): the novel's public files at the same paths, without the web pages
  // made from them, plus the author profile under author/ (5.3.1a), so an app seeing the novel for the first time
  // can check it offline ----
  if (novel.copies && novel.copies.bundles) {
    const zip = writeZip(new Map([...siteFiles, ...(ctx.authorBundleFiles || [])]), { date: pub.main.updated });
    siteFiles.set(`${p.slug}.zip`, zip);
    report.bundle = { path: folder + `${p.slug}.zip`, size: zip.length };
  }

  for (const [name, bytes] of webPages(novel, released, pub.archives, ctx)) siteFiles.set(name, bytes);

  for (const [rel, bytes] of siteFiles) addFile(files, problems, folder + rel, bytes, where);
  report.files = [...siteFiles.keys()].sort();
  if (host) {
    for (const [rel, bytes] of privateHere) addFile(privateFiles, problems, folder + rel, bytes, where);
    report.host = { ...hostAddresses(self), site: folder.split('/')[0], private: [...privateHere.keys()].sort() };
  }
  return { project: p, report, self };
}

// Ordinary web pages, for people without an app and for search engines: the novel's own page, one for each free
// chapter, and for a long novel one per archive with links to the chapters in it. A novel for adults has no chapter
// pages: its links go to the reading app, which asks first.
const chapterPages = new WeakMap(); // what's known about a text (lib/texts.js) -> { made from, bytes }
function webPages(novel, released, archives, { readerApp }) {
  const out = new Map();
  const order = released.filter((r) => typeOf(r.e) !== 'notice').sort((a, b) => a.out.number - b.out.number);
  const hasPage = (o) => novel.rating !== 'adult' && Boolean(o.content);
  const pagesOf = pages.novelPages(novel, { readerApp, hasPage });
  const shared = JSON.stringify([novel.self, novel.title, novel.language, novel.direction, novel.cover, novel.summary, novel.rights, novel.unlisted, readerApp, novel.layout]);
  order.forEach((r, i) => {
    if (!hasPage(r.out)) return;
    const [prev, next] = [order[i - 1], order[i + 1]].map((x) => x && x.out);
    const from = JSON.stringify([shared, r.out, prev && prev.content, next && [next.id, next.content]]);
    let page = chapterPages.get(r.its);
    if (!page || page.from !== from) {
      const notes = Object.fromEntries(['before', 'after'].map((at) => [at, ((r.out.extras || {}).notes || []).filter((n) => n.position === at).map((n) => md.render(md.parseNote(n.text))).join('\n')]));
      page = { from, bytes: Buffer.from(pagesOf.chapter(r.out, { html: md.render(md.parse(r.text)), notes, prev, next, pictures: r.pictures }), 'utf8') };
      chapterPages.set(r.its, page);
    }
    out.set(r.textFile.replace(/\.md$/, '.html'), page.bytes);
  });
  const byId = new Map(released.map((r) => [r.e.id, r.out]));
  const older = archives.map((a) => {
    const entries = a.ids.map((id) => byId.get(id)).filter((o) => o.type !== 'notice');
    const numbers = entries.map((o) => o.number);
    const name = `Chapters ${Math.min(...numbers)}–${Math.max(...numbers)}`;
    return entries.length ? { page: a.file.replace(/\.json$/, '.html'), name, entries } : null;
  }).filter(Boolean);
  for (const o of older) out.set(o.page, Buffer.from(pagesOf.older(o.name, o.entries), 'utf8'));
  const first = order.find((r) => r.out.access !== 'locked') || order[0];
  out.set('index.html', Buffer.from(pagesOf.main(novel.entries, first && first.out, older), 'utf8'));
  return out;
}

const DRAWN_COVER = 'drawn-cover.jpg';
async function buildAuthor(author, authorFiles, novels, ctx) {
  const { files, problems } = ctx;
  if (!author || !author.address) {
    problems.push({ level: 'warning', where: 'Profile', message: 'You have no author profile yet. Readers can’t follow you or check that your novels are yours.' });
    return null;
  }
  const self = author.address;
  const folder = folderOf(self);
  const out = { spec: SPEC, kind: 'author', self, name: author.name || 'Unnamed author' };
  if (!author.name) problems.push({ level: 'error', where: 'Profile', message: 'Your profile needs a name (your pen name is fine).' });
  if (author.bio) out.bio = author.bio;
  if (author.avatar && authorFiles.has(author.avatar)) {
    out.avatar = author.avatar;
    out.avatar_alt = author.avatar_alt || `${out.name}'s picture`;
    addFile(files, problems, folder + author.avatar, publishPicture(author.avatar, authorFiles.get(author.avatar), problems, 'Profile'), 'Profile');
  }
  for (const f of ['page', 'location']) if (author[f]) out[f] = author[f];
  const contact = contactOut(author.rights_contact);
  if (contact) out.rights_contact = contact;
  else if (contact === null) problems.push({ level: 'error', where: 'Profile', message: 'The rights contact must be an email address or a web page starting with https://.' });
  if (author.languages && author.languages.length) out.languages = author.languages;
  if (author.links && author.links.length) out.links = author.links;
  // core 8.1: every novel, newest first, including ones that live elsewhere.
  out.novels = [...novels.map((n) => n.self), ...(author.otherNovels || [])].filter((u, i, a) => u && a.indexOf(u) === i);
  if (author.series && author.series.length) out.series = author.series;
  const keys = (author.keys || []).map((k) => ({ id: k.id, type: 'ed25519', public_key: k.public_key, created: k.created, ...(k.revoked ? { revoked: k.revoked } : {}) }));
  if (keys.length) out.keys = keys;
  const name = path.posix.basename(new URL(self).pathname) || 'author.json';
  // A new seal: the old one, if it's still here, vouches for it on the profile itself, so reading apps that know
  // the old one take the new one without asking anybody (permanence 4.3).
  if (ctx.oldKey || (author.publishing || {}).updated) {
    const fingerprint = hashOf(json(out));
    const was = author.publishing || {};
    out.updated = was.fingerprint === fingerprint ? was.updated : later(iso(ctx.now), was.updated);
    ctx.authorMemory = { fingerprint, updated: out.updated };
  }
  const bytes = json(out);
  addFile(files, problems, folder + name, bytes, 'Profile');
  if (ctx.oldKey) addFile(files, problems, `${folder}${name}.sig`, json({ spec: SPEC, kind: 'signature', key: `${self}#${ctx.oldKey.keyId}`, algorithm: 'ed25519', signature: await signBytes(ctx.oldKey, bytes), signed: out.updated }), 'Profile');
  // The profile's own web page, unless a novel's page lives in the same folder.
  if (!novels.some((n) => folderOf(n.self) === folder)) files.set(folder + 'index.html', Buffer.from(pages.authorPage(out, novels.filter((n) => n.title), ctx), 'utf8'));
  ctx.authorBundleFiles = new Map([name, `${name}.sig`].filter((n) => files.has(folder + n)).map((n) => [`author/${n}`, files.get(folder + n)])); // copied into every bundle (permanence 5.3.1a)
  return out;
}

// workspace: { author, authorFiles: Map, projects: [{ project, texts: Map(id -> text), files: Map(name -> Buffer) }] }
// Signing: a key from this computer (Node) or one that signs for itself (the browser's built-in Ed25519,
// which only works asynchronously), so build() is async.
const signBytes = async (key, bytes) => (key.sign ? key.sign(bytes) : sign(bytes, key.privateKey));

// oldKey: the seal used before this one, when it's still at hand (lib/keyring.js).
async function build(workspace, { now = new Date().toISOString(), key = null, oldKey = null, readerApp } = {}) {
  const files = new Map();
  const privateFiles = new Map(); // locked chapters for the author's host: never uploaded with the public files
  const problems = [];
  const ctx = { now, key, oldKey, files, privateFiles, problems, readerApp };
  await ready(workspace.projects.flatMap((x) => x.project.entries.filter((e) => e.published).map((e) => x.texts.get(e.id))));
  const author = workspace.author || null;
  if (key && key.example) problems.push({ level: 'warning', where: 'Profile', message: 'This uses the practice seal from the example, which anyone can copy. Make your own seal (on the You page) before publishing for real.' });
  const ordered = [...workspace.projects].sort((a, b) => T(b.project.created || 0) - T(a.project.created || 0));
  // The profile first: every novel's bundle carries a copy of it. Its novel list only needs the addresses.
  const selfs = ordered.map((proj) => { try { return { self: new URL('novel.json', proj.project.novel.address).href, page: new URL('.', proj.project.novel.address).href, title: proj.project.entries.some((e) => entryStatus(e, now) === 'released') ? proj.project.novel.title : null, summary: proj.project.novel.summary, cover: proj.project.novel.cover || (proj.files && proj.files.has(DRAWN_COVER) ? 'cover.jpg' : null) }; } catch { return null; } }).filter(Boolean);
  const authorOut = await buildAuthor(author, workspace.authorFiles || new Map(), selfs, ctx);
  const results = [];
  for (const proj of ordered) {
    const before = problems.length;
    const r = await buildNovel(proj, author, ctx);
    for (const p of problems.slice(before)) p.slug = proj.project.slug; // so the app can link to the fix
    results.push(r);
  }
  return { files, privateFiles, problems, projects: results.map((r) => r.project), reports: results.map((r) => r.report), author: authorOut, authorMemory: ctx.authorMemory || null };
}

module.exports = { build, normalizeText, folderOf, entryStatus, releaseOrder, hostAddresses, hostMatches, DEFAULTS };
