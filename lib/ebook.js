'use strict';
// "Download as e-book": a novel as an EPUB 3 file any e-reader opens, made with the standard's reference
// builder (lib/vendor/epub.js). Two kinds:
//   'published'   what readers see: the chapters and side stories that are out and free, as on the site
//   'everything'  every chapter with text, drafts, ones coming later and early-access ones included,
//                 marked as such, for beta readers and editors
// News items aren't part of the story and stay out. Pictures (and the cover) lose their hidden details
// first, as when publishing (lib/images.js).
const { buildEpub, epubFileName } = require('./vendor/epub');
const { cleanPicture } = require('./images');
const { normalizeText, entryStatus } = require('./build');

const IMAGE_LINE = /^ {0,3}!\[(?:\\.|[^\]\\])*\]\(([^()\s]*)\)[ \t]*$/gm;
const T = (s) => Date.parse(s);
const KINDS = ['published', 'everything'];

// Story order: by number (side stories sit between chapters), then release time.
const storyOrder = (a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || (T(a.published) || Infinity) - (T(b.published) || Infinity) || (a.id < b.id ? -1 : 1);

function picturesIn(text, files, cache) {
  const out = {};
  for (const m of text.matchAll(IMAGE_LINE)) {
    const src = m[1];
    const name = src.replace(/^\.\//, '');
    if (!name.startsWith('images/') || !files.has(name)) continue;
    if (!cache.has(name)) {
      const r = cleanPicture(name, files.get(name));
      cache.set(name, r.unsupported ? null : { bytes: r.bytes }); // the same object each time: stored once
    }
    if (cache.get(name)) out[src] = cache.get(name);
  }
  return out;
}

// workspace project: { project, texts: Map(id -> text), files: Map(name -> bytes) }
function bookFor({ project: p, texts, files }, author, { kind = 'published', now = new Date().toISOString() } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`Unknown kind of e-book: ${kind}`);
  const nv = p.novel;
  const everything = kind === 'everything';
  const volumes = new Map((nv.volumes || []).map((v) => [v.id, v.title || (v.number ? `Volume ${v.number}` : '')]));
  const cache = new Map();
  const chapters = [];
  let leftOut = 0;
  for (const e of [...p.entries].filter((x) => x.type !== 'notice').sort(storyOrder)) {
    const status = entryStatus(e, now);
    const locked = e.access === 'locked' && !(e.free_on && T(e.free_on) <= T(now));
    const text = normalizeText(texts.get(e.id));
    if (!text.trim()) continue;
    if (!everything && (status !== 'released' || locked)) { if (status === 'released') leftOut++; continue; }
    let label = e.type === 'extra' ? e.label || 'Side story' : `Chapter ${e.number}`;
    if (everything && status === 'draft') label += ' (draft)';
    else if (everything && status === 'scheduled') label += ' (not out yet)';
    else if (everything && locked) label += ' (early access)';
    chapters.push({
      id: e.id, title: e.title, label, text, published: e.published || undefined,
      volume: (e.volume && volumes.get(e.volume)) || undefined,
      notes: (e.notes || []).filter((n) => (n.text || '').trim()).map((n) => ({ text: n.text.trim(), position: n.position || 'after' })),
      images: picturesIn(text, files, cache),
    });
  }
  // A working copy is its own edition, so an e-reader never mixes it up with the published book.
  const id = nv.id || `urn:open-serial:${p.slug}`;
  const book = {
    id: everything ? `urn:open-serial:working-copy:${id.replace(/^urn:(uuid:)?/, '')}:${now.replace(/[^0-9]/g, '').slice(0, 12)}` : id,
    title: everything ? `${nv.title} (everything, drafts included)` : nv.title,
    subtitle: nv.subtitle, summary: nv.summary, language: nv.language || 'en', direction: nv.direction,
    authors: [author && author.name, ...(nv.credits || []).map((c) => c.name)].filter(Boolean),
    tags: nv.tags || [],
    rights: nv.rights,
    license: nv.license && nv.license.id ? nv.license : undefined,
    source: nv.address ? nv.page || nv.address : undefined,
    chapters,
    generator: 'Open Serial writing desk',
  };
  // A file of what's out is the same file until something new comes out; a working copy is dated now.
  if (everything) book.modified = now;
  if (nv.cover && files.has(nv.cover)) {
    const r = cleanPicture(nv.cover, files.get(nv.cover));
    if (!r.unsupported) book.cover = { bytes: r.bytes, alt: nv.cover_alt };
  }
  return { book, leftOut };
}

// The .epub file and its name, or a plain-words reason there is nothing to put in it.
function makeEbook(proj, author, opts = {}) {
  const { book, leftOut } = bookFor(proj, author, opts);
  if (!book.chapters.length) {
    const e = new Error(opts.kind === 'everything' ? 'There’s nothing to put in the e-book yet: write a chapter first.' : 'No chapters are out yet. Choose “Everything, drafts included” for a copy of your work so far.');
    e.status = 400;
    throw e;
  }
  const name = epubFileName(proj.project.novel.title || proj.project.slug).replace(/\.epub$/, '') + (opts.kind === 'everything' ? '-everything' : '') + '.epub';
  return { bytes: buildEpub(book), name, chapters: book.chapters.length, leftOut };
}

module.exports = { bookFor, makeEbook, KINDS };
