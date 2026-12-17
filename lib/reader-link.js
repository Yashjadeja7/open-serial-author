'use strict';
// The connection to a Serial Reader app: a link that opens a live novel there, and "Preview in Serial
// Reader", which hands the reader app a novel's download copy (its permanent-copy bundle, the same ZIP
// publishing makes) straight from this browser window, so nothing has to be uploaded first.
// Shared by the page (window.ReaderLink), the local server and the web version. No requires.
//
// The preview, step by step (the reader app implements the other side):
//   1. the writing desk opens   <reader app>#/preview   in a new window
//   2. the reader app sends     { type: 'open-serial/preview-ready', version: 1 }
//   3. the desk answers, once   { type: 'open-serial/preview-bundle', version: 1, name: '<slug>.zip', bytes: ArrayBuffer }
//   4. the reader app sends     { type: 'open-serial/preview-opened', version: 1 }
//                            or { type: 'open-serial/preview-failed', version: 1, reason }
// Only messages from that window and from the reader app's own origin count. No "ready" in 20 s: give up.
// Once the copy is sent, the reader app may ask its reader something first (a site it doesn't know yet,
// or a copy without a seal), so the desk then waits up to 3 minutes, and if it hears nothing, says the
// copy was sent rather than calling it a failure.

const DEFAULT_READER_APP_URL = 'https://yashjadeja7.github.io/open-serial-reader/';
const VERSION = 1;
const TIMEOUT_MS = 20000;
const SENT_TIMEOUT_MS = 180000;
const TYPES = {
  ready: 'open-serial/preview-ready',
  bundle: 'open-serial/preview-bundle',
  opened: 'open-serial/preview-opened',
  failed: 'open-serial/preview-failed',
};

// The reader app's address, always ending in "/". Only https (or http on this computer, for testing);
// anything else falls back to the default, so a typo can't send a novel somewhere unexpected.
function readerAppUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    const local = u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (u.protocol !== 'https:' && !local) return DEFAULT_READER_APP_URL;
    u.hash = '';
    u.search = '';
    if (!u.pathname.endsWith('/')) u.pathname += '/';
    return u.href;
  } catch {
    return DEFAULT_READER_APP_URL;
  }
}
const previewUrl = (app) => `${readerAppUrl(app)}#/preview`;
const openUrl = (app, link) => `${readerAppUrl(app)}#/open?link=${encodeURIComponent(link)}`;
const originOf = (app) => new URL(readerAppUrl(app)).origin;

// The novel file's address, if readers could really open it: https and not a pretend ".example" address.
function liveNovelLink(address) {
  try {
    const u = new URL('novel.json', address);
    if (u.protocol !== 'https:' || /(^|\.)(example|localhost|test|invalid)$/i.test(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

const isMessage = (data, type) => Boolean(data) && typeof data === 'object' && data.type === type && data.version === VERSION;

function bundleMessage(name, bytes) {
  if (!/^[A-Za-z0-9._-]{1,100}\.zip$/.test(String(name))) throw new Error(`Bad bundle name: ${name}`);
  if (!(bytes instanceof ArrayBuffer)) throw new Error('The bundle must be an ArrayBuffer');
  return { type: TYPES.bundle, version: VERSION, name, bytes };
}

// What a message from the reader app means: null (not an answer), { ok: true } or { ok: false, reason }.
function readReply(data) {
  if (isMessage(data, TYPES.opened)) return { ok: true };
  if (isMessage(data, TYPES.failed)) {
    const reason = typeof data.reason === 'string' && data.reason.trim() ? data.reason.trim().slice(0, 300) : 'it didn’t say why';
    return { ok: false, reason };
  }
  return null;
}

// The whole exchange. The browser's parts are passed in, so it can be tested without a browser:
//   open(url) -> the new window, or null if it was blocked (call this straight from a click)
//   listen(fn) -> stop()             fn gets each "message" event
//   later(fn, ms) -> cancel()
//   bundle() -> Promise<{ name, bytes: ArrayBuffer }>   started at once, sent when the reader is ready
//   done({ ok, message, sent }) is called exactly once, with words to show the author.
function previewInReader({ app, open, listen, later, bundle, done, timeoutMs = TIMEOUT_MS, sentTimeoutMs = SENT_TIMEOUT_MS }) {
  const origin = originOf(app);
  let finished = false;
  let stop = () => {};
  let cancel = () => {};
  let sent = false;
  const finish = (ok, message) => {
    if (finished) return;
    finished = true;
    stop();
    cancel();
    done({ ok, message, sent });
  };
  const popup = open(previewUrl(app));
  if (!popup) return finish(false, 'Your browser blocked the new window. Allow pop-ups for this page, then try again.');
  const made = Promise.resolve().then(bundle);
  made.catch((err) => {
    try { popup.close(); } catch {}
    finish(false, `The preview couldn’t be made: ${err && err.message ? err.message : err}`);
  });
  let asked = false;
  stop = listen((event) => {
    if (finished || event.source !== popup || event.origin !== origin) return;
    if (isMessage(event.data, TYPES.ready)) {
      if (asked) return; // answer once, even if the reader app asks again
      asked = true;
      cancel(); // it answered; making the copy can take a moment, and failing to make it ends things anyway
      made.then(({ name, bytes }) => {
        if (finished) return;
        try { popup.postMessage(bundleMessage(name, bytes), origin, [bytes]); } catch (err) { return finish(false, `The preview couldn’t be sent: ${err && err.message ? err.message : err}`); }
        sent = true;
        cancel(); // the reader app has it now, and may be asking its reader something: wait longer
        cancel = later(() => finish(true, 'Sent to Serial Reader. Check its window to finish opening the preview.'), sentTimeoutMs);
      }, () => {});
      return;
    }
    const reply = readReply(event.data);
    if (reply) finish(reply.ok, reply.ok ? 'Your preview is open in Serial Reader. Nothing was uploaded.' : `Serial Reader couldn’t open the preview: ${reply.reason}`);
  });
  cancel = later(() => finish(false, `Serial Reader didn’t answer within ${Math.round(timeoutMs / 1000)} seconds. Check that its window opened, then try again.`), timeoutMs);
}

module.exports = { DEFAULT_READER_APP_URL, VERSION, TIMEOUT_MS, SENT_TIMEOUT_MS, TYPES, readerAppUrl, previewUrl, openUrl, originOf, liveNovelLink, isMessage, bundleMessage, readReply, previewInReader };
