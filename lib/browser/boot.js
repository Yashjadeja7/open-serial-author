'use strict';
// Starts the web version. The app's engine (engine.js, loaded just before this) runs right here in the
// page, and your work is kept in this browser's database. app.js sends every request to
// window.osaLocal.request() instead of to a server; nothing leaves the browser.
/* global OSA */
window.OSA_WEB = true;
window.osaReady = (async () => {
  const unavailable = 'This browser can’t keep your work (private windows often can’t). Try a normal window, or a different browser.';
  if (!('indexedDB' in window) || !window.crypto || !crypto.subtle) throw new Error(unavailable);
  const { handle, typeOf } = OSA.require('lib/api.js');
  const { createEnv } = OSA.require('lib/browser/env.js');
  // This copy's settings (config.json, made by the build; whoever hosts it may edit it).
  const config = await fetch('config.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  let env;
  try {
    env = await createEnv({ examplesUrl: config.version ? `examples.json?v=${encodeURIComponent(config.version)}` : 'examples.json', readerAppUrl: config.readerAppUrl, clubsUrl: config.clubsUrl });
  } catch (e) { console.error(e); throw new Error(unavailable); }

  // One request at a time, so two saves never interleave.
  let queue = Promise.resolve();
  const oneAtATime = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

  window.osaLocal = {
    request: (method, url, body) => oneAtATime(async () => {
      const parts = decodeURIComponent(url.replace(/^api\//, '').split('?')[0]).split('/').filter(Boolean);
      if (parts[0] === 'export.zip' || parts[0] === 'private.zip') {
        const zip = parts[0] === 'private.zip' ? env.privateZip() : env.exportZip();
        return zip ? { status: 200, file: { bytes: zip, type: 'application/zip' } } : { status: 404, json: { error: 'Publish first: there are no files yet.' } };
      }
      try {
        const r = await handle(env, { method, parts, body: body ? JSON.parse(JSON.stringify(body)) : null });
        await env.flush();
        return r;
      } catch (e) {
        await env.flush().catch(() => {});
        if (!e.status) console.error(e);
        return { status: e.status || 500, json: { error: e.status ? e.message : `Something went wrong: ${e.message}` } };
      }
    }),
    // A preview of a published novel's web page, with its pictures included, opened from memory.
    preview(folder) {
      const page = env.exportFile(folder + 'index.html');
      if (!page) return null;
      const html = Buffer.from(page).toString('utf8').replace(/(src|href)="([^":#?]+)"/g, (m, attr, p) => {
        const bytes = /\.(svg|png|jpe?g|webp|gif)$/i.test(p) && env.exportFile(folder + p);
        return bytes ? `${attr}="data:${typeOf(p).split(';')[0]};base64,${Buffer.from(bytes).toString('base64')}"` : m;
      });
      return URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    },
  };
})();
