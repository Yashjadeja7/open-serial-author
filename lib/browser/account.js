'use strict';
// The author's account, in the web version: sign in, keep the desk in the account (drafts included),
// and put novels online at the author's own address there. The account is an Open Serial account
// provider (spec/3-readers.md §6) that also keeps desks and publishes (spec/9-publishing.md).
//
//   signInAddress() -> where to send the browser; finishSignIn(search) -> when it comes back
//   sync()          the desk here and the one in the account become the same (lib/desk-sync.js)
//   goLive(now)     builds and seals every release, now and planned, and sends them (lib/releases.js)
//
// The seal never goes along: files are sealed here first. Everything is passed in (the store, fetch,
// a queue so two changes never interleave), so tests run it in Node against the real provider.
const Sync = require('../desk-sync');
const History = require('../history');
const Releases = require('../releases');
const HostAdmin = require('../host-admin');
const { HttpError } = require('../api');
const { sha256 } = require('./shims');
const { about, ready, hashOf } = require('../texts');

const DESK = 'writing-desk';
const SCOPES = 'openid profile openserial:desk openserial:publish';
const PENDING = 'secret/signin';
const TOKENS = 'secret/account';
const STATE = 'sync/state'; // { etag, files: { path: { hash, size } }, at }
const ROUNDS = 6;

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const inAddress = (hash) => hash.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
const tagOf = (v) => (v ? v.replace(/^W\//, '') : v); // a proxy that compresses answers may mark the tag "weak"
const isLocal = (u) => ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);

class Offline extends Error {}

function createAccount({ env, exclusive, accountUrl, appUrl, fetch = (...a) => globalThis.fetch(...a), clock = () => new Date().toISOString() }) {
  const { store } = env;
  let base = null;
  try {
    const u = new URL(accountUrl);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && isLocal(u))) base = u.origin;
  } catch { /* no account service set up: the desk works without one */ }
  const listeners = new Set();
  let info = null; // the provider's addresses
  let running = null; // the sync in progress
  let again = false;
  let trouble = null; // why the last sync didn't work, in plain words
  const tell = (what) => { for (const fn of listeners) fn(what); };

  // ---------- requests ----------

  async function net(address, options) {
    try { return await fetch(address, { credentials: 'omit', cache: 'no-store', ...options }); } catch { throw new Offline('No connection right now.'); }
  }
  async function addresses() {
    if (info) return info;
    const [a, b] = await Promise.all(['openid-configuration', 'openserial.json'].map(async (n) => {
      const r = await net(`${base}/.well-known/${n}`);
      if (!r.ok) throw new Offline('The account service isn’t answering right now.');
      return r.json();
    }));
    const own = (x) => { const u = new URL(x); if (u.origin !== base) throw new Error('The account service’s addresses don’t match.'); return u.href.replace(/\/$/, ''); };
    info = { authorize: own(a.authorization_endpoint), token: own(a.token_endpoint), userinfo: own(a.userinfo_endpoint), revoke: a.revocation_endpoint ? own(a.revocation_endpoint) : null, issuer: a.issuer, desk: own(b.desk), publish: own(b.publish), name: b.name };
    return info;
  }

  const tokens = () => store.getSecret(TOKENS);
  const signedIn = () => Boolean(base && tokens() && tokens().refresh);
  const form = (o) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });

  let refreshing = null;
  const refresh = () => (refreshing ||= (async () => {
    const t = tokens();
    const r = await net((await addresses()).token, form({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: clientId() }));
    if (r.status === 400 || r.status === 401) {
      // Another tab may have used this one-time token a moment ago and saved a newer one.
      await env.reload();
      if (tokens() && tokens().refresh !== t.refresh) return;
      await exclusive(() => { store.setSecret(TOKENS, { ...t, refresh: null, access: null }); return env.flush(); });
      tell({ signedOut: true });
      throw new HttpError(401, 'You’ve been signed out. Sign in again to keep saving to your account.');
    }
    if (!r.ok) throw new Offline('The account service isn’t answering right now.');
    const d = await r.json();
    await exclusive(() => { store.setSecret(TOKENS, { ...tokens(), access: d.access_token, refresh: d.refresh_token || t.refresh, expires: Date.now() + (d.expires_in || 3600) * 1000 }); return env.flush(); });
  })().finally(() => { refreshing = null; }));

  async function call(address, { method = 'GET', headers = {}, body, json, retry = true } = {}) {
    if (!signedIn()) throw new HttpError(401, 'Sign in first.');
    if (!tokens().access || tokens().expires < Date.now() + 30000) await refresh();
    const r = await net(address, { method, headers: { ...headers, ...(json ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${tokens().access}` }, body: json ? JSON.stringify(json) : body });
    if (r.status === 401 && retry) { await refresh(); return call(address, { method, headers, body, json, retry: false }); }
    return r;
  }
  async function failed(r, what) {
    const d = await r.json().catch(() => ({}));
    if (r.status === 507) return new HttpError(507, 'Your account is full. Large pictures take the most room: make them smaller, or remove a novel you no longer need.');
    if (r.status === 413) return new HttpError(413, 'One of your files is over 4 MB, too big for your account. It’s probably a picture: use a smaller one.');
    if (r.status === 429) return new HttpError(429, 'That was a lot at once. It will carry on in a few minutes.');
    if (r.status >= 500) return new Offline('The account service has a problem right now.');
    return new HttpError(r.status, d.error_description || `${what} didn’t work (${r.status}).`);
  }

  // ---------- signing in ----------

  const clientId = () => new URL('openserial-client.json', appUrl).href;

  // Where to send the browser. `back` is the #/page to come back to.
  async function signInAddress(back = '#/', { create = false } = {}) {
    const at = await addresses();
    const verifier = random();
    const state = random();
    await exclusive(() => { store.setSecret(PENDING, { verifier, state, back, at: Date.now() }); return env.flush(); });
    const u = new URL(at.authorize);
    const challenge = b64url(sha256(Buffer.from(verifier)));
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId(), redirect_uri: appUrl, scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256', nonce: random() })) u.searchParams.set(k, v);
    if (create) u.searchParams.set('prompt', 'create');
    return u.href;
  }

  // The browser is back with ?code=…&state=…. Answers { back, signedIn, message }.
  async function finishSignIn(search) {
    const q = new URLSearchParams(search);
    const p = store.getSecret(PENDING);
    await exclusive(() => { store.setSecret(PENDING, null); return env.flush(); });
    if (!p || q.get('state') !== p.state || Date.now() - p.at > 30 * 60 * 1000) return { back: '#/', signedIn: signedIn(), message: signedIn() ? null : 'That sign-in took too long or came from another window. Please try again.' };
    if (q.get('error')) return { back: p.back, signedIn: false, message: q.get('error') === 'access_denied' ? 'Not signed in. Your desk is still here, in this browser.' : 'Signing in didn’t work. Please try again.' };
    const at = await addresses();
    if (q.get('iss') && q.get('iss') !== at.issuer) return { back: p.back, signedIn: false, message: 'That answer came from the wrong place, so it was ignored. Please try again.' };
    const r = await net(at.token, form({ grant_type: 'authorization_code', code: q.get('code') || '', redirect_uri: appUrl, client_id: clientId(), code_verifier: p.verifier }));
    if (!r.ok) return { back: p.back, signedIn: false, message: 'Signing in didn’t work. Please try again.' };
    const d = await r.json();
    const who = await net(at.userinfo, { headers: { Authorization: `Bearer ${d.access_token}` } }).then((x) => (x.ok ? x.json() : {}));
    const old = tokens();
    await exclusive(() => {
      // Someone else's account in this browser: the two desks must not mix by accident.
      if (old && old.sub && old.sub !== who.sub) { store.clearWorkspace(); store.forgetSync(); }
      store.setSecret(TOKENS, { access: d.access_token, refresh: d.refresh_token, expires: Date.now() + (d.expires_in || 3600) * 1000, sub: who.sub, name: who.name || '' });
      return env.flush();
    });
    return { back: p.back, signedIn: true };
  }

  // Signs out and clears this browser's copy, after making sure the account has everything.
  async function signOut({ keepHere = false } = {}) {
    const t = tokens();
    if (!keepHere) { await sync(); if (trouble) throw new HttpError(409, `Your latest changes aren’t in your account yet (${trouble}) Try again in a moment.`); }
    try { const at = await addresses(); if (at.revoke && t && t.refresh) await net(at.revoke, form({ token: t.refresh, client_id: clientId() })); } catch { /* it expires by itself */ }
    await exclusive(() => { store.setSecret(TOKENS, null); store.forgetSync(); if (!keepHere) store.clearWorkspace({ seals: true }); return env.flush(); });
    tell({ signedOut: true });
  }

  // ---------- the desk in the account ----------

  // Every file of the desk here, with its fingerprint (worked out again only for what changed).
  const prints = new Map();
  function filesHere() {
    const out = {};
    for (const key of store.keys('')) {
      const path = Sync.pathOf(key);
      if (!path) continue;
      const kept = store.away(key);
      if (kept) { out[path] = { hash: kept.hash, size: kept.size }; continue; } // a picture: known without opening it
      const value = store.get(key);
      let p = prints.get(key);
      if (!p || p.value !== value) { const bytes = key.startsWith('text/') ? about(value).bytes : Sync.encode(key, value); p = { value, hash: hashOf(bytes), size: bytes.length }; prints.set(key, p); }
      out[path] = { hash: p.hash, size: p.size };
    }
    return out;
  }
  const justHashes = (files) => Object.fromEntries(Object.entries(files).map(([p, f]) => [p, f.hash]));
  const isExample = () => { const a = store.get('author'); const k = a && (a.keys || []).find((x) => x.id === a.signingKey); return Boolean(k && k.example); };

  // From one list of files to the next: what's new or changed, and what goes (publishing 3.6 and 5.1).
  const difference = (was, now) => ({
    files: Object.fromEntries(Object.entries(now).filter(([p, f]) => !was[p] || was[p].hash !== f.hash)),
    remove: Object.keys(was).filter((p) => !now[p]),
  });

  const AT_ONCE = 8;
  async function send(where, list, bytesFor) {
    for (let i = 0; i < list.length; i += AT_ONCE) {
      await Promise.all(list.slice(i, i + AT_ONCE).map(async (hash) => {
        const bytes = await bytesFor(hash);
        if (!bytes) throw new Offline('The desk changed while it was being saved.');
        const r = await call(`${where}/files/${inAddress(hash)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
        if (!r.ok) throw await failed(r, 'Saving');
      }));
    }
  }

  async function fetchFile(where, f) {
    const r = await call(`${where}/files/${inAddress(f.hash)}`);
    if (!r.ok) throw await failed(r, 'Opening your desk');
    const bytes = Buffer.from(new Uint8Array(await r.arrayBuffer()));
    if (hashOf(bytes) !== f.hash) throw new Offline('A file arrived damaged.');
    return bytes;
  }

  async function round() {
    const at = await addresses();
    const mine = `${at.desk}/${DESK}`;
    const state = store.get(STATE) || { etag: null, files: {} };
    const r = await call(mine, state.etag ? { headers: { 'If-None-Match': state.etag } } : {});
    if (!r.ok && r.status !== 304) throw await failed(r, 'Opening your desk');
    const there = r.status === 304 ? { files: state.files, etag: state.etag } : { files: (await r.json()).files || {}, etag: tagOf(r.headers.get('ETag')) };
    const theirs = justHashes(there.files);
    const first = !state.etag;

    // An example someone was looking around in gives way to their real desk.
    if (first && Object.keys(theirs).length && isExample()) await exclusive(() => { store.clearWorkspace(); return env.flush(); });

    await ready(store.keys('text/').map((k) => store.get(k)), { read: false }); // a long novel's fingerprints, without holding up the page
    const here = filesHere();
    const steps = Sync.plan(justHashes(here), theirs, justHashes(state.files));
    const fetched = new Map();
    const wanted = [...steps.take, ...steps.both].filter((p) => Sync.keyOf(p));
    for (let i = 0; i < wanted.length; i += 6) await Promise.all(wanted.slice(i, i + 6).map(async (p) => fetched.set(p, await fetchFile(at.desk, there.files[p]))));

    // Put it all in place at once, unless something here changed while we were fetching.
    const now = clock();
    const changed = await exclusive(async () => {
      const fresh = filesHere();
      for (const p of [...wanted, ...steps.drop]) if ((fresh[p] || {}).hash !== (here[p] || {}).hash) return null;
      const touched = [];
      for (const p of steps.drop) { const key = Sync.keyOf(p); if (key) { store.del(key); touched.push(key); } }
      for (const p of wanted) {
        const key = Sync.keyOf(p);
        const value = Sync.decode(key, fetched.get(p));
        if (steps.take.includes(p)) { store.set(key, value); touched.push(key); continue; }
        if (first && key.startsWith('project/')) { // the same name for two different novels: this one moves over
          const local = store.get(key);
          if (local.novel.id !== value.novel.id) { await store.open(local.slug); store.renameNovel(local.slug); store.set(key, value); touched.push(key); continue; }
        }
        await store.openKeys([key]);
        const { value: merged, keepText } = Sync.mergeFile(key, store.get(key), value, store.get(`sync/base/${key}`));
        if (keepText) { const [, slug, id] = key.split('/'); History.keep(store, slug, id, keepText, { reason: 'device', now }); }
        store.set(key, merged);
        touched.push(key);
      }
      await env.flush();
      return touched;
    });
    if (changed === null) return false;
    if (changed.length) tell({ changed });

    // Send what the account doesn't have.
    const final = filesHere();
    const etag = there.etag;
    if (JSON.stringify(justSorted(final)) !== JSON.stringify(justSorted(there.files))) {
      const byHash = new Map(Object.entries(final).map(([p, f]) => [f.hash, Sync.keyOf(p)]));
      // Pictures are read one by one, when they're sent. One that changed meanwhile isn't the one that was asked for.
      const values = new Map([...byHash].filter(([, key]) => !store.away(key)).map(([hash, key]) => [hash, store.get(key)]));
      const bytesFor = async (hash) => {
        const key = byHash.get(hash);
        if (values.has(hash)) return Sync.encode(key, values.get(hash));
        const value = key && (await store.fetchOne(key));
        const bytes = value && Sync.encode(key, value);
        return bytes && hashOf(bytes) === hash ? bytes : null;
      };
      const body = { spec: '1.0', kind: 'desk', ...difference(there.files, final) };
      let answer = null;
      for (let i = 0; i < 3; i++) {
        answer = await call(mine, { method: 'PATCH', headers: { 'If-Match': etag }, json: body });
        if (answer.status !== 409) break;
        const { missing = [] } = await answer.json();
        await send(at.desk, missing, bytesFor);
      }
      if (answer.status === 412) return false;
      if (!answer.ok) throw await failed(answer, 'Saving');
      await remember(tagOf(answer.headers.get('ETag')), final);
    } else await remember(etag, final);
    return JSON.stringify(justHashes(filesHere())) === JSON.stringify(justHashes(final)); // typed meanwhile: go round again
  }
  const justSorted = (files) => Object.entries(files).map(([p, f]) => [p, f.hash]).sort(([a], [b]) => (a < b ? -1 : 1));

  // What both sides agree on, kept to compare with next time.
  const remember = (etag, files) => exclusive(() => {
    const old = (store.get(STATE) || { files: {} }).files;
    for (const p of new Set([...Object.keys(old), ...Object.keys(files)])) {
      const key = Sync.keyOf(p);
      if (!/^(author$|project\/|text\/)/.test(key || '')) continue;
      if (!files[p]) store.del(`sync/base/${key}`);
      else if (!old[p] || old[p].hash !== files[p].hash) { const v = prints.get(key); if (v && v.hash === files[p].hash) store.set(`sync/base/${key}`, structuredClone(v.value)); else store.del(`sync/base/${key}`); }
    }
    store.set(STATE, { etag, files, at: clock() });
    return env.flush();
  });

  // Runs one sync at a time; asked again meanwhile, it runs once more. Never throws: see status().
  function sync() {
    if (!signedIn()) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      tell({ saving: true });
      try {
        do {
          again = false;
          let done = false;
          for (let i = 0; i < ROUNDS && !done; i++) done = await round();
        } while (again);
        trouble = null;
      } catch (e) {
        if (!(e instanceof Offline) && !(e instanceof HttpError)) console.error(e);
        trouble = e instanceof Offline || e instanceof HttpError ? e.message : 'Something went wrong while saving to your account.';
      } finally { running = null; }
      tell({ saving: false });
    })();
    return running;
  }

  function status() {
    if (!base) return { available: false };
    const t = tokens() || {};
    const s = store.get(STATE);
    const now = s ? filesHere() : {};
    return {
      available: true, signedIn: signedIn(), expired: Boolean(t.sub && !t.refresh), name: t.name || null, service: new URL(base).host, page: `${base}/account`,
      savedAt: s ? s.at : null, trouble: signedIn() ? trouble : null, saving: Boolean(running),
      saved: Boolean(s && JSON.stringify(justSorted(now)) === JSON.stringify(justSorted(s.files))),
    };
  }

  // ---------- online ----------

  async function site() {
    const r = await call((await addresses()).publish);
    if (!r.ok) throw await failed(r, 'Asking about your address');
    return r.json();
  }
  // The author's numbers for one novel and one week or month: { since, file }, or { none: true } when this service doesn't count.
  async function numbers(slug, period) {
    const s = await site();
    const here = (s.novels || []).find((n) => n.folder === slug);
    if (!here || !here.analytics) return { none: true };
    const url = new URL(here.analytics.url, base);
    if (url.origin !== new URL(base).origin) return { none: true };
    return HostAdmin.readNumbers(await call(HostAdmin.ask(url.href, period)), here.analytics.since);
  }
  async function nameFree(name) {
    const r = await call(`${(await addresses()).publish}/name/${encodeURIComponent(name)}`);
    if (!r.ok) throw await failed(r, 'Checking that name');
    return r.json();
  }
  async function takeName(name) {
    const r = await call(`${(await addresses()).publish}/name`, { method: 'PUT', json: { name } });
    if (!r.ok) throw await failed(r, 'Choosing that name');
    return r.json();
  }

  // Everything readers should get, now and on each planned day, sealed here and sent at once.
  async function goLive(now = clock()) {
    const at = await addresses();
    for (let i = 0; i < 4; i++) {
      const s = await site();
      if (s.stopped) throw new HttpError(451, `Your address was stopped by the people who run ${new URL(base).host}: ${s.stopped}`);
      if (!s.address) throw new HttpError(409, 'Choose your address first.');
      const made = await exclusive(async () => { const r = await Releases.prepare(env, { address: s.address, now }); await env.flush(); return r; });
      if (!made.ok) return { ok: false, problems: made.problems, reports: made.reports };
      const bytes = new Map();
      const lists = made.versions.map(({ files }) => Object.fromEntries([...files].map(([p, b]) => { const hash = hashOf(b); bytes.set(hash, b); return [p, { hash, size: b.length }]; })));
      const versions = made.versions.map(({ from }, i) => (i ? { from, ...difference(lists[i - 1], lists[i]) } : { files: lists[0] }));
      const etag = (s.site && s.site.etag) || '"empty"';
      let r = null;
      for (let n = 0; n < 3; n++) {
        r = await call(`${at.publish}/site`, { method: 'PUT', headers: { 'If-Match': etag }, json: { spec: '1.0', kind: 'site', versions } });
        if (r.status !== 409) break;
        await send(at.publish, (await r.json()).missing || [], (hash) => bytes.get(hash));
      }
      if (r.status === 412) continue; // published from another device a moment ago: look again
      if (!r.ok) throw await failed(r, 'Publishing');
      await exclusive(async () => { Releases.remember(env, made, now); await env.flush(); });
      sync();
      return { ok: true, address: s.address, problems: made.problems, reports: made.reports, planned: made.versions.slice(1).map((v) => v.from), notPlanned: made.notPlanned, held: made.held, novels: made.novels };
    }
    throw new HttpError(412, 'Your novels are being published from another device right now. Try again in a minute.');
  }
  async function takeDown() {
    const r = await call(`${(await addresses()).publish}/site`, { method: 'DELETE' });
    if (!r.ok) throw await failed(r, 'Taking it down');
    await exclusive(async () => { Releases.forget(env); await env.flush(); });
  }

  return { status, signedIn, signInAddress, finishSignIn, signOut, sync, site, numbers, nameFree, takeName, goLive, takeDown, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
}

module.exports = { createAccount, hashOf, SCOPES, DESK };
