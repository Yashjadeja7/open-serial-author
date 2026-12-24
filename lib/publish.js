'use strict';
// Check and Export, used by the web app and by bin/export.js (for scheduled releases).
const path = require('path');
const { build } = require('./build');
const { check } = require('./check');
const { loadKey, defaultKeysDir } = require('./keys');
const fs = require('fs');
const { writeExport, MARKER } = require('./store');
const { torrentFor } = require('./bundle');

const ORDER = { error: 0, warning: 1, note: 2 };

function activeKey(author, keysDir, problems) {
  if (!author || !author.signingKey) return null;
  const rec = (author.keys || []).find((k) => k.id === author.signingKey);
  if (!rec) { problems.push({ level: 'error', where: 'Profile', message: `Your seal is missing from your profile. Make a new one on the You page.` }); return null; }
  if (rec.revoked) { problems.push({ level: 'error', where: 'Profile', message: `Your seal was retired. Make a new one on the You page.` }); return null; }
  const key = loadKey(keysDir, rec);
  if (!key) problems.push({ level: 'error', where: 'Profile', message: 'Your seal isn’t on this computer. On the You page you can bring it back from its backup file, or make a new one.' });
  return key;
}

// Build + check, without writing anything. `workspace` (optional) is built instead of the saved one.
async function prepare(store, { now = new Date().toISOString(), keysDir = defaultKeysDir(), workspace, readerApp } = {}) {
  const ws = workspace || store.load();
  const keyProblems = [];
  const key = activeKey(ws.author, keysDir, keyProblems);
  const before = ws.author && (ws.author.keys || []).find((k) => k.id === ws.author.handover);
  const built = await build(ws, { now, key, oldKey: key && before ? loadKey(keysDir, before) : null, readerApp });
  for (const r of built.reports) {
    if (!r.bundle) continue;
    const { torrent, magnet } = torrentFor(path.posix.basename(r.bundle.path), built.files.get(r.bundle.path));
    built.files.set(r.bundle.path + '.torrent', torrent);
    r.bundle.magnet = magnet;
  }
  const checked = check(built.files, { now });
  const problems = [...keyProblems, ...built.problems, ...checked.problems].sort((a, b) => ORDER[a.level] - ORDER[b.level]);
  return { built, problems, ok: !problems.some((p) => p.level === 'error'), fullCheck: checked.full, signed: checked.signed, verified: checked.verified };
}

// Build, check, and if there are no errors, write the export folder and remember what was released.
// Locked chapters for the author's host go to their own folder (`privateDir`), never inside the export.
async function publish(store, { now, keysDir, readerApp, outDir = path.join(store.dir, 'export'), privateDir = path.join(store.dir, 'private') } = {}) {
  outDir = path.resolve(outDir);
  privateDir = path.resolve(privateDir);
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  if (inside(privateDir, outDir) || inside(outDir, privateDir)) throw new Error('The folder for locked chapters must not be inside the folder you upload (or hold it).');
  const res = await prepare(store, { now, keysDir, readerApp });
  if (!res.ok) return { ...res, written: false };
  writeExport(outDir, res.built.files);
  // Without a host nothing is written here; a folder from an earlier publish is emptied, so it never
  // holds chapters that are no longer locked.
  if (res.built.privateFiles.size || fs.existsSync(path.join(privateDir, MARKER))) writeExport(privateDir, res.built.privateFiles);
  for (const p of res.built.projects) store.saveProject(p);
  if (res.built.authorMemory) store.saveAuthor({ ...store.getAuthor(), publishing: res.built.authorMemory });
  return { ...res, written: true, outDir, privateDir: res.built.privateFiles.size ? privateDir : null };
}

module.exports = { prepare, publish };
