'use strict';
// Following a novel from Mastodon and the apps it talks to (open-serial spec, drafts.md D11). A bridge gives the novel an
// account there and posts its new chapters. Only the novel file can switch it on; the desk then tells the bridge to look.
// Shared by the page (window.Bridge) and the tests. No requires.
//
// Kept with the novel:  project.bridge = { service, name, off, state, words, handle, page, followers, at }
//   service, name  go into the published novel file (lib/build.js); the rest never leaves the desk
//   off            switched off here, and the bridge hasn't seen the new file yet
//   state          'on', 'waiting' (for the next publish, or for the files to be online), 'problem'

const EXTENSION = 'https://openserial.example/ext/bridge/1';
const AGAIN_MS = 10 * 60e3;

// There is no bridge of our own yet, so without a setting the switch isn't shown.
function bridgeUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null;
    return `${u.origin}/`;
  } catch {
    return null;
  }
}

// "Das Salzlicht: Ä Tale" -> "das-salzlicht-a-tale". Letters that have no simple form are left out.
function nameFrom(title) {
  const s = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '');
  return (s.length > 30 ? s.slice(0, 31).replace(/-[^-]*$/, '').slice(0, 30) : s).replace(/-+$/, '');
}
const nameOk = (name) => /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])$/.test(name || '');
const handle = (service, name) => `@${name}@${new URL(service).host}`;

// What goes into the novel file, or null.
const extension = (b) => (b && !b.off && bridgeUrl(b.service) && nameOk(b.name) ? { [EXTENSION]: { service: bridgeUrl(b.service), name: b.name } } : null);

const PUBLISH = 'Publish once more to switch it on.';
// Tells the bridge to look at the novel now. Resolves to the new record, or null when it's off and the bridge knows.
async function ask(b, novel, { fetch = globalThis.fetch, now = Date.now() } = {}) {
  const at = new Date(now).toISOString();
  const { off, service, name } = b;
  const base = { service, name, ...(off ? { off } : {}), at };
  try {
    const res = await fetch(`${service}novels`, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ novel }) });
    const r = await res.json();
    if (off) return res.ok ? { ...base, state: 'waiting', words: 'Publish once more to switch it off.' } : ['switched-off', 'unlisted', 'gone'].includes(r.error) ? null : { ...base, state: 'waiting', words: 'It’s switched off when your files are online again.' };
    if (res.ok) return { ...base, state: 'on', handle: String(r.handle || '').slice(0, 300), page: /^https?:\/\//.test(r.page || '') ? r.page : undefined, followers: Number(r.followers) || 0 };
    if (r.error === 'switched-off') return { ...base, state: 'waiting', words: PUBLISH };
    if (r.error === 'not-reachable') return { ...base, state: 'waiting', words: 'Goes on by itself once your files are online.' };
    return { ...base, state: 'problem', error: r.error, words: String(r.message || 'Something went wrong. It tries again by itself.').slice(0, 300) };
  } catch {
    return b.state === 'on' ? { ...b, at } : { ...base, state: b.state || 'waiting', words: 'Couldn’t ask the bridge just now. It tries again by itself.' };
  }
}
// Do two records ask for the same thing? Not what the bridge said about it.
const same = (a, b) => Boolean(a && b && a.service === b.service && a.name === b.name && Boolean(a.off) === Boolean(b.off));
const due = (b, now = Date.now()) => Boolean(b && !(b.at && now - Date.parse(b.at) < AGAIN_MS));

module.exports = { EXTENSION, PUBLISH, bridgeUrl, nameFrom, nameOk, handle, extension, ask, same, due };
