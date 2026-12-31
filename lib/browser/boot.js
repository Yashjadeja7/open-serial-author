'use strict';
// Starts the web version. The app's engine (engine.js, loaded just before this) runs right here in the
// page, and your work is kept in this browser's database. app.js sends every request to
// window.osaLocal.request() instead of to a server. Nothing leaves the browser until the author signs in:
// then window.osaLocal.account keeps the desk in their account too (lib/browser/account.js).
/* global OSA */
window.OSA_WEB = true;
window.osaReady = (async () => {
  const unavailable = 'This browser can’t keep your work (private windows often can’t). Try a normal window, or a different browser.';
  if (!('indexedDB' in window) || !window.crypto || !crypto.subtle) throw new Error(unavailable);
  const { handle, typeOf } = OSA.require('lib/api.js');
  const { createEnv } = OSA.require('lib/browser/env.js');
  const { createAccount } = OSA.require('lib/browser/account.js');
  const { CLIENT_FILE } = OSA.require('lib/sign-in.js');
  // This copy's settings (config.json, made by the build; whoever hosts it may edit it).
  const config = await fetch('config.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  let env;
  try {
    env = await createEnv({ examplesUrl: config.version ? `examples.json?v=${encodeURIComponent(config.version)}` : 'examples.json', readerAppUrl: config.readerAppUrl, clubsUrl: config.clubsUrl, bridgeUrl: config.bridgeUrl });
  } catch (e) { console.error(e); throw new Error(unavailable); }

  // One request at a time, also between tabs, and always on top of what the others saved: two saves never
  // interleave, and no tab works on an old copy.
  let queue = Promise.resolve();
  const alone = (fn) => (navigator.locks ? navigator.locks.request('writing-desk', fn) : fn());
  const oneAtATime = (fn) => { const go = () => alone(async () => { await env.catchUp(); return fn(); }); const run = queue.then(go, go).finally(() => env.store.rest()); queue = run.catch(() => {}); return run; };
  env.run = oneAtATime;

  // Signing in works only where this copy says it lives (openserial-client.json), because the account
  // service sends people back only there. Elsewhere (a test address, say) the desk works without it.
  const here = new URL('.', location.href.split(/[?#]/)[0]).href;
  let accountUrl = config.accountUrl || null;
  if (accountUrl) {
    const who = await fetch(CLIENT_FILE, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (who && !(who.return_to || []).includes(here)) accountUrl = null;
  }
  const account = createAccount({ env, exclusive: oneAtATime, accountUrl, appUrl: here });

  // Every change goes to the account a few seconds after it's saved here, and at once when the page is
  // left. Changes from other devices arrive when the desk opens or comes back into view.
  let soon = null;
  const syncSoon = (ms = 4000) => { clearTimeout(soon); soon = setTimeout(() => account.sync(), ms); };
  const matters = (keys) => keys.some((k) => !/^(secret|sync|seal|export|export-private)(\/|$)/.test(k));
  env.onSaved = (keys) => { if (account.signedIn() && matters(keys)) syncSoon(); };
  document.addEventListener('visibilitychange', () => { if (account.signedIn()) syncSoon(0); });
  window.addEventListener('online', () => { if (account.signedIn()) syncSoon(0); });

  // Back from the sign-in page? Finish it, and take the one-time code out of the address bar.
  let arrival = null;
  if (/[?&](code|error)=/.test(location.search) && /[?&]state=/.test(location.search)) {
    const search = location.search;
    arrival = await account.finishSignIn(search).catch((e) => ({ back: '#/', signedIn: account.signedIn(), message: e.message }));
    history.replaceState(null, '', here + (arrival.back || '#/'));
  }
  if (account.signedIn()) {
    // The first time on a device, wait for the desk to arrive. Later on, open at once and look meanwhile.
    if (arrival && arrival.signedIn) await account.sync(); else syncSoon(0);
  }

  window.osaLocal = {
    account,
    arrival,
    onOtherTab: (fn) => { env.onOtherTab = fn; },
    // Browsers may clear a site's storage when a device runs low. Asking first makes that much less likely.
    keepSafe: () => (navigator.storage && navigator.storage.persist ? navigator.storage.persist().catch(() => false) : Promise.resolve(false)),
    request: (method, url, body) => oneAtATime(async () => {
      const parts = decodeURIComponent(url.replace(/^api\//, '').split('?')[0]).split('/').filter(Boolean);
      if (parts[0] === 'export.zip' || parts[0] === 'private.zip') {
        const zip = await (parts[0] === 'private.zip' ? env.privateZip() : env.exportZip());
        return zip ? { status: 200, file: { bytes: zip, type: 'application/zip' } } : { status: 404, json: { error: 'Publish first: there are no files yet.' } };
      }
      try {
        const r = await handle(env, { method, parts, body: !body ? null : body.bytes ? body : JSON.parse(JSON.stringify(body)) });
        // Words that are still waiting for room (env.flush) don't keep the author from looking at anything.
        if (method === 'GET') await env.flush().catch(() => {}); else await env.flush();
        return r;
      } catch (e) {
        await env.flush().catch(() => {});
        if (!e.status) console.error(e);
        return { status: e.status || 500, json: { error: e.status ? e.message : `Something went wrong: ${e.message}` } };
      }
    }),
    // A preview of a published novel's web page, with its pictures included, opened from memory.
    preview: (folder) => oneAtATime(async () => {
      const files = await env.exportFiles();
      const page = files && files.get(folder + 'index.html');
      if (!page) return null;
      const html = Buffer.from(page).toString('utf8').replace(/(src|href)="([^":#?]+)"/g, (m, attr, p) => {
        const bytes = /\.(svg|png|jpe?g|webp|gif)$/i.test(p) && files.get(folder + p);
        if (bytes) return `${attr}="data:${typeOf(p).split(';')[0]};base64,${Buffer.from(bytes).toString('base64')}"`;
        return attr === 'href' && files.has(folder + p) ? '' : m; // the novel's other pages can't be opened from memory
      });
      return URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    }),
  };
})();
