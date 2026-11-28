'use strict';
// Runs every validator check on the files Export is about to write, and explains problems in plain words.
//
// The full check (JSON Schemas + every rule) is the spec repo's own tools/validate.js. It needs two
// packages the spec repo already installed, so this app borrows them from there instead of adding
// packages of its own. Without the spec repo, it falls back to the copied rules (no schema check).
const fs = require('fs');
const os = require('os');
const path = require('path');
const rules = require('./vendor/rules');
const { hash } = require('./vendor/integrity');

function specRepo() {
  const dir = path.resolve(process.env.OPEN_SERIAL_SPEC || path.join(__dirname, '..', '..', 'Web novel'));
  const ok = fs.existsSync(path.join(dir, 'tools', 'validate.js')) && fs.existsSync(path.join(dir, 'node_modules', 'ajv'));
  return ok ? dir : null;
}

// Plain-word versions of the validator's messages. Codes are stable (spec/edge-cases.md).
const HINTS = {
  E_SCHEDULED_LEAK: 'A chapter’s text would go public before its release time.',
  E_HASH_MISMATCH: 'A file has changed since it was sealed. Publish again from this app.',
  E_SIGNATURE: 'The seal doesn’t check out. Publish again from this app.',
  E_SIGNED_NO_UPDATED: 'A sealed story needs the date it was last changed. Publish again from this app.',
  E_MISSING_FILE: 'A file the novel links to is missing.',
  E_DUP_ID: 'Two chapters have the same id.',
  E_UNKNOWN_VOLUME: 'A chapter is in a volume that doesn’t exist any more. Pick another volume for it.',
  E_UNKNOWN_OFFER_VOLUME: 'An offer covers a volume that doesn’t exist any more.',
  E_DUP_CURRENCY: 'A price lists the same currency twice.',
  W_SALE_NOT_LOWER: 'A sale price is not lower than the usual price.',
  W_DUP_NUMBER: 'Two chapters have the same number. Readers’ apps will order them by date.',
  W_UNKNOWN_VALUE: 'A value isn’t one the format knows yet (maybe a typo).',
  W_NOVEL_NOT_CLAIMING: 'Your profile lists a novel that doesn’t name you as its author, so apps won’t show it as yours.',
  W_FREE_ON_BEFORE_PUBLISHED: 'A chapter becomes free before it is even released.',
};
const COVERED_BY_PRECHECKS = new Set(['E_TEXT', 'W_TEXT', 'E_LOCKED_UNREACHABLE', 'E_NO_CONNECT']);

function plainSchemaMessage(msg, data) {
  let m = msg;
  const entry = /^\/entries\/(\d+)(\/.*)?/.exec(m);
  let where = '';
  if (entry && data && data.entries && data.entries[entry[1]]) {
    where = `“${data.entries[entry[1]].title}”`;
    m = (entry[2] || '/') + m.slice(entry[0].length);
  }
  m = m
    .replace(/must NOT have more than (\d+) characters/, 'is too long (at most $1 characters)')
    .replace(/must NOT have more than (\d+) items/, 'has too many items (at most $1)')
    .replace(/must have required property '([^']+)'/, 'is missing “$1”')
    .replace(/must match pattern "\^\(https:.*/, 'must be a web address starting with https://')
    .replace(/must match format "date-time"/, 'must be a date and time with a time zone')
    .replace(/^\/(\S*)/, (s, p) => (p ? `“${p.replace(/\//g, ' › ')}”` : 'The file'));
  return (where ? where + ' ' : '') + m;
}

function friendly(file, p, data) {
  if (p.code === 'E_SCHEMA') return `${plainSchemaMessage(p.message, data)}`;
  const hint = HINTS[p.code];
  return hint ? `${hint} (${p.message})` : p.message;
}

// Fallback when the spec repo isn't here: the copied rules, without the JSON Schema check.
function rulesOnly(files, now) {
  const results = [];
  const docs = new Map();
  for (const [p, b] of files) if (p.endsWith('.json')) { try { docs.set(p, JSON.parse(b.toString('utf8'))); } catch {} }
  const novelsByUrl = new Map();
  for (const [p, data] of docs) {
    if (!['novel', 'book', 'articles', 'documents'].includes(data.kind)) continue;
    const dir = p.replace(/[^/]*$/, '');
    const archives = new Map();
    const texts = new Map();
    for (const a of data.archives || []) {
      const ap = dir + a.url;
      if (docs.has(ap)) archives.set(rules.resolveUrl(a.url, data.self), docs.get(ap));
      if (files.has(ap) && a.hash && hash(files.get(ap)) !== a.hash) results.push({ file: p, problems: [{ level: 'error', code: 'E_HASH_MISMATCH', message: `Archive ${a.url} does not match its hash` }] });
    }
    for (const e of [...data.entries, ...[...archives.values()].flatMap((a) => a.entries)]) {
      if (e.content && files.has(dir + e.content)) texts.set(rules.resolveUrl(e.content, data.self), files.get(dir + e.content).toString('utf8'));
    }
    results.push({ file: p, problems: rules.checkNovel(data, { archives, texts, now }).problems });
    novelsByUrl.set(data.self, data);
  }
  for (const [p, data] of docs) if (data.kind === 'author') results.push({ file: p, problems: rules.checkAuthorLinks(data, novelsByUrl).problems });
  return { results, verified: [], signed: [] };
}

// files: Map(path -> Buffer) as made by build(). Returns { full, problems: [{level, where, message, code}], signed, verified }.
function check(files, { now = new Date().toISOString() } = {}) {
  const repo = specRepo();
  let out;
  if (repo) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'osa-check-'));
    try {
      for (const [rel, bytes] of files) {
        const p = path.join(tmp, ...rel.split('/'));
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, bytes);
      }
      const { validateFolder } = require(path.join(repo, 'tools', 'validate.js'));
      out = validateFolder(tmp, { now });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  } else {
    out = rulesOnly(files, now);
  }
  const problems = [];
  for (const r of out.results) {
    let data = null;
    try { data = JSON.parse(files.get(r.file).toString('utf8')); } catch {}
    for (const p of r.problems) {
      if (COVERED_BY_PRECHECKS.has(p.code)) continue;
      problems.push({ level: p.level, where: r.file, code: p.code, message: friendly(r.file, p, data) });
    }
  }
  return { full: Boolean(repo), problems, signed: out.signed, verified: out.verified };
}

module.exports = { check, specRepo, plainSchemaMessage };
