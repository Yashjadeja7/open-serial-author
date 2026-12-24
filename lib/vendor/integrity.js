'use strict';
// Hashes and signatures (spec/6-permanence.md), using only Node's built-in crypto.
const crypto = require('crypto');

// "sha256-<base64>" of exact bytes, the same format as web Subresource Integrity.
function hash(bytes) {
  return 'sha256-' + crypto.createHash('sha256').update(bytes).digest('base64');
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

// Make an Ed25519 key pair from a 32-byte seed (so a test key can be rebuilt from a public phrase).
function keyFromSeed(seed) {
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const publicKey = crypto.createPublicKey(privateKey);
  return { privateKey, publicKey, publicKeyB64: b64url(publicKey.export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length)) };
}

function newKey() {
  return keyFromSeed(crypto.randomBytes(32));
}

// The example author's key. Built from a phrase anyone can read: NEVER use it for real files.
// exampleSeed() is its secret half (for the locked-key example).
const exampleSeed = () => crypto.createHash('sha256').update('open-serial example key - public, never use for real').digest();
const exampleKey = () => keyFromSeed(exampleSeed());

function sign(bytes, privateKey) {
  return b64url(crypto.sign(null, Buffer.from(bytes), privateKey));
}

function publicKeyFromB64(b64) {
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(b64, 'base64url')]), format: 'der', type: 'spki' });
}

function verify(bytes, signatureB64, publicKeyB64) {
  try {
    return crypto.verify(null, Buffer.from(bytes), publicKeyFromB64(publicKeyB64), Buffer.from(signatureB64, 'base64url'));
  } catch {
    return false;
  }
}

// Check a novel's seal, in the order of spec/6-permanence.md 4.2. Returns { ok, reason, publicKey, unknown, keyChanged }.
// pinned: the public keys (raw base64url strings) this app already remembers for this novel, if any.
// 1. A remembered key fits: done. The author's page isn't needed, so this works when the site is gone, and
//    nobody who takes over the author's address can spoil it by editing the page.
// 2. Otherwise the author's profile says whose key it is. No profile: can't be checked, which isn't "wrong".
// 3. It fits, but the app remembers another key: keyChanged. The reader decides, or newKeysAccepted() below.
function verifySignatureFile(bytes, sig, author, { pinned } = {}) {
  if (sig.algorithm !== 'ed25519') return { ok: false, unknown: true, reason: `Signature algorithm "${sig.algorithm}" can't be checked by this app` };
  const known = (pinned || []).find((k) => verify(bytes, sig.signature, k));
  if (known) return { ok: true, publicKey: known };
  if (!author) return { ok: false, unknown: true, reason: 'The author profile that names the key could not be loaded' };
  const [profileUrl, keyId] = sig.key.split('#');
  if (author.self !== profileUrl) return { ok: false, reason: 'Signed with a key from a different author profile' };
  const key = (author.keys || []).find((k) => k.id === keyId);
  if (!key) return { ok: false, reason: `Key "${keyId}" is not in the author profile` };
  if (key.type !== 'ed25519') return { ok: false, unknown: true, reason: `Key type "${key.type}" can't be checked by this app` };
  if (!verify(bytes, sig.signature, key.public_key)) return { ok: false, reason: 'Signature does not match the file' };
  // A retired key is never trusted for the first time, whatever the date: a thief could fake the date.
  if (key.revoked) return { ok: false, reason: `Key "${keyId}" has been revoked` };
  // A key made for something else never signs novels.
  if (key.use && key.use !== 'sign') return { ok: false, reason: `Key "${keyId}" is not a key for signing novels` };
  if (pinned && pinned.length) return { ok: false, keyChanged: true, publicKey: key.public_key, reason: 'Signed with a key this app has not seen for this novel before' };
  return { ok: true, publicKey: key.public_key };
}

// The author changed keys. May an app take the new ones without asking the reader (permanence 4.3.1)?
// Only if the profile's own signature (author.json.sig) was made with a key the app already remembers for
// this author. Whether that key is still in the new profile doesn't matter: leaving is often the point.
// newest: the latest "updated" of a sealed profile this app has seen; an older one is refused (4.4).
// Returns { ok, reason, keys }: the keys to remember from now on.
function newKeysAccepted(bytes, sig, author, { pinned = [], newest } = {}) {
  if (sig.algorithm !== 'ed25519') return { ok: false, unknown: true, reason: `Signature algorithm "${sig.algorithm}" can't be checked by this app` };
  if (!author || author.self !== sig.key.split('#')[0]) return { ok: false, reason: 'Signed with a key from a different author profile' };
  if (newest && !(Date.parse(author.updated) >= Date.parse(newest))) return { ok: false, reason: 'An older profile than one this app has already seen' };
  if (!pinned.some((k) => verify(bytes, sig.signature, k))) return { ok: false, reason: 'Not signed with a key this app already trusts for this author' };
  return { ok: true, keys: (author.keys || []).filter((k) => k.type === 'ed25519' && !k.revoked && (!k.use || k.use === 'sign')).map((k) => k.public_key) };
}

// Read a seed file written by any editor or shell (UTF-8, UTF-8 with BOM, or UTF-16 from Windows PowerShell).
function readSeed(buf) {
  let text;
  if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString('utf16le');
  else if (buf[0] === 0xfe && buf[1] === 0xff) text = Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  else text = buf.toString('utf8').replace(/^﻿/, '');
  const seed = Buffer.from(text.trim(), 'hex');
  if (seed.length !== 32 || !/^[0-9a-fA-F]{64}$/.test(text.trim())) throw new Error('Seed file must hold exactly 64 hex characters');
  return seed;
}

module.exports = { hash, keyFromSeed, newKey, exampleKey, exampleSeed, sign, verify, verifySignatureFile, newKeysAccepted, readSeed };
