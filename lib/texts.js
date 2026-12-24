'use strict';
// What the desk works out from a chapter's text: its bytes, its fingerprint, its words, and what to point out to the
// author. A long novel is thousands of texts, and each of these is needed many times over (the chapter list, publishing,
// every planned release, "is there anything new?"), so each text is read once and the answers are kept.
//
//   about(text)     { text, bytes, hash, print, words, pictures, problems }   worked out when first asked for
//   ready(texts)    works them all out beforehand, in small steps, so the page stays usable meanwhile
//                   ({ read: false }: only the fingerprints)
//   hashOf(bytes)   the standard's fingerprint of any file, remembered per file
const crypto = require('crypto');
const md = require('./vendor/serial-markdown');

const IMAGE_LINE = /^ {0,3}!\[(?:\\.|[^\]\\])*\]\(([^()\s]*)\)[ \t]*$/gm;
const KEEP = 48e6; // letters: many more than one long novel. Beyond that, the oldest go first.
const known = new Map(); // the text as given -> what's known about it
let size = 0;
const hashes = new WeakMap(); // bytes -> their fingerprint

const fingerprint = (digest) => `sha256-${Buffer.from(digest).toString('base64')}`;
function hashOf(bytes) {
  let h = hashes.get(bytes);
  if (!h) hashes.set(bytes, (h = fingerprint(crypto.createHash('sha256').update(bytes).digest())));
  return h;
}

// LF line endings and a final newline, so the same words always give the same fingerprint.
function normalizeText(t) {
  t = String(t || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return t && !t.endsWith('\n') ? t + '\n' : t;
}

class About {
  constructor(raw) { this.text = normalizeText(raw); }
  get bytes() { return this.b || (this.b = Buffer.from(this.text, 'utf8')); }
  get hash() { return hashOf(this.bytes); } // "sha256-…", as in content_hash
  get print() { return Buffer.from(this.hash.slice(7), 'base64').toString('hex'); } // the same, as the desk's records write it
  get words() { return this.w ?? (this.w = md.stats(this.text).words); }
  get pictures() { return this.i || (this.i = this.text.includes('![') ? [...this.text.matchAll(IMAGE_LINE)].map((m) => m[1]) : []); } // the links of its pictures
  get problems() { return this.p || (this.p = md.lint(this.text)); }
}

function about(raw) {
  raw = raw || '';
  let a = known.get(raw);
  if (a) return a;
  known.set(raw, (a = new About(raw)));
  size += raw.length;
  for (const old of known.keys()) {
    if (size <= KEEP || old === raw) break;
    known.delete(old);
    size -= old.length;
  }
  return a;
}

const pause = () => new Promise((resolve) => (globalThis.scheduler && globalThis.scheduler.yield ? globalThis.scheduler.yield().then(resolve) : setTimeout(resolve)));
async function ready(texts, { read = true } = {}) {
  const all = [...texts].map(about);
  // The fingerprints: made by the browser itself, away from the page.
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  const todo = all.filter((a) => !hashes.has(a.bytes));
  for (let i = 0; subtle && i < todo.length; i += 100) {
    await Promise.all(todo.slice(i, i + 100).map(async ({ bytes }) => { hashes.set(bytes, fingerprint(new Uint8Array(await subtle.digest('SHA-256', bytes)))); }));
  }
  if (!read) return;
  let since = Date.now();
  for (const a of all) {
    if (a.w !== undefined && a.p) continue;
    a.words; a.problems; // eslint-disable-line no-unused-expressions
    if (Date.now() - since > 25) { await pause(); since = Date.now(); }
  }
}

module.exports = { about, ready, hashOf, normalizeText, pause };
