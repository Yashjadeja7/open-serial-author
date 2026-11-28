'use strict';
// Permanent ids (core 1.6, 3.2.1): letters, digits, ".", "_" and "-", up to 64 characters.
// Made once from the title, then never changed or reused, even if the chapter is renamed or deleted.
const crypto = require('crypto');

const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

function slugify(text, max = 40) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // drop accents: "Café" -> "Cafe"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

// A new id that has never been used in this novel (taken = current ids plus retired ones).
// Titles in other scripts (Hindi, Japanese...) have no Latin letters, so they get "<fallback>-<random>".
function newId(title, taken, fallback = 'entry') {
  const used = new Set(taken);
  let base = slugify(title);
  if (!base) base = `${fallback}-${crypto.randomBytes(3).toString('hex')}`;
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  return id;
}

const newNovelId = () => `urn:uuid:${crypto.randomUUID()}`;

module.exports = { slugify, newId, newNovelId, ID_RE };
