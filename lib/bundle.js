'use strict';
// Checking a permanent-copy bundle (permanence 5.2-5.3), the way a reader app or a mirror would:
// the signature on novel.json proves the archives and chapters through their fingerprints.
// Also makes a BitTorrent magnet link for a bundle (the standard's drafts D7), using only built-in crypto.
const crypto = require('crypto');
const { readZip } = require('./zip');
const { hash, verifySignatureFile } = require('./vendor/integrity');

// The same steps as the reference verifySignatureFile (integrity.js), with the final Ed25519 check
// passed in. The browser's built-in Ed25519 check is asynchronous, so this is too.
async function checkSignature(bytes, sig, author, { pinned, verify }) {
  if (sig.algorithm !== 'ed25519') return { ok: false, reason: `Signature algorithm "${sig.algorithm}" can't be checked by this app` };
  const [profileUrl, keyId] = sig.key.split('#');
  if (!author || author.self !== profileUrl) return { ok: false, reason: 'Signed with a key from a different author profile' };
  const key = (author.keys || []).find((k) => k.id === keyId);
  if (!key) return { ok: false, reason: `Key "${keyId}" is not in the author profile` };
  if (key.type !== 'ed25519') return { ok: false, reason: `Key type "${key.type}" can't be checked by this app` };
  if (key.revoked) return { ok: false, reason: `Key "${keyId}" has been revoked` };
  if (pinned && !pinned.includes(key.public_key)) return { ok: false, reason: 'Signed with a key this app has not seen for this novel before' };
  if (!(await verify(bytes, sig.signature, key.public_key))) return { ok: false, reason: 'Signature does not match the file' };
  return { ok: true };
}

// author: the parsed author.json. pinned: public keys the app already trusts for this novel (optional).
// verify: optional (bytes, signatureB64, publicKeyB64) => bool or Promise, for platforms without Node's crypto.
async function verifyBundle(zipBytes, author, { pinned, verify } = {}) {
  const problems = [];
  let files;
  try { files = readZip(zipBytes); } catch (e) { return { ok: false, problems: [e.message] }; }
  const novelBytes = files.get('novel.json');
  if (!novelBytes) return { ok: false, problems: ['The bundle has no novel.json'] };
  const novel = JSON.parse(novelBytes.toString('utf8'));
  // No profile from elsewhere? Use the copy inside the bundle (permanence 5.3.1a). Trust in its key still
  // comes from pinning: without `pinned`, this only proves the bundle is consistent with itself.
  if (!author) {
    const inside = [...files.keys()].find((k) => /^author\/[^/]+\.json$/.test(k));
    if (inside) author = JSON.parse(files.get(inside).toString('utf8'));
  }
  const sigBytes = files.get('novel.json.sig');
  if (!sigBytes) problems.push('The bundle is not signed, so it can only be checked against a novel file you already trust');
  else {
    const sig = JSON.parse(sigBytes.toString('utf8'));
    const res = verify ? await checkSignature(novelBytes, sig, author, { pinned, verify }) : verifySignatureFile(novelBytes, sig, author, { pinned });
    if (!res.ok) problems.push(`Signature: ${res.reason}`);
  }
  if (!novel.updated) problems.push('novel.json has no "updated" date');
  const entries = [...novel.entries];
  for (const a of novel.archives || []) {
    const b = files.get(a.url);
    if (!b) { problems.push(`Missing archive ${a.url}`); continue; }
    if (a.hash && hash(b) !== a.hash) problems.push(`Archive ${a.url} has been changed`);
    entries.push(...JSON.parse(b.toString('utf8')).entries);
  }
  for (const e of entries) {
    if (e.access === 'locked' && e.content) problems.push(`Locked chapter "${e.id}" has its text in the bundle`);
    if (!e.content) continue;
    const b = files.get(e.content);
    if (!b) problems.push(`Missing chapter file ${e.content}`);
    else if (e.content_hash && hash(b) !== e.content_hash) problems.push(`Chapter "${e.id}" has been changed`);
  }
  return { ok: problems.length === 0, problems, novel, files: [...files.keys()] };
}

// ---- BitTorrent (v1) magnet link for one file: needs no network, just fingerprints ----
function bencode(v) {
  if (Buffer.isBuffer(v)) return Buffer.concat([Buffer.from(`${v.length}:`), v]);
  if (typeof v === 'string') return bencode(Buffer.from(v, 'utf8'));
  if (typeof v === 'number') return Buffer.from(`i${Math.trunc(v)}e`);
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(bencode), Buffer.from('e')]);
  const keys = Object.keys(v).sort();
  return Buffer.concat([Buffer.from('d'), ...keys.flatMap((k) => [bencode(k), bencode(v[k])]), Buffer.from('e')]);
}

function torrentFor(name, bytes, pieceLength = 256 * 1024) {
  const pieces = [];
  for (let i = 0; i < bytes.length; i += pieceLength) pieces.push(crypto.createHash('sha1').update(bytes.subarray(i, i + pieceLength)).digest());
  const info = { length: bytes.length, name, 'piece length': pieceLength, pieces: Buffer.concat(pieces) };
  const infoHash = crypto.createHash('sha1').update(bencode(info)).digest('hex');
  return {
    torrent: bencode({ info }),
    magnet: `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(name)}&xl=${bytes.length}`,
  };
}

module.exports = { verifyBundle, torrentFor, bencode };
