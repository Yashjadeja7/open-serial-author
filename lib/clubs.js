'use strict';
// Getting a novel found: Discover and clubs (open-serial spec, 8-discovery.md §4 and §10). The author says once
// where a novel should be; the desk asks each place again by itself until it's in. Places read the
// novel from its own web address, so nothing is sent except that address.
// Shared by the page (window.Clubs) and the tests. No requires.
//
// Kept with the novel, never published:  project.clubs = [{ address, name, submit, state, words, at }]
//   state   'listed', 'waiting' (a person looks first), 'offline' (the files aren't online yet), 'problem'

const DEFAULT_CLUBS_URL = 'https://serialclubs.vercel.app/';
const DISCOVER = 'discover'; // the service's own public list, which every copy of Serial Reader shows
const AGAIN_MS = 10 * 60e3;

function clubsUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return DEFAULT_CLUBS_URL;
    return u.href.replace(/[?#].*$/, '').replace(/\/*$/, '/');
  } catch {
    return DEFAULT_CLUBS_URL;
  }
}

const TROUBLE = 'Couldn’t reach the club. Check your connection and try again.';
const isWeb = (a) => { try { return ['https:', 'http:'].includes(new URL(a).protocol); } catch { return false; } };

// The address of a club's info file behind an invite page (its discovery tag).
function infoAddress(html, page) {
  for (const tag of String(html).split(/<\/head\s*>/i)[0].match(/<link\b[^>]*>/gi) || []) {
    const href = /\bhref="([^"]+)"/i.exec(tag);
    if (/type="application\/vnd\.openserial\+json"/i.test(tag) && href) { try { return new URL(href[1].replace(/&amp;/g, '&'), page).href; } catch { return null; } }
  }
  return null;
}

// A code ("482 913") or an invite link -> { club } or { error }.
async function find(input, { service = DEFAULT_CLUBS_URL, fetch = globalThis.fetch } = {}) {
  const text = String(input || '').trim();
  const code = text.replace(/[\s.-]+/g, '');
  if (!text) return { error: 'Type the code first.' };
  if (/^\d+$/.test(code) && code.length !== 6) return { error: 'A code has six numbers.' };
  let link = /^\d{6}$/.test(code) ? service + code : /^https?:\/\//.test(text) ? text : `https://${text}`;
  if (!isWeb(link) || /\s/.test(link)) return { error: 'That isn’t a code or a link. A code has six numbers.' };
  try {
    let res = await fetch(link, { credentials: 'omit' });
    if (res.status === 404) return { error: 'No club has that code.' };
    let body = await res.text();
    if (/^\s*</.test(body)) {
      link = infoAddress(body, res.url || link);
      if (!link) return { error: 'There’s no club at that link.' };
      res = await fetch(link, { credentials: 'omit' });
      body = await res.text();
    }
    const info = JSON.parse(body);
    if (info.kind !== 'directory' || !info.submit) return { error: 'There’s no club at that link.' };
    if (info.adding === 'owner') return { error: `Only the person who runs ${info.name} adds stories to it.` };
    return { club: { address: link, name: String(info.name).slice(0, 100), submit: new URL(info.submit, link).href } };
  } catch {
    return { error: TROUBLE };
  }
}

const WAITING = {
  new: 'Waiting for the club’s owner to look at it.',
  'same-title': 'Another story there has the same title and author name, so a person will look at both.',
  'same-text': 'Another story there starts exactly the same, so a person will look at both.',
};

// Asks one place to list the novel. Resolves to { state, words }.
async function ask(club, novel, { service = DEFAULT_CLUBS_URL, fetch = globalThis.fetch } = {}) {
  try {
    let { submit } = club;
    if (club.address === DISCOVER) submit = (await (await fetch(`${service}.well-known/openserial-directory.json`, { credentials: 'omit' })).json()).submit;
    const res = await fetch(submit, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ novel }) });
    const r = await res.json();
    if (res.ok) return r.state === 'listed' ? { state: 'listed', words: 'It’s in.' } : { state: 'waiting', words: WAITING[r.why] || WAITING.new };
    if (r.error === 'not-reachable') return { state: 'offline', words: 'Goes in by itself once your files are online.' };
    return { state: 'problem', error: r.error, words: r.message || TROUBLE };
  } catch {
    return { state: 'offline', words: 'Couldn’t ask just now. It tries again by itself.' };
  }
}

const due = (club, now) => club.state !== 'listed' && !(club.at && now - Date.parse(club.at) < AGAIN_MS);

// Asks every place the novel isn't in yet. all: also the ones it's in, and without waiting.
// Resolves to the new list, or null if there was nothing to ask.
async function announce(clubs, novel, { all = false, now = Date.now(), ...options } = {}) {
  if (!novel || !(clubs || []).some((c) => all || due(c, now))) return null;
  return Promise.all(clubs.map(async (c) => (all || due(c, now) ? { ...c, ...(await ask(c, novel, options)), at: new Date(now).toISOString() } : c)));
}

module.exports = { DEFAULT_CLUBS_URL, DISCOVER, clubsUrl, infoAddress, find, ask, announce };
