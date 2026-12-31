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

// A name that is safe as a single file or folder name (no paths, nothing hidden).
const safeName = (name) => /^[A-Za-z0-9._-]{1,100}$/.test(name) && !name.startsWith('.');

// A brand-new novel project (the workspace's project.json). taken: slugs already used in this workspace.
function newProject(fields = {}, taken = []) {
  const base = slugify(fields.title) || 'novel';
  let slug = base;
  for (let i = 2; taken.includes(slug); i++) slug = `${base}-${i}`;
  return {
    format: 1,
    slug,
    created: new Date().toISOString(),
    novel: {
      id: newNovelId(),
      kind: 'novel',
      address: fields.address || `https://${slug}.example/`,
      title: fields.title || 'Untitled novel',
      ...(['strip', 'pages'].includes(fields.layout) ? { layout: fields.layout } : {}), // a comic (lib/strip.js)
      language: fields.language || 'en',
      status: 'ongoing',
      tags: [],
      warnings: [],
      links: [],
      volumes: [],
      offers: [],
      credits: [],
      license: { id: 'all-rights-reserved' }, // what the law says anyway; the author can allow more
      ai: { training: false, answers: false }, // the same idea for AI companies: not without asking
    },
    copies: { allowed: false, bundle: true, mirrors: [], p2p: [] }, // sharing copies is the author's to allow
    entries: [],
    retiredIds: [],
  };
}

module.exports = { slugify, newId, newNovelId, newProject, safeName, ID_RE };
