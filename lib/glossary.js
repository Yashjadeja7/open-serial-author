'use strict';
// The novel's glossary (core §10): characters, places, things, groups and terms. It is kept on the
// project as `glossary` and published as glossary.json, linked from novel.json. A term is listed only
// once the chapter it first appears in is out (10.1), so the glossary never gives away what comes later.
//
// Stored term: { id, name, type, description, aliases?, first_appears?, image?, image_alt?, related?,
//                article_text? }  (article_text is the longer page, published as glossary/<id>.md)
const { newId } = require('./ids');

const TYPES = ['character', 'place', 'thing', 'group', 'term'];
const LIMITS = { terms: 2000, name: 200, description: 5000, aliases: 20, alias: 200, alt: 1000, article: 200000 };
const str = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');

// One term as the page sent it, cleaned: known type, entries and pictures that exist, related terms
// that are other terms here.
function clean(t, { ids, entryIds, pictures }) {
  const term = { id: t.id, name: str(t.name, LIMITS.name), type: TYPES.includes(t.type) ? t.type : 'term', description: str(t.description, LIMITS.description) };
  const aliases = [...new Set((Array.isArray(t.aliases) ? t.aliases : []).map((a) => str(a, LIMITS.alias)).filter(Boolean))].slice(0, LIMITS.aliases);
  if (aliases.length) term.aliases = aliases;
  if (typeof t.first_appears === 'string' && entryIds.has(t.first_appears)) term.first_appears = t.first_appears;
  if (typeof t.image === 'string' && t.image.startsWith('images/') && pictures(t.image)) term.image = t.image;
  const alt = str(t.image_alt, LIMITS.alt);
  if (alt) term.image_alt = alt;
  const related = [...new Set((Array.isArray(t.related) ? t.related : []).filter((id) => ids.has(id) && id !== t.id))];
  if (related.length) term.related = related;
  const article = typeof t.article_text === 'string' ? t.article_text.replace(/\r\n?/g, '\n').slice(0, LIMITS.article) : '';
  if (article.trim()) term.article_text = article;
  return term;
}

// What the page sent, against what is on disk: terms keep their ids (new ones come from add()), in the
// page's order; terms the page left out are deleted. `pictures()` lists the novel's files (only asked
// for when a term has a picture).
function merge(incoming, disk, { entryIds, pictures: list = () => [] }) {
  if (!Array.isArray(incoming)) return disk || [];
  let names = null;
  const pictures = (name) => (names = names || new Set(list())).has(name);
  const known = new Set((disk || []).map((t) => t.id));
  const ids = new Set(incoming.map((t) => t && t.id).filter((id) => known.has(id)));
  const seen = new Set();
  const out = [];
  for (const t of incoming) {
    if (!t || !known.has(t.id) || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(clean(t, { ids, entryIds, pictures }));
  }
  return out;
}

// A new term at the end of the glossary.
function add(p, { name, type, first_appears: first } = {}) {
  p.glossary = p.glossary || [];
  if (p.glossary.length >= LIMITS.terms) { const e = new Error(`A glossary can hold ${LIMITS.terms} terms.`); e.status = 400; throw e; }
  const term = { id: newId(str(name, LIMITS.name), p.glossary.map((t) => t.id), 'term'), name: str(name, LIMITS.name), type: TYPES.includes(type) ? type : 'character', description: '' };
  if (typeof first === 'string' && p.entries.some((e) => e.id === first)) term.first_appears = first;
  p.glossary.push(term);
  return term;
}

// The public glossary at this moment: only terms whose first chapter is out (or that have none), only
// finished terms, and `related` only to terms that are listed too.
// releasedIds: entries in the published novel. Returns { terms, articles: [{ id, path, text }],
// pictures: [path], waiting: [{ id, name, entry }], unfinished: [{ id, name, why }] }.
function publishable(glossary = [], releasedIds = new Set(), entries = []) {
  const known = new Set(entries.map((e) => e.id));
  const waiting = [];
  const unfinished = [];
  const listed = [];
  for (const t of glossary) {
    if (!t.name) { unfinished.push({ id: t.id, name: '', why: 'name' }); continue; }
    if (!t.description) { unfinished.push({ id: t.id, name: t.name, why: 'description' }); continue; }
    if (t.image && !t.image_alt) { unfinished.push({ id: t.id, name: t.name, why: 'image_alt' }); continue; }
    if (t.first_appears && !releasedIds.has(t.first_appears)) { waiting.push({ id: t.id, name: t.name, entry: t.first_appears, gone: !known.has(t.first_appears) }); continue; }
    listed.push(t);
  }
  const ids = new Set(listed.map((t) => t.id));
  const articles = [];
  const pictures = [];
  const terms = listed.map((t) => {
    const out = { id: t.id, name: t.name, type: t.type, description: t.description };
    if (t.aliases && t.aliases.length) out.aliases = t.aliases;
    if (t.first_appears) out.first_appears = t.first_appears;
    if (t.image) { out.image = t.image; out.image_alt = t.image_alt; pictures.push(t.image); }
    if (t.article_text && t.article_text.trim()) {
      out.article = `glossary/${t.id}.md`;
      articles.push({ id: t.id, path: out.article, text: t.article_text });
    }
    const related = (t.related || []).filter((id) => ids.has(id));
    if (related.length) out.related = related;
    return out;
  });
  return { terms, articles, pictures, waiting, unfinished };
}

// ---------- finding names in the chapters ----------

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CASELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Hangul}]/u;
// "the channel posts" is found as "channel posts" too.
const apos = (s) => s.replace(/[’ʼ‘]/g, "'");
const forms = (t) => [t.name, ...(t.aliases || [])].map((n) => apos(n.trim())).filter(Boolean).flatMap((n) => [n, n.replace(/^(the|a|an)\s+/i, '')]).filter((n) => n.length >= 2);
// One pattern for all of a term's forms, found ignoring case, then each find checked: a form with
// capitals must match as written ("Guild", not "a guild"), except a leading "The"/"the"; an all-lowercase
// form matches any case.
const ARTICLE = /^(the|a|an)\s+/i;
function finder(t) {
  const list = [...new Set(forms(t))].sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  const re = new RegExp(list.map((n) => (CASELESS.test(n) ? escapeRe(n) : `(?<![\\p{L}\\p{N}_])${escapeRe(n).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}_])`)).join('|'), 'giu');
  const squash = (x) => x.replace(/\s+/g, ' ');
  const lowerArticle = (x) => x.replace(ARTICLE, (m) => m.toLowerCase());
  const ok = (found) => list.some((f) => (/\p{Lu}/u.test(f) ? lowerArticle(squash(found)) === lowerArticle(f) : squash(found).toLowerCase() === f.toLowerCase()));
  return (body) => {
    let n = 0;
    re.lastIndex = 0;
    for (let m = re.exec(body); m; m = re.exec(body)) {
      if (ok(m[0])) n++;
      else re.lastIndex = m.index + 1; // a shorter form may still start inside it
    }
    return n;
  };
}
// Markdown marks out of the way, so *Wren* and Wren's are both Wren.
const plain = (text) => apos(String(text || '').replace(/\\(.)/g, '$1').replace(/\+\+|\*\*?|__?/g, ''));

// For each term: the first chapter (in reading order) that names it, how often, and in how many.
// story: entries in reading order; texts: Map id -> text.
function mentions(glossary = [], story = [], texts = new Map()) {
  const out = {};
  const bodies = story.map((e) => [e.id, plain(texts.get(e.id))]);
  for (const t of glossary) {
    const count = finder(t);
    const m = { first: null, count: 0, chapters: 0 };
    if (count) {
      for (const [id, body] of bodies) {
        const n = count(body);
        if (!n) continue;
        if (!m.first) m.first = id;
        m.count += n;
        m.chapters++;
      }
    }
    out[t.id] = m;
  }
  return out;
}

const HONORIFIC = /^(Mr|Mrs|Ms|Miss|Mx|Dr|Sir|Lady|Lord|Dame|Captain|Professor|Master|Mistress|Aunt|Uncle|Old|Saint|St|King|Queen|Prince|Princess)\.?$/;
const NOT_NAMES = new Set('I Im Ive Id Ill OK Ok Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December God Chapter Part Book'.split(' '));

// Names that come up often in the chapters but aren't in the glossary yet: runs of capitalised words,
// mostly seen mid-sentence (so "The" and "She" don't count). Latin, Greek and Cyrillic only.
function candidates(glossary = [], story = [], texts = new Map(), { limit = 12 } = {}) {
  const have = glossary.flatMap(forms).map((n) => n.toLowerCase());
  const found = new Map(); // phrase -> { count, mid, first, honorific }
  const WORD = "\\p{Lu}[\\p{Ll}\\p{M}]+(?:['’-][\\p{L}]+)*";
  const RUN = new RegExp(`${WORD}(?:[ \\t]+(?:of[ \\t]+(?:the[ \\t]+)?)?${WORD})*`, 'gu');
  for (const e of story) {
    const body = plain(texts.get(e.id)).replace(/^#.*$/gm, ' ');
    for (const m of body.matchAll(RUN)) {
      let phrase = m[0].replace(/['’]s$/, '');
      let words = phrase.split(/\s+/);
      const before = body.slice(Math.max(0, m.index - 3), m.index);
      const mid = /[\p{Ll},;]\s*$/u.test(before) || /[\p{Ll},;][ \t]$/u.test(before);
      // "The Copper Bridge" at the start of a sentence: drop the leading "The".
      if (words.length > 1 && /^(The|A|An)$/.test(words[0])) { words = words.slice(1); phrase = words.join(' '); }
      if (words.every((w) => NOT_NAMES.has(w.replace(/['’]/g, '')))) continue;
      if (words.length === 1 && HONORIFIC.test(words[0])) continue;
      const f = found.get(phrase) || { count: 0, mid: 0, first: e.id, honorific: HONORIFIC.test(words[0]) && words.length > 1 };
      f.count++;
      if (mid) f.mid++;
      found.set(phrase, f);
    }
  }
  const out = [];
  for (const [name, f] of found) {
    if (f.count < 3) continue;
    if (!f.honorific && f.mid < Math.max(2, f.count * 0.4)) continue;
    if (have.some((h) => h === name.toLowerCase() || h.includes(name.toLowerCase()))) continue;
    out.push({ name, count: f.count, first: f.first, type: f.honorific ? 'character' : null });
  }
  return out.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, limit);
}

module.exports = { TYPES, LIMITS, merge, add, publishable, mentions, candidates };
