'use strict';
// Making the author's seal, the same way wherever it's asked for: the button on You, or by itself the
// first time something is published (lib/releases.js).
const { newId } = require('./ids');

const isoNow = (now) => now.replace(/\.\d+Z$/, 'Z');

// env: the platform (lib/api.js). Makes a new secret key, and lists its public half on the profile.
// retire: the old one was lost or stolen, so it's marked as retired and never trusted again (permanence 4.3).
// If the old one is still here, it vouches for the new one (`handover`: build() seals the profile with it), so
// readers' apps take the new seal without asking.
async function makeSeal(env, now, { retire = false } = {}) {
  const author = env.store.getAuthor() || {};
  const made = await env.keys.create();
  author.keys = author.keys || [];
  const id = newId(author.keys.length ? 'key' : 'main', author.keys.map((k) => k.id));
  // A new key replaces the public example key straight away (that one must never sign real work).
  for (const k of author.keys) if ((k.example || (retire && k.id === author.signingKey)) && !k.revoked) k.revoked = isoNow(now);
  const old = author.keys.find((k) => k.id === author.signingKey);
  if (old && !old.example) author.handover = old.id;
  author.keys.push({ id, public_key: made.publicKey, created: isoNow(now) });
  author.signingKey = id;
  env.store.saveAuthor(author);
  return author;
}

module.exports = { makeSeal, isoNow };
