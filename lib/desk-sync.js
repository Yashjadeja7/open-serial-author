'use strict';
// Saving the desk to an account, part 1: what a desk is as a list of files, and how two copies of it
// come together. Nothing here touches the network (lib/browser/account.js does).
//
// The browser keeps the desk as keys (lib/browser/env.js). In an account it has the same layout as the
// workspace folder on a computer, so nothing is locked into this app:
//   profile.json, profile-files/…, novels/<slug>/project.json, novels/<slug>/texts/<id>.md,
//   novels/<slug>/files/…, novels/<slug>/desk/….json, desk/….json, seals/<public key>.json (locked)
// Never in it: the open seal, admin keys, sign-in tokens, published ZIPs.
//
// Merging compares three states of each file: here, in the account, and as both were when last saved
// ("base"). Changed on one side only: that side wins. Changed on both: see mergeFile().
const md = require('./vendor/serial-markdown');

const PLAIN = [ // [key pattern, key -> path, path pattern, path -> key, how it's kept]
  [/^author$/, () => 'profile.json', /^profile\.json$/, () => 'author', 'json'],
  [/^pfile\/(.+)$/, (m) => `profile-files/${m[1]}`, /^profile-files\/([^/]+)$/, (m) => `pfile/${m[1]}`, 'bytes'],
  [/^project\/([^/]+)$/, (m) => `novels/${m[1]}/project.json`, /^novels\/([^/]+)\/project\.json$/, (m) => `project/${m[1]}`, 'json'],
  [/^text\/([^/]+)\/([^/]+)$/, (m) => `novels/${m[1]}/texts/${m[2]}.md`, /^novels\/([^/]+)\/texts\/([^/]+)\.md$/, (m) => `text/${m[1]}/${m[2]}`, 'text'],
  [/^file\/([^/]+)\/(.+)$/, (m) => `novels/${m[1]}/files/${m[2]}`, /^novels\/([^/]+)\/files\/(.+)$/, (m) => `file/${m[1]}/${m[2]}`, 'bytes'],
  [/^data\/([^/]+)\/(.+)$/, (m) => `novels/${m[1]}/desk/${m[2]}.json`, /^novels\/([^/]+)\/desk\/(.+)\.json$/, (m) => `data/${m[1]}/${m[2]}`, 'json'],
  [/^wsdata\/(.+)$/, (m) => `desk/${m[1]}.json`, /^desk\/(.+)\.json$/, (m) => `wsdata/${m[1]}`, 'json'],
  [/^locked-seal\/(.+)$/, (m) => `seals/${m[1]}.json`, /^seals\/([^/]+)\.json$/, (m) => `locked-seal/${m[1]}`, 'json'],
];
const SAFE_PART = /^(?!\.)[^/\\\u0000-\u001f\u007f]{1,200}$/;

const pathOf = (key) => { for (const [re, to] of PLAIN) { const m = re.exec(key); if (m) return to(m); } return null; };
function keyOf(path) {
  if (!String(path).split('/').every((p) => SAFE_PART.test(p))) return null; // an account can't put a file anywhere odd
  for (const [, , re, to] of PLAIN) { const m = re.exec(path); if (m) return to(m); }
  return null;
}
const kindOf = (key) => { const hit = PLAIN.find(([re]) => re.test(key)); return hit && hit[4]; };

function encode(key, value) {
  const kind = kindOf(key);
  if (kind === 'json') return Buffer.from(JSON.stringify(value), 'utf8');
  if (kind === 'text') return Buffer.from(String(value), 'utf8');
  return Buffer.from(value);
}
function decode(key, bytes) {
  const kind = kindOf(key);
  if (kind === 'json') return JSON.parse(Buffer.from(bytes).toString('utf8'));
  if (kind === 'text') return Buffer.from(bytes).toString('utf8');
  return new Uint8Array(bytes);
}

// ---------- what to do with each file ----------

// here, there, base: { path: hash }. Answers { take: [paths], drop: [paths], both: [paths] }: files to copy
// from the account, files to remove here, and files that changed on both sides. Everything else is
// already right here (and is what gets sent).
function plan(here, there, base) {
  const out = { take: [], drop: [], both: [], send: false };
  for (const p of new Set([...Object.keys(here), ...Object.keys(there)])) {
    const [h, t, b] = [here[p], there[p], base[p]];
    if (h === t) continue;
    if (h === b) { if (t) out.take.push(p); else out.drop.push(p); continue; } // only the account changed
    out.send = true;
    if (t === b) continue; // only this device changed (or removed) it
    if (!h) out.take.push(p); // removed here, changed there: words beat a deletion
    else if (t) out.both.push(p); // (changed here, removed there: kept, for the same reason)
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Three-way merge of plain values: a field changed on one side takes that side; on both, this device's.
// Lists of things with an id (chapters, offers, glossary terms, seals) merge thing by thing.
function merge3(mine, theirs, base) {
  if (same(mine, theirs)) return mine;
  if (base !== undefined && same(mine, base)) return theirs;
  if (base !== undefined && same(theirs, base)) return mine;
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const v = merge3(mine[k], theirs[k], b[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const hasIds = (l) => l.every((x) => isObj(x) && x.id !== undefined);
    if (mine.length + theirs.length && hasIds(mine) && hasIds(theirs)) {
      const by = (l) => new Map((Array.isArray(l) ? l : []).filter(isObj).map((x) => [x.id, x]));
      const [m, t, b] = [by(mine), by(theirs), by(base)];
      const out = [];
      for (const id of new Set([...m.keys(), ...t.keys()])) {
        const v = m.has(id) && t.has(id) ? merge3(m.get(id), t.get(id), b.get(id))
          : m.has(id) ? (b.has(id) && same(m.get(id), b.get(id)) ? undefined : m.get(id)) // the other side deleted it
            : (b.has(id) && same(t.get(id), b.get(id)) ? undefined : t.get(id));
        if (v !== undefined) out.push(v);
      }
      return out;
    }
    const plain = (l) => l.every((x) => typeof x !== 'object');
    if (plain(mine) && plain(theirs)) { // tags, retired ids…: everything either side added, minus what either removed
      const b = new Set(Array.isArray(base) ? base : []);
      return [...new Set([...mine, ...theirs])].filter((x) => !b.has(x) || (mine.includes(x) && theirs.includes(x)));
    }
  }
  // Never lose something filled in (a planned day, a title) to a blank when nobody knows which came first.
  if (theirs !== undefined && base === undefined && (mine === null || mine === '')) return theirs;
  return mine === undefined ? theirs : mine;
}

// Two chapters made on two devices can both be "Chapter 5": the one released or made first keeps its number.
function renumber(project, base) {
  const seen = new Map();
  const old = new Set(((base && base.entries) || []).map((e) => e.id));
  for (const e of [...project.entries].sort((a, b) => Number(old.has(b.id)) - Number(old.has(a.id)))) {
    if (typeof e.number !== 'number' || e.type === 'notice') continue;
    if (!seen.has(e.number)) { seen.set(e.number, e.id); continue; }
    if (old.has(e.id)) continue; // the author numbered these themselves
    const auto = e.title === `Chapter ${e.number}`;
    e.number = Math.floor(Math.max(...project.entries.map((x) => (typeof x.number === 'number' ? x.number : 0)))) + 1;
    if (auto) e.title = `Chapter ${e.number}`;
    seen.set(e.number, e.id);
  }
  return project;
}

// The writing journal: the larger count of each day, this device's goal.
function mergeJournal(mine, theirs) {
  const days = { ...theirs.days };
  for (const [d, n] of Object.entries(mine.days || {})) days[d] = Math.max(n, days[d] || 0);
  return { ...theirs, ...mine, goal: mine.goal ?? theirs.goal ?? null, days };
}

// A chapter's History: every version from both, oldest first, numbered again.
function mergeVersions(mine, theirs, max = 40) {
  const seen = new Set();
  const all = [...mine.versions, ...theirs.versions].filter((v) => { const k = `${v.at}\n${v.text}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  while (all.length > max) { const i = all.findIndex((v) => v.reason === 'auto' || v.reason === 'big-change'); all.splice(i >= 0 ? i : 0, 1); }
  return { next: all.length + 1, versions: all.map((v, i) => ({ ...v, id: i + 1 })) };
}

// One file changed on both sides. Answers { value, keepText }: what goes here, and (for a chapter) the other
// device's text to put in History, so no words are ever lost.
function mergeFile(key, mine, theirs, base) {
  if (key.startsWith('project/')) return { value: renumber(merge3(mine, theirs, base), base) };
  if (key === 'author') return { value: merge3(mine, theirs, base) };
  if (key === 'wsdata/journal') return { value: mergeJournal(mine, theirs) };
  if (/^data\/[^/]+\/versions\//.test(key)) return { value: mergeVersions(mine, theirs) };
  if (/^data\/[^/]+\/versions-index$/.test(key)) return { value: { ...theirs, ...mine } };
  if (key.startsWith('text/')) {
    if (!String(mine).trim()) return { value: theirs };
    const joined = mergeText(String(mine), String(theirs), base === undefined ? undefined : String(base));
    if (joined !== null) return { value: joined };
    return { value: mine, keepText: String(theirs).trim() ? theirs : null };
  }
  return { value: mine };
}

// Two edits to different paragraphs of the same chapter: both are kept in place. null if they touch.
function mergeText(mine, theirs, base) {
  if (base === undefined) return null;
  const [m, t, b] = [mine, theirs, base].map((s) => s.split(/(?<=\n)(?=\n*[^\n])/));
  const span = (x) => { // the stretch of `b` that x changed, and what x has there
    let a = 0;
    while (a < x.length && a < b.length && x[a] === b[a]) a++;
    let z = 0;
    while (z < x.length - a && z < b.length - a && x[x.length - 1 - z] === b[b.length - 1 - z]) z++;
    return { from: a, to: b.length - z, now: x.slice(a, x.length - z) };
  };
  const [x, y] = [span(m), span(t)].sort((p, q) => p.from - q.from || p.to - q.to);
  if (x.to > y.from || (x.from === y.from && x.to === y.to)) return null;
  return [...b.slice(0, x.from), ...x.now, ...b.slice(x.to, y.from), ...y.now, ...b.slice(y.to)].join('');
}

const wordsOf = (text) => md.stats(String(text || '')).words;

module.exports = { pathOf, keyOf, encode, decode, plan, merge3, mergeFile, mergeText, mergeVersions, renumber, wordsOf };
