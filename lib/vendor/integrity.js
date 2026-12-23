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
// exampleKey('recovery') is her recovery key, exampleSeed() the secret half (for the locked-key example).
const exampleSeed = (use) => crypto.createHash('sha256').update(`open-serial example ${use === 'recovery' ? 'recovery ' : ''}key - public, never use for real`).digest();
const exampleKey = (use) => keyFromSeed(exampleSeed(use));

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

// Check a signature file against an author profile. Returns { ok, reason, publicKey, unknown }.
// pinned: the public keys (raw base64url strings) this app already trusts for this novel's id, if any.
// When pinned is given, the signing key's BYTES must be one of them: a mirror can't swap in its own
// profile and key, and someone who takes over the author's domain can't sign forged copies.
function verifySignatureFile(bytes, sig, author, { pinned } = {}) {
  if (sig.algorithm !== 'ed25519') return { ok: false, unknown: true, reason: `Signature algorithm "${sig.algorithm}" can't be checked by this app` };
  const [profileUrl, keyId] = sig.key.split('#');
  if (!author || author.self !== profileUrl) return { ok: false, reason: 'Signed with a key from a different author profile' };
  const key = (author.keys || []).find((k) => k.id === keyId);
  if (!key) return { ok: false, reason: `Key "${keyId}" is not in the author profile` };
  if (key.type !== 'ed25519') return { ok: false, unknown: true, reason: `Key type "${key.type}" can't be checked by this app` };
  // A revoked key is never trusted again: a thief could fake the "signed" date. Authors re-sign with a new key.
  if (key.revoked) return { ok: false, reason: `Key "${keyId}" has been revoked` };
  // A recovery key only says which key comes next; it never signs novels (permanence 4.3).
  if (key.use && key.use !== 'sign') return { ok: false, reason: `Key "${keyId}" is not a key for signing novels` };
  if (pinned && !pinned.includes(key.public_key)) return { ok: false, keyChanged: true, reason: 'Signed with a key this app has not seen for this novel before' };
  if (!verify(bytes, sig.signature, key.public_key)) return { ok: false, reason: 'Signature does not match the file' };
  return { ok: true, publicKey: key.public_key };
}

// The author changed keys. May an app take the new ones without asking the reader (permanence 4.3)?
// Only if the profile's own signature (author.json.sig) was made with a key the app already trusts for this
// author: one it pinned, or a recovery key it remembered from before. Whether that key is still in the new
// profile doesn't matter: leaving, or being revoked, is often the point of the change.
// Returns { ok, by, keys, recovery }: the keys to pin from now on, and the recovery keys to remember.
function newKeysAccepted(bytes, sig, author, { pinned = [], recovery = [] } = {}) {
  if (sig.algorithm !== 'ed25519') return { ok: false, unknown: true, reason: `Signature algorithm "${sig.algorithm}" can't be checked by this app` };
  if (!author || author.self !== sig.key.split('#')[0]) return { ok: false, reason: 'Signed with a key from a different author profile' };
  const signedBy = (keys) => keys.some((k) => verify(bytes, sig.signature, k));
  const by = signedBy(recovery) ? 'recovery' : signedBy(pinned) ? 'pinned' : null;
  if (!by) return { ok: false, reason: 'Not signed with a key this app already trusts for this author' };
  const live = (author.keys || []).filter((k) => k.type === 'ed25519' && !k.revoked);
  const keys = live.filter((k) => !k.use || k.use === 'sign').map((k) => k.public_key);
  const spare = live.filter((k) => k.use === 'recovery').map((k) => k.public_key);
  // A thief with the main key must not be able to throw out the recovery key: only it can do that.
  return { ok: true, by, keys, recovery: by === 'recovery' ? spare : [...new Set([...recovery, ...spare])] };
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
