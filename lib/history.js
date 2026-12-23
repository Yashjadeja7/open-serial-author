'use strict';
// Earlier versions of each chapter ("History"). Kept by the desk, in the workspace or the browser, and
// never published. A version is kept:
//   - automatically while writing: when a save replaces text that is at least 5 minutes newer than the
//     last version kept (so about one every 5 minutes of writing), or that loses a lot of words at once
//   - when publishing (every chapter whose text changed since its last version)
//   - before "replace all", Tidy punctuation and restoring an earlier version
//   - when the same paragraph was changed on two devices: the text that didn't stay (lib/desk-sync.js)
// Each chapter keeps its newest MAX versions (versions from publishing are the last to go).
//
// Records (lib/store.js getData/saveData):
//   versions/<chapter id>   { next, versions: [{ id, at, reason, words, text, published? }] }, oldest first
//   versions-index          { <chapter id>: { at, fp } }: the newest version of each chapter, so a save or a
//                           publish can tell whether a version is due without reading every record
const crypto = require('crypto');
const md = require('./vendor/serial-markdown');
const { normalizeText, entryStatus } = require('./build');

const GAP_MS = 5 * 60 * 1000;
const MAX = 40;
const REASONS = ['auto', 'big-change', 'publish', 'replace', 'tidy', 'restore', 'import', 'device'];

const fingerprint = (text) => crypto.createHash('sha256').update(text).digest('hex');
const ms = (iso) => Date.parse(iso) || 0;
const wordsIn = (text) => md.stats(text).words;

// Losing at least 100 words, or a third of a chapter of 60 words or more, in one save.
function bigLoss(before, after) {
  const a = wordsIn(before);
  const b = wordsIn(after);
  return a - b >= 100 || (a >= 60 && b <= (a * 2) / 3);
}

// Keep `text` as a version of chapter `id` (unless it is empty, or the same as the newest version).
// With `published`, the version is marked as the one readers got.
function keep(store, slug, id, text, { reason = 'auto', now, published = false } = {}) {
  text = normalizeText(text);
  if (!text.trim()) return null;
  if (!REASONS.includes(reason)) throw new Error(`Unknown reason: ${reason}`);
  const index = store.getData(slug, 'versions-index') || {};
  const fp = fingerprint(text);
  const name = `versions/${id}`;
  if (index[id] && index[id].fp === fp) {
    if (!published) return null;
    const rec = store.getData(slug, name);
    const last = rec && rec.versions[rec.versions.length - 1];
    if (last && !last.published) { last.published = now; store.saveData(slug, name, rec); }
    return null;
  }
  const rec = store.getData(slug, name) || { next: 1, versions: [] };
  const v = { id: rec.next++, at: now, reason, words: wordsIn(text), text };
  if (published) v.published = now;
  rec.versions.push(v);
  while (rec.versions.length > MAX) {
    // Drop the oldest automatic one; versions from publishing, replacing and restoring are kept longer.
    const i = rec.versions.findIndex((x) => (x.reason === 'auto' || x.reason === 'big-change') && x !== v);
    rec.versions.splice(i >= 0 ? i : 0, 1);
  }
  store.saveData(slug, name, rec);
  index[id] = { at: now, fp };
  store.saveData(slug, 'versions-index', index);
  return v;
}

// A save is about to replace `before` with `after`: keep `before` if a version is due.
function beforeSave(store, slug, id, before, after, now) {
  before = normalizeText(before);
  after = normalizeText(after);
  if (before === after || !before.trim()) return null;
  const last = (store.getData(slug, 'versions-index') || {})[id];
  if (last && last.fp === fingerprint(before)) return null; // already kept
  const loss = bigLoss(before, after);
  if (last && ms(now) - ms(last.at) < GAP_MS && !loss) return null;
  return keep(store, slug, id, before, { reason: loss ? 'big-change' : 'auto', now });
}

// Publishing: keep every chapter's text as it was when publishing; once the files are written, mark the
// versions readers got (chapters that are out) as published.
function beforePublish(store, now) {
  for (const slug of store.slugs()) {
    for (const e of store.getProject(slug).entries) keep(store, slug, e.id, store.getText(slug, e.id), { reason: 'publish', now });
  }
}
function afterPublish(store, now) {
  for (const slug of store.slugs()) {
    for (const e of store.getProject(slug).entries) {
      if (entryStatus(e, now) === 'released') keep(store, slug, e.id, store.getText(slug, e.id), { reason: 'publish', now, published: true });
    }
  }
}

// Newest first, without the texts.
function list(store, slug, id) {
  const rec = store.getData(slug, `versions/${id}`);
  return rec ? rec.versions.map(({ text, ...v }) => v).reverse() : [];
}
function get(store, slug, id, vid) {
  const rec = store.getData(slug, `versions/${id}`);
  return (rec && rec.versions.find((v) => v.id === Number(vid))) || null;
}

module.exports = { GAP_MS, MAX, REASONS, keep, beforeSave, beforePublish, afterPublish, list, get, bigLoss };
