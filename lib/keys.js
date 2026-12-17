'use strict';
// The author's secret signing key (permanence 4.5). It lives OUTSIDE the workspace and the
// export folder, so it can never be uploaded by accident. Same seed-file format as the spec's
// tools/seal.js (64 hex characters), so either tool can use the other's key.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { keyFromSeed, readSeed, exampleKey } = require('./vendor/integrity');

const defaultKeysDir = () => process.env.AUTHOR_KEYS || path.join(os.homedir(), '.open-serial-author', 'keys');

const inside = (child, parent) => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// File name = the public key, so a key is found by what's in author.json.
const seedPath = (keysDir, publicKey) => path.join(keysDir, `${publicKey}.seed`);

function assertSafeDir(keysDir, workspaceDir) {
  if (workspaceDir && inside(keysDir, workspaceDir)) {
    throw new Error('The secret key folder is inside the workspace, so it could be published. Choose a folder outside it.');
  }
}

function createKey(keysDir, workspaceDir) {
  assertSafeDir(keysDir, workspaceDir);
  fs.mkdirSync(keysDir, { recursive: true });
  const seed = crypto.randomBytes(32);
  const key = keyFromSeed(seed);
  fs.writeFileSync(seedPath(keysDir, key.publicKeyB64), seed.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  return { publicKey: key.publicKeyB64, file: seedPath(keysDir, key.publicKeyB64) };
}

// Restore a backup (the 64 hex characters) on a new computer.
function importKey(keysDir, seedText, workspaceDir) {
  assertSafeDir(keysDir, workspaceDir);
  const seed = readSeed(Buffer.from(String(seedText)));
  const key = keyFromSeed(seed);
  fs.mkdirSync(keysDir, { recursive: true });
  const file = seedPath(keysDir, key.publicKeyB64);
  if (!fs.existsSync(file)) fs.writeFileSync(file, seed.toString('hex') + '\n', { mode: 0o600 });
  return { publicKey: key.publicKeyB64, file };
}

// keyRecord is the entry in the author's profile: { id, public_key, example? }.
// Returns { keyId, privateKey, publicKeyB64 } or null if the secret isn't on this computer.
function loadKey(keysDir, keyRecord) {
  if (!keyRecord) return null;
  if (keyRecord.example) {
    const k = exampleKey();
    return { keyId: keyRecord.id, privateKey: k.privateKey, publicKeyB64: k.publicKeyB64, example: true };
  }
  const file = seedPath(keysDir, keyRecord.public_key);
  if (!fs.existsSync(file)) return null;
  const k = keyFromSeed(readSeed(fs.readFileSync(file)));
  if (k.publicKeyB64 !== keyRecord.public_key) throw new Error(`The key file ${file} does not match the public key in your profile`);
  return { keyId: keyRecord.id, privateKey: k.privateKey, publicKeyB64: k.publicKeyB64 };
}

function backupText(keysDir, publicKey) {
  return fs.readFileSync(seedPath(keysDir, publicKey), 'utf8').trim();
}

// Admin keys for the author's own hosts, by host address: next to the seal, outside the workspace, so
// they are never uploaded or copied with the work. Readable by this user only.
function hostKeys(keysDir) {
  const file = path.join(keysDir, 'host-keys.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return {
    where: file,
    get: (base) => read()[base] || null,
    set(base, key) {
      const all = read();
      if (key) all[base] = key; else delete all[base];
      fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify(all, null, 2) + '\n', { mode: 0o600 });
      fs.chmodSync(file, 0o600);
    },
  };
}

module.exports = { defaultKeysDir, createKey, importKey, loadKey, backupText, seedPath, inside, hostKeys };
