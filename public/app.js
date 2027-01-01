'use strict';
// The Open Serial author app (browser side). Plain JavaScript, no framework.
// Everything is built with h() and fill(). The only innerHTML is the chapter preview, which comes from
// the reference renderer (it escapes every character of the author's text).
// Every change saves itself a moment after you stop typing, so there is no Save button to forget.
const md = window.SerialMarkdown;
const Money = window.Money;
const Offers = window.Offers;
const $app = document.getElementById('app');

// ---------- small helpers ----------

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

// Replace an element's contents, skipping empty pieces (the DOM would print "null").
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

// Every request goes to the local server, or, in the web version, to the engine running in this page.
// Saves carry what this page last knew (`base`), so a change made in another tab or on another device
// since then is kept instead of being overwritten (lib/api.js puts the two together).
const known = new Map();
const isNovel = (url) => /^api\/novels\/[^/]+$/.test(url);
const isText = (url) => /^api\/novels\/[^/]+\/texts\/[^/]+$/.test(url);
async function api(method, url, body) {
  const whole = isNovel(url) && (method === 'GET' || (method === 'PUT' && body.novel && body.entries)); // clubs.js saves only one part
  if (method === 'PUT' && (whole || isText(url)) && known.has(url)) body = { ...body, base: known.get(url) };
  const data = await request(method, url, body);
  if (whole) { const { base, ...mine } = method === 'GET' ? data.project : body; known.set(url, structuredClone(mine)); }
  if (isText(url) && (method === 'GET' || method === 'PUT')) known.set(url, method === 'GET' ? data.text : body.text);
  return data;
}
async function request(method, url, body) {
  if (window.osaLocal) {
    const r = await window.osaLocal.request(method, url, body);
    if (r.status >= 400) throw new Error((r.json && r.json.error) || `Something went wrong (${r.status})`);
    return r.json;
  }
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status})`);
  return data;
}

// Pictures: a normal address on the local version; in the web version they come from this browser's storage.
const blobUrls = new Map();
function setSrc(img, url) {
  if (!window.osaLocal) { img.src = url; return img; }
  if (!blobUrls.has(url)) {
    blobUrls.set(url, window.osaLocal.request('GET', url).then((r) => (r.file ? URL.createObjectURL(new Blob([r.file.bytes], { type: r.file.type })) : '')));
  }
  blobUrls.get(url).then((u) => { if (u) img.src = u; });
  return img;
}
const picture = (url, attrs) => setSrc(h('img', attrs), url);
function forgetPictures() { for (const p of blobUrls.values()) p.then((u) => u && URL.revokeObjectURL(u)); blobUrls.clear(); }

let toastTimer;
// action: { label, run } for one button in it, such as Undo.
// action: { label, run } or { label, go: '#/a-page' }. One that leads to a page is gone once you're there.
function hideToast(now) {
  const t = document.getElementById('toast');
  clearTimeout(toastTimer);
  t.classList.remove('show', 'has-action');
  toastGoes = null;
  toastTimer = setTimeout(() => fill(t), now ? 0 : 300); // faded out: nothing left to land on with the Tab key
}
let toastGoes = null;
function toast(msg, action) {
  const t = document.getElementById('toast');
  const run = action && (action.run || (() => { location.hash = action.go; }));
  fill(t, h('span', {}, msg), action ? h('button', { type: 'button', onclick: () => { hideToast(); Promise.resolve(run()).catch(fail); } }, action.label) : null);
  toastGoes = (action && action.go) || null;
  t.classList.add('show');
  t.classList.toggle('has-action', Boolean(action));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hideToast(), action ? 10000 : Math.max(3500, msg.length * 60));
}
const fail = (e) => { console.error(e); toast(e.message || String(e)); };

// Listeners that belong to one page (keyboard shortcuts and the like), removed when the page changes.
let pageListeners = [];
function onPage(target, type, fn, opts) {
  target.addEventListener(type, fn, opts);
  pageListeners.push(() => target.removeEventListener(type, fn, opts));
}

// A dialog over the page: the browser's own <dialog>, so Esc closes it and focus stays inside.
// actions: buttons for the bottom row. Returns the dialog; it removes itself when closed.
let dialogCount = 0;
function modal(title, body, actions = [], opts = {}) {
  const id = `dlg${++dialogCount}`;
  const dlg = h('dialog', { class: `modal ${opts.wide ? 'wide' : ''}`, 'aria-labelledby': id },
    h('div', { class: 'modal-head' }, h('h2', { id }, title), h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => dlg.close() }, icon('x'))),
    h('div', { class: 'modal-body', tabindex: '-1', autofocus: true }, body),
    actions.length ? h('div', { class: 'modal-foot' }, actions) : null);
  dlg.addEventListener('close', () => { dlg.remove(); if (opts.onclose) opts.onclose(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // a click outside it
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

// ---------- autosave ----------
// Each page sets `saver`. Any change calls markDirty(); a second later the page saves itself.
let saver = null;
let dirty = false;
let changeCount = 0;
let saveTimer = null;
// The status reads "All changes saved ✓"; narrow bars show a short version ("Saved ✓").
const savedText = (t, short = t) => [h('span', { class: 'long' }, t), h('span', { class: 'short', 'aria-hidden': 'true' }, short)];
const setStatus = (t, cls = '', short) => document.querySelectorAll('.save-status').forEach((s) => { fill(s, savedText(t, short)); s.className = `save-status hint ${cls}`; });
function markDirty() {
  dirty = true;
  changeCount++;
  setStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 900);
}
async function flush() {
  clearTimeout(saveTimer);
  if (!dirty || !saver) return true;
  const at = changeCount;
  try {
    await saver();
    if (changeCount === at) { dirty = false; const [long, short, cls] = savedWords(); setStatus(long, cls, short); }
    return true;
  } catch (e) {
    setStatus(`Not saved: ${e.message}`, 'bad', 'Not saved');
    return false;
  }
}
const saveStatus = () => { const [long, short, cls] = savedWords(); return h('span', { class: `save-status hint ${cls}`, role: 'status' }, savedText(long, short)); };
window.addEventListener('beforeunload', (e) => { if (dirty) { flush(); e.preventDefault(); } });
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); flush(); } });

// Times: the format needs a time zone; browsers' date pickers have none, so use this computer's.
const pad = (n) => String(n).padStart(2, '0');
function offsetText(d = new Date()) {
  const m = -d.getTimezoneOffset();
  return `${m >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`;
}
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v) {
  if (!v) return null;
  const d = new Date(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${offsetText(d)}`;
}
const nowLocal = () => fromLocalInput(toLocalInput(new Date().toISOString()));
// Today on this device's calendar, as YYYY-MM-DD (the writing journal counts the author's own days).
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }); // made once: a list of chapters needs it thousands of times
const dayOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const fmtDate = (iso) => (iso ? dayAndTime.format(new Date(iso)) : '');
const isFuture = (iso) => iso && Date.parse(iso) > Date.now();
const fileToBase64 = (file) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = bad; r.readAsDataURL(file); });
const kb = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
const isPretend = (url) => /\.example(\/|$)/.test(url || '');

// ---------- known values (core §6, §9; monetization §2) ----------

const RATINGS = [['', 'Choose…'], ['all', 'Everyone'], ['teen', 'Teens and up (13+)'], ['mature', 'Older teens and adults (16+)'], ['adult', 'Adults only (18+, explicit)']];
const STATUSES = [['ongoing', 'Still being written'], ['completed', 'Finished'], ['hiatus', 'On a break']];
const KINDS = [['novel', 'A novel, released chapter by chapter'], ['book', 'A finished book, released all at once'], ['articles', 'Articles'], ['documents', 'Documents or records']];
const WARNINGS = ['violence', 'gore', 'death', 'peril', 'abuse', 'self-harm', 'suicide', 'sexual-content', 'drugs', 'language', 'discrimination'];
const LINK_TYPES = [['website', 'Website'], ['newsletter', 'Newsletter'], ['community', 'Reader community'], ['support', 'Support me'], ['shop', 'Shop'], ['social', 'Social media'], ['wiki', 'Wiki'], ['other', 'Other']];
const RELATIONS = [['sequel', 'Its sequel (comes after this one)'], ['prequel', 'Its prequel (comes before)'], ['new-edition', 'A newer edition of this story'], ['previous-edition', 'An older edition'], ['spin-off', 'A side series'], ['same-world', 'Another story in the same world'], ['based-on', 'The original this fan work is based on']];
const ROLES = [['translator', 'Translator'], ['editor', 'Editor'], ['illustrator', 'Illustrator'], ['narrator', 'Narrator'], ['author', 'Co-author']];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'BRL', 'IDR', 'PHP', 'coins'];
// The currency where this device is, for the first price; the author can pick another.
function homeCurrency() {
  let place = '';
  try { place = /Kolkata|Calcutta/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? 'IN' : new Intl.Locale(navigator.language).maximize().region; } catch { /* older browsers */ }
  return { IN: 'INR', GB: 'GBP', JP: 'JPY', BR: 'BRL', ID: 'IDR', PH: 'PHP' }[place] || (/^(AT|BE|CY|DE|EE|ES|FI|FR|GR|HR|IE|IT|LT|LU|LV|MT|NL|PT|SI|SK)$/.test(place) ? 'EUR' : 'USD');
}
const OFFER_TYPES = {
  subscription: ['Membership', 'Readers pay every month (or week, or year) to read ahead'],
  pass: ['Pass', 'Read everything ahead for a short time, like a day'],
  wait: ['Wait for free', 'Readers who wait get one locked chapter free now and then'],
  bundle: ['Bundle', 'A volume or a set of chapters for one price'],
  book: ['The whole story', 'Everything, including chapters you haven’t written yet'],
  tip: ['Tip jar', 'A thank-you. It doesn’t unlock anything'],
};
const DURATIONS = [['PT23H', '23 hours'], ['P1D', '1 day'], ['P3D', '3 days'], ['P7D', '7 days'], ['P30D', '30 days']];

// ---------- form pieces ----------

let fieldCount = 0;
function field(label, input, hint) {
  // Tie the label to its box, so screen readers say what each box is for.
  let id = null;
  if (input instanceof HTMLElement) {
    const target = /^(INPUT|SELECT|TEXTAREA)$/.test(input.tagName) ? input : input.querySelector('input:not([type=checkbox]):not([type=radio]), select, textarea');
    if (target) { id = target.id || `f${++fieldCount}`; target.id = id; }
  }
  return h('div', {}, h('label', { for: id }, label), hint ? h('div', { class: 'hint' }, hint) : null, input);
}
function text(obj, key, opts = {}) {
  const tag = opts.multiline ? 'textarea' : 'input';
  return h(tag, {
    type: opts.multiline ? undefined : opts.type || 'text', value: obj[key] ?? '', placeholder: opts.placeholder, maxlength: opts.max, rows: opts.rows, class: opts.class,
    oninput: (e) => { const v = e.target.value; if (v === '' && opts.dropEmpty !== false) delete obj[key]; else obj[key] = opts.number ? Number(v) : v; markDirty(); opts.onchange && opts.onchange(); },
  });
}
function select(obj, key, options, opts = {}) {
  return h('select', { onchange: (e) => { if (e.target.value === '') delete obj[key]; else obj[key] = e.target.value; markDirty(); opts.onchange && opts.onchange(); } },
    options.map(([v, l]) => h('option', { value: v, selected: (obj[key] ?? '') === v ? 'selected' : null }, l)));
}
function checkbox(obj, key, label, opts = {}) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: obj[key], onchange: (e) => { if (e.target.checked) obj[key] = true; else if (opts.keepFalse) obj[key] = false; else delete obj[key]; markDirty(); opts.onchange && opts.onchange(); } }), label);
}
function radio(name, checked, label, onchange, hint) {
  return h('label', { class: 'choice' }, h('input', { type: 'radio', name, checked, onchange }), h('span', {}, h('strong', {}, label), hint ? h('span', { class: 'hint' }, hint) : null));
}
function commaList(obj, key, placeholder) {
  return h('input', { type: 'text', value: (obj[key] || []).join(', '), placeholder, oninput: (e) => { obj[key] = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); markDirty(); } });
}
function lineList(obj, key, placeholder) {
  return h('textarea', { rows: 3, placeholder, oninput: (e) => { obj[key] = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean); markDirty(); } }, (obj[key] || []).join('\n'));
}
function warningsPicker(obj, key) {
  obj[key] = obj[key] || [];
  const others = obj[key].filter((w) => !WARNINGS.includes(w));
  const box = h('div', {});
  for (const w of WARNINGS) {
    box.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: obj[key].includes(w), onchange: (e) => { obj[key] = e.target.checked ? [...obj[key], w] : obj[key].filter((x) => x !== w); markDirty(); } }), w.replace('-', ' ')));
  }
  box.append(h('input', { type: 'text', 'aria-label': 'Other warnings', placeholder: 'Anything else? Separate with commas', value: others.join(', '), oninput: (e) => { obj[key] = [...obj[key].filter((w) => WARNINGS.includes(w)), ...e.target.value.split(',').map((s) => s.trim()).filter(Boolean)]; markDirty(); } }));
  return box;
}

// A list of things with an "Add" button; renderItem(item, remove, redraw) returns the item's form.
function listEditor(arr, renderItem, makeNew, addLabel) {
  const box = h('div', { class: 'list-edit' });
  const draw = () => {
    fill(box,
      ...arr.map((item, i) => h('div', { class: 'item' }, renderItem(item, () => { arr.splice(i, 1); markDirty(); draw(); }, draw))),
      h('button', { class: 'plain', type: 'button', onclick: () => { arr.push(makeNew()); markDirty(); draw(); } }, addLabel));
  };
  draw();
  return box;
}
const removeBtn = (remove, label = 'Remove') => h('button', { type: 'button', class: 'danger shrink', onclick: remove }, label);

function linksEditor(arr) {
  return listEditor(arr, (l, remove) => h('div', { class: 'row' },
    field('What is it?', select(l, 'type', LINK_TYPES)),
    field('Name', text(l, 'title', { max: 100, placeholder: 'My newsletter' })),
    field('Web address', text(l, 'url', { type: 'url', placeholder: 'https://…' })),
    removeBtn(remove)), () => ({ type: 'website', title: '', url: '' }), '+ Add a link');
}

// Small prices: what card fees leave of them (lib/fees.js, monetization 4.7). The fees are the author's
// own host's when it can be asked, else typical ones, labelled so. Asked once per page; a warning
// never stops the author saving a price.
let feeCache = null;
function feeInfo(slug) {
  if (!feeCache || feeCache.slug !== slug) feeCache = { slug, info: api('GET', `api/novels/${slug}/host/fees`).catch(() => ({ source: 'typical', why: 'unreachable' })) };
  return feeCache.info;
}
function feeNote(p, info, guard) {
  if (!p.amount || p.currency === 'coins') return null;
  const c = Fees.check(p.amount, p.currency, info.source === 'host' ? info.fees : null);
  if (!c) return null;
  const m = (n) => Money.label({ currency: p.currency, amount: n });
  const rate = `${c.fixed ? `${m(c.fixed)} + ` : ''}${c.percent}%`;
  const lead = c.typical ? `Card fees typically take about ${rate} per payment` : `Your host and its payment service take about ${rate} per payment`;
  const said = c.belowMinimum ? `Your host doesn’t take payments under ${m(c.minimum)}, so readers can’t pay ${m(c.gross)} for ${guard.what} there.`
    : c.net <= 0 ? `${lead}, so you’d receive ${m(0)} for ${guard.what}.`
    : `${lead}, so you’d receive about ${m(c.net)} of ${m(c.gross)} for ${guard.what}.`;
  return h('div', { class: `fee-note ${c.level}` },
    h('p', {}, h('span', { class: 'fee-icon', 'aria-hidden': 'true' }, c.level === 'bad' ? '!' : 'i'), h('span', {}, said, ' ', guard.advice ? guard.advice() : '')),
    guard.action ? guard.action() : null,
    c.typical && info.source !== 'host' && info.why !== 'no-host' ? h('p', { class: 'small muted' }, info.why === 'no-key' ? 'These are typical card fees. Add your host’s admin key under Readers & money to see its own.' : 'These are typical card fees: your host didn’t say its own.') : null);
}
// One tap: sell the novel's early-access chapters together, for less than one by one.
function bundleButton(proj, slug, e, onDone) {
  const locked = proj.entries.filter((x) => x.type !== 'notice' && x.access === 'locked').sort((a, b) => a.number - b.number);
  if (locked.length < 2) return h('a', { class: 'button plain small', href: `#/novel/${slug}/money` }, 'Set up a bundle or membership');
  return h('button', { type: 'button', class: 'plain small', onclick: () => {
    const nv = proj.novel;
    nv.offers = nv.offers || [];
    let id = 'bundle';
    for (let i = 2; nv.offers.some((o) => o.id === id); i++) id = `bundle-${i}`;
    const price = (e.price || []).filter((p) => p.amount && p.currency !== 'coins').map((p) => {
      const sum = locked.reduce((n, x) => n + ((x.price || []).find((q) => q.currency === p.currency && q.amount) || p).amount, 0);
      const step = 10 ** Math.max(0, Money.decimals(p.currency) - 1);
      return { currency: p.currency, amount: Math.max(p.amount, Math.round((sum * 0.8) / step) * step) };
    });
    const title = `Early access: ${locked.length} chapters`;
    nv.offers.push({ id, type: 'bundle', title, entries: locked.map((x) => x.id), price });
    markDirty();
    onDone();
    toast(`Added “${title}” for ${price.map(Money.label).join(' or ')} (20% off one by one). Change it under Selling.`);
  } }, `Sell the ${locked.length} early-access chapters as a bundle`);
}

// Prices: stored in smallest units (monetization 4.1), typed and shown as normal money.
// guard (optional): { info: feeInfo(slug), what: 'this chapter', advice(), action() } for the small-price note.
function priceEditor(arr, onChange = () => {}, guard = null) {
  return listEditor(arr, (p, remove, redraw) => {
    const note = h('div', { class: 'fee-slot', 'aria-live': 'polite' });
    const drawNote = () => {
      if (!guard) return;
      const amount = p.amount;
      guard.info.then((info) => { if (p.amount === amount) fill(note, feeNote(p, info, guard)); });
    };
    const amountBox = h('input', { type: 'text', inputmode: 'decimal', value: p.amount ? Money.fromSmallest(p.currency, p.amount) : '', placeholder: '0.00' });
    const msg = h('div', { class: 'hint' }, p.amount ? Money.label(p) : '');
    amountBox.addEventListener('input', () => {
      const n = Money.toSmallest(p.currency, amountBox.value);
      if (n) { p.amount = n; msg.textContent = Money.label(p); } else { delete p.amount; msg.textContent = amountBox.value ? `That isn’t an amount in ${p.currency}` : ''; }
      markDirty(); onChange(); drawNote();
    });
    drawNote();
    const wasBox = h('input', { type: 'text', inputmode: 'decimal', value: p.was ? Money.fromSmallest(p.currency, p.was) : '', placeholder: 'usual price' });
    wasBox.addEventListener('input', () => { const n = Money.toSmallest(p.currency, wasBox.value); if (n) p.was = n; else delete p.was; markDirty(); });
    const untilBox = h('input', { type: 'datetime-local', value: toLocalInput(p.until) });
    untilBox.addEventListener('input', () => { if (untilBox.value) p.until = fromLocalInput(untilBox.value); else delete p.until; markDirty(); });
    const currency = h('select', { onchange: (e) => {
      const old = p.currency; p.currency = e.target.value;
      if (p.currency === 'coins') p.issuer = p.issuer || ''; else delete p.issuer;
      if (old !== p.currency) { delete p.amount; delete p.was; }
      markDirty(); redraw(); onChange();
    } }, [...new Set([...CURRENCIES, p.currency])].map((c) => h('option', { value: c, selected: c === p.currency ? 'selected' : null }, c === 'coins' ? 'Coins (from a wallet)' : c)));
    return h('div', {},
      h('div', { class: 'row' }, field('Currency', currency), field('Price', h('div', {}, amountBox, msg)), removeBtn(() => { remove(); onChange(); })),
      note,
      p.currency === 'coins' ? field('Which wallet’s coins?', text(p, 'issuer', { type: 'url', placeholder: 'https://wallet.example' })) : null,
      h('details', {}, h('summary', { class: 'small' }, 'More: sale price, price for one country'),
        h('div', { class: 'row' }, field('Usual price (if on sale)', wasBox), field('Sale ends', untilBox), field('Only in country', text(p, 'region', { placeholder: 'e.g. IN', max: 2 }), '2-letter code, optional'))));
  }, () => ({ currency: (arr[0] && arr[0].currency) || homeCurrency() }), arr.length ? '+ Add a price in another currency' : '+ Add a price');
}

// ---------- routing ----------

let ws = null; // workspace summary
let lastResult = null; // last check/publish result

async function loadWs() { ws = await api('GET', 'api/workspace'); return ws; }
const isWeb = () => ws && ws.mode === 'browser';

// ---------- Serial Reader (lib/reader-link.js) ----------
// Its address comes from config.json (web version) or READER_APP_URL (computer version).
const readerApp = () => (ws && ws.readerApp) || ReaderLink.DEFAULT_READER_APP_URL;
const base64Buffer = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };

// "Preview in Serial Reader": open the reader app in a new window and hand it this novel's download copy,
// built from what is saved now. Must be called straight from a click, or browsers block the window.
function previewInReader(slug) {
  let built = null;
  toast('Opening Serial Reader…');
  ReaderLink.previewInReader({
    app: readerApp(),
    open: (url) => window.open(url, '_blank'),
    listen: (fn) => { window.addEventListener('message', fn); return () => window.removeEventListener('message', fn); },
    later: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
    bundle: async () => {
      await flush();
      built = await api('POST', `api/novels/${slug}/preview-bundle`, {});
      return { name: built.name, bytes: base64Buffer(built.data) };
    },
    done: ({ ok, message, sent }) => {
      const later = built && built.problemCount ? ` Before you publish, fix ${built.problemCount === 1 ? 'one problem' : `${built.problemCount} problems`} (see Publish).` : '';
      const empty = built && !built.released ? ' No chapters are out yet, so it shows only the novel’s details.' : '';
      const part = built && built.left ? ` It shows only the newest ${plural(built.released, 'chapter')}: the whole comic is too big for a preview.` : '';
      toast(message + (ok || sent ? empty + part + later : ''));
    },
  });
}
const readerButton = (slug, label = 'Preview in Serial Reader') => h('button', { type: 'button', class: 'plain shrink', title: 'See it as readers will, in the Serial Reader app. Nothing is uploaded.', onclick: () => previewInReader(slug) }, label);
// For a novel at a real web address: open it in Serial Reader (works once its files are uploaded there).
function openInReader(address) {
  const link = ReaderLink.liveNovelLink(address);
  return link ? h('p', { class: 'small muted live-link' }, h('a', { href: ReaderLink.openUrl(readerApp(), link), target: '_blank', rel: 'noopener' }, 'Open in Serial Reader', icon('external')), ' — works once your files are uploaded to ', new URL(link).host, '.') : null;
}

// Links to the reading app follow its address (config.json or READER_APP_URL), wherever they are.
function drawChrome() {
  for (const a of document.querySelectorAll('[data-reader]')) a.href = readerApp();
  const waiting = Boolean(ws && ws.online && ws.online.changed);
  for (const a of document.querySelectorAll('[data-nav="publish"]')) { a.classList.toggle('dot', waiting); if (waiting) a.title = 'You have changes readers can’t see yet'; else a.removeAttribute('title'); }
  drawAccount();
}

// The front page (index.html, welcome.js) shows at the plain address for someone new, and at #/about.
function showWelcome() {
  const page = document.documentElement;
  const wanted = /^#\/about/.test(location.hash) || (location.hash.length < 2 && page.dataset.start === 'welcome');
  page.dataset.start = wanted ? 'welcome' : 'app';
  if (!wanted) try { localStorage.setItem('osa.visited', '1'); } catch { /* storage blocked */ }
  return wanted;
}

async function route() {
  if (dirty) await flush(); // leaving a page saves it first
  saver = null;
  dirty = false;
  for (const off of pageListeners) off();
  pageListeners = [];
  if (toastGoes && location.hash === toastGoes) hideToast(true);
  document.body.classList.remove('focus-mode', 'writing');
  forgetPictures();
  takeChanges = null;
  const welcome = showWelcome();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const section = ['novel', 'new', 'import'].includes(parts[0]) ? '' : parts[0] || '';
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === section;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  $app.classList.toggle('wide', parts[0] === 'novel' && parts[2] === 'entry');
  try {
    if (window.osaReady) await window.osaReady; // the web version's background script
    await loadWs();
    drawChrome();
    window.scrollTo(0, 0);
    if (welcome) { fill($app); return await drawWelcome(); }
    feeCache = null; // ask the host again on each page
    if (parts[0] === 'new') return await viewStart();
    if (parts[0] === 'profile') return viewProfile();
    if (parts[0] === 'publish') return viewPublish();
    if (parts[0] === 'help') return helpPage(parts[1]);
    if (parts[0] === 'novel' && parts[2] === 'entry') return await viewEntry(parts[1], parts[3]);
    if (parts[0] === 'novel' && parts[2] === 'find') return await viewFind(parts[1]);
    if (parts[0] === 'novel' && parts[2] === 'import') return await viewImport(parts[1]);
    if (parts[0] === 'import') return await viewImport(null);
    if (parts[0] === 'novel') return await viewNovel(parts[1], parts[2] || 'chapters');
    return await viewHome();
  } catch (e) {
    fill($app, h('div', { class: 'notice bad' }, e.message), h('p', {}, h('a', { href: '#/' }, 'Back to my novels')));
  }
}
window.addEventListener('hashchange', route);

// ---------- profile and seal ----------

function viewProfile() {
  const a = structuredClone(ws.author || { name: '', address: '', links: [], languages: [], otherNovels: [] });
  a.links = a.links || [];
  saver = async () => {
    const out = { ...a };
    if (out.address && !/\.json$/.test(out.address.trim())) out.address = out.address.trim().replace(/\/?$/, '/') + 'author.json';
    await api('PUT', 'api/author', out);
  };
  if (!a.address && a.name === '') a.address = '';
  const hosted = Boolean(ws.online.address && (a.address || '').startsWith(ws.online.address)); // it lives at the address in the account
  const nameBox = text(a, 'name', { max: 200, placeholder: 'Your name or pen name', onchange: () => {
    // Suggest a pretend address from the name, until the author has a real one.
    if (!a.addressTouched && (!a.address || isPretend(a.address))) { const s = (a.name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ''); a.address = s ? `https://${s}.example/author.json` : ''; addrBox.value = a.address; }
  } });
  const addrBox = text(a, 'address', { type: 'url', placeholder: 'https://your-name.example/author.json', onchange: () => { a.addressTouched = true; } });
  const avatarInput = h('input', { type: 'file', accept: 'image/*', onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { await flush(); await api('POST', 'api/author/avatar', await fitPicture(f, { max: 800 })); toast('Picture saved'); route(); } catch (err) { fail(err); }
  } });

  const face = a.avatar ? picture(`api/profile-files/${a.avatar}`, { class: 'avatar', alt: '' }) : h('span', { class: 'avatar', 'aria-hidden': 'true' }, icon('user'));
  avatarInput.id = 'avatar-file';
  avatarInput.className = 'sr-only';
  fill($app, h('div', { class: 'narrow you' },
    h('h1', {}, 'You'),
    accountPanel(),
    h('section', { class: 'panel' }, h('h2', {}, 'What readers see'),
      h('div', { class: 'who' }, h('label', { class: 'avatar-pick', for: 'avatar-file', title: 'Choose a picture' }, face, h('span', { class: 'sr-only' }, 'Choose a picture'), h('i', {}, icon('picture'))), avatarInput, field('Name', nameBox)),
      field('About you', text(a, 'bio', { multiline: true, max: 5000, placeholder: 'A few lines readers see on your page' })),
      a.avatar ? field('Describe your picture', text(a, 'avatar_alt', { placeholder: 'For readers who can’t see it' })) : null,
      h('h3', {}, 'Links'), linksEditor(a.links)),
    sealPanel(),
    deskCopyPanel(),
    h('section', { class: 'panel' }, h('h2', {}, 'Privacy'),
      checkbox(a, 'hideTimeZone', 'Hide my time zone'),
      h('p', { class: 'hint indent' }, 'Release times go out in world time, so they don’t hint at where you live. Hidden details in pictures, like where a photo was taken, are always removed.'),
      h('details', {}, h('summary', {}, 'Writing under a pen name? What could give you away'),
        h('ul', {},
          h('li', {}, h('strong', {}, 'Your website’s address. '), 'Who owns one is often public. Turn on your registrar’s privacy option, or use an address from your web host.'),
          h('li', {}, h('strong', {}, 'Your time zone. '), 'Times like “+05:30” hint at your country. Tick the box above.'),
          h('li', {}, h('strong', {}, 'Photos. '), 'This app cleans every picture it publishes. Pictures you post elsewhere may still say where they were taken.'),
          h('li', {}, h('strong', {}, 'Two pen names. '), 'The same seal, website, links or payment account connects them. Keep each pen name on its own desk.'),
          h('li', {}, h('strong', {}, 'Getting paid. '), 'Readers never see who receives the money, but the payment service must know, by law.'),
          h('li', {}, h('strong', {}, 'How you write '), 'can be recognised. Nothing can hide that.')))),
    h('section', { class: 'panel' }, h('details', {}, h('summary', {}, 'Languages, rights and web address'),
      hosted ? h('p', {}, 'Your profile lives at ', h('a', { href: ws.online.address, target: '_blank', rel: 'noopener' }, ws.online.address.replace(/^https?:\/\//, '')), '.') : field('Where your profile will live', addrBox, 'Only if you have your own website. An address ending in .example is pretend, for trying things out.'),
      field('Your web page', text(a, 'page', { type: 'url', placeholder: 'https://your-name.example/' })),
      h('div', { class: 'row' }, field('Where you live (optional)', text(a, 'location')), field('Languages you write in', commaList(a, 'languages', 'en, hi'))),
      field('Contact for rights questions (optional)', text(a, 'rights_contact', { placeholder: 'rights@your-name.example or https://…' }), 'Everyone can see this. Writing under a pen name? Use an address made for it.'),
      field('Novels you publish somewhere else', lineList(a, 'otherNovels', 'https://elsewhere.example/my-old-story/novel.json'), 'One web address per line. Novels on this desk are listed by themselves.'))),
    h('div', { class: 'sticky-actions' }, saveStatus())));
}

// ---------- novel ----------

async function viewNovel(slug, tab) {
  const data = await api('GET', `api/novels/${slug}`);
  const proj = data.project;
  const nv = proj.novel;
  saver = async () => {
    if (nv.address) nv.address = nv.address.trim().replace(/^(?!https?:\/\/)(?=\S)/i, 'https://').replace(/\/?$/, '/');
    await api('PUT', `api/novels/${slug}`, proj);
  };
  // A tab shows once there is something for it to do; until then it is one tap away under "More".
  const lots = proj.entries.filter((x) => x.type !== 'notice').length > 1 || proj.entries.some((x) => x.published);
  const sells = (nv.offers || []).length || proj.host || proj.entries.some((x) => x.access === 'locked');
  const glossary = (proj.glossary || []).length;
  const tabs = [['Chapters', ['chapters'], true], ['About the story', ['details', 'copies'], true], ['Schedule', ['plan'], lots], ['Numbers', ['numbers'], isOnline(slug) || proj.host], ['Glossary', ['glossary'], glossary], ['Earnings', ['money', 'readers'], sells]].filter(([, g, on]) => on || g.includes(tab));
  if (tab !== 'copies' && !(proj.copies || {}).allowed) tabs.find(([l]) => l === 'About the story')[1] = ['details']; // no download file without permission to copy
  const parts = { details: 'Details', copies: 'Download file', money: 'Selling', readers: 'Readers & money' };
  const [, group] = tabs.find(([, g]) => g.includes(tab)) || tabs[0];
  const body = tab === 'numbers' ? novelNumbers(proj, slug) : tab === 'plan' ? novelSchedule(proj, data, slug) : tab === 'glossary' ? novelGlossary(proj, data, slug) : tab === 'details' ? novelDetails(proj, slug) : tab === 'money' ? novelMoney(proj, slug) : tab === 'readers' ? novelReaders(proj, slug) : tab === 'copies' ? novelCopies(proj, slug) : novelChapters(proj, data, slug);
  const cover = coverOf({ slug, title: nv.title, cover: nv.cover });
  const n = ws.novels.find((x) => x.slug === slug);
  const size = lengthOf(data);
  const total = proj.entries.reduce((sum, e) => sum + size.of(e.id), 0);
  const head = h('header', { class: 'novel-head tone' },
    h('button', { type: 'button', class: 'cover-button', 'aria-label': 'Change the cover', title: 'Change the cover', onclick: () => openCover(proj, slug) }, cover, h('i', {}, icon('picture'))),
    h('div', {},
      h('h1', {}, nv.title),
      h('p', {}, [shelfLine(n), total ? size.say(total) : null].filter(Boolean).join(' · ')),
      h('div', { class: 'head-actions' },
        isOnline(slug) && !ws.online.changed ? h('button', { type: 'button', onclick: () => copyText(novelPageUrl(slug), 'Link copied. Send it to someone!') }, icon('link'), 'Copy the link') : h('a', { class: 'button', href: '#/publish' }, icon('upload'), isOnline(slug) ? 'Update' : 'Publish'),
        h('button', { type: 'button', class: 'plain', title: 'See it as readers will, in the Serial Reader app. Nothing is uploaded.', onclick: () => previewInReader(slug) }, icon('eye'), 'Preview'),
        h('button', { type: 'button', class: 'plain icon-only', 'aria-label': 'More', onclick: () => novelMore(proj, slug) }, icon('more')))));
  applyTone(head, cover, `${slug}/${nv.cover || nv.title}`);
  fill($app,
    head,
    h('nav', { class: 'tabs', 'aria-label': 'Parts of this novel' }, tabs.map(([label, g]) => h('a', { href: `#/novel/${slug}/${g[0]}`, class: g === group ? 'on' : '', 'aria-current': g === group ? 'page' : null }, h('span', {}, label)))),
    group.length > 1 ? h('nav', { class: 'segmented', 'aria-label': 'Which part' }, group.map((t) => h('a', { href: `#/novel/${slug}/${t}`, 'aria-current': t === tab ? 'page' : null }, parts[t]))) : null,
    h('div', { class: ['details', 'copies', 'money', 'readers'].includes(tab) ? 'form-width' : '' }, body),
    h('div', { class: 'sticky-actions' }, saveStatus()));
  // On a phone the tabs scroll sideways: keep the open one in view.
  const on = $app.querySelector('.tabs .on');
  if (on && on.offsetLeft + on.offsetWidth > on.parentElement.clientWidth) on.parentElement.scrollLeft = on.offsetLeft - 16;
}

// Everything else you can do with a novel, one tap away instead of on the page.
function novelMore(proj, slug) {
  const live = liveLink(slug, proj.novel.address);
  const close = (fn) => () => { dlg.close(); if (fn) fn(); };
  const dlg = modal(proj.novel.title, h('div', { class: 'menu' },
    h('a', { href: `#/novel/${slug}/plan`, onclick: close() }, icon('calendar'), h('span', {}, h('strong', {}, 'Schedule'), 'Plan the days your chapters come out')),
    h('a', { href: `#/novel/${slug}/glossary`, onclick: close() }, icon('list'), h('span', {}, h('strong', {}, 'Glossary'), 'Names and places readers can look up, without spoilers')),
    h('a', { href: `#/novel/${slug}/money`, onclick: close() }, icon('heart'), h('span', {}, h('strong', {}, 'Earnings'), 'Early chapters, memberships and tips')),
    h('a', { href: `#/novel/${slug}/find`, onclick: close() }, icon('search'), h('span', {}, h('strong', {}, 'Find and replace'), 'In every chapter at once')),
    h('a', { href: `#/novel/${slug}/import`, onclick: close() }, icon('upload'), h('span', {}, h('strong', {}, 'Import chapters'), 'From Word, an e-book or a text file')),
    h('button', { type: 'button', onclick: close(() => openEbook(proj, slug)) }, icon('ebook'), h('span', {}, h('strong', {}, 'Download as e-book'), 'What readers see, or everything for a beta reader')),
    h('button', { type: 'button', onclick: close(() => openCover(proj, slug)) }, icon('picture'), h('span', {}, h('strong', {}, 'Change the cover'), 'Your own picture, or one drawn from the title')),
    h('button', { type: 'button', onclick: close(() => saveProof(slug)) }, icon('download'), h('span', {}, h('strong', {}, 'Save proof that I wrote it'), 'Your drafts with their dates, in one file')),
    live ? h('a', { href: ReaderLink.openUrl(readerApp(), live), target: '_blank', rel: 'noopener', onclick: close() }, icon('external'), h('span', {}, h('strong', {}, 'Open in Serial Reader'), isOnline(slug) ? 'As readers see it now' : `Works once your files are at ${new URL(live).host}`)) : null,
    h('button', { type: 'button', class: 'danger-text', onclick: close(() => deleteNovel(proj, slug)) }, icon('trash'), h('span', {}, h('strong', {}, 'Delete this novel'), 'You can put it back for 30 days'))));
}

async function deleteNovel(proj, slug) {
  const online = isOnline(slug) ? ' Readers can still open it until you publish again.' : '';
  if (!confirm(`Delete “${proj.novel.title}”? You can put it back for 30 days.${online}`)) return;
  try {
    await flush();
    await api('DELETE', `api/novels/${slug}`);
    location.hash = '#/';
    toast(`Deleted “${proj.novel.title}”.`, { label: 'Undo', run: async () => { await api('POST', `api/novels/${slug}/restore`); location.hash = `#/novel/${slug}`; } });
  } catch (e) { fail(e); }
}

// Where a chapter stands: 'draft', 'planned' (its day is still to come), 'out' (readers have it), or 'ready'
// (its day has come, but it hasn't been put online yet).
const standing = (e) => (!e.published ? 'draft' : isFuture(e.published) ? 'planned' : e.released && !ws.offline ? 'out' : 'ready');
function statusText(e, behind) {
  const at = standing(e);
  if (at === 'draft') return h('span', { class: 'chip' }, 'Draft');
  if (at === 'planned') return h('span', { class: 'chip accent' }, icon('clock'), fmtDate(e.published));
  if (at === 'ready') return h('span', { class: 'chip warn' }, 'Not online yet');
  if (behind) return h('span', { class: 'chip warn', title: 'Readers still have the earlier version' }, 'Changed since');
  return h('span', { class: 'small muted' }, dayOnly.format(new Date(e.published)));
}
function accessText(e) {
  if (e.type === 'notice' || e.access !== 'locked') return null;
  if (e.free_on && !isFuture(e.free_on)) return null;
  return h('span', { class: 'chip warn' }, icon('lock'), 'Early access');
}
const entryLabel = (e) => (e.type === 'notice' ? 'News' : e.type === 'extra' ? `${e.label || 'Side story'}` : `Chapter ${e.number}`);
// "Chapter 3: Low Tide", but just "Chapter 3" for one that has no other title.
const entryName = (e) => (!e.title || e.title === entryLabel(e) ? entryLabel(e) : `${entryLabel(e)}: ${e.title}`);

// How long a chapter is: in words, or in pictures for a comic.
const lengthOf = ({ words, pictures }) => (pictures ? { of: (id) => pictures[id] || 0, say: (n) => plural(n, 'picture') } : { of: (id) => words[id] || 0, say: (n) => `${n.toLocaleString()} words` });
function novelChapters(proj, data, slug) {
  const add = (type) => async () => {
    try {
      await flush();
      const e = await api('POST', `api/novels/${slug}/entries`, { type });
      location.hash = `#/novel/${slug}/entry/${e.id}`;
    } catch (err) { fail(err); }
  };
  const vols = new Map((proj.novel.volumes || []).map((v) => [v.id, v.title]));
  const story = proj.entries.filter((e) => e.type !== 'notice').sort((a, b) => a.number - b.number);
  const notices = proj.entries.filter((e) => e.type === 'notice').sort((a, b) => Date.parse(b.published || 0) - Date.parse(a.published || 0));
  const changed = new Set(data.behind || []);
  const size = lengthOf(data);
  const comic = Boolean(data.pictures);
  const row = (e) => h('li', { class: 'entry-row' },
    h('a', { href: `#/novel/${slug}/entry/${e.id}` },
      h('span', { class: 'num', 'aria-hidden': 'true' }, e.type === 'chapter' ? String(e.number) : icon(e.type === 'notice' ? 'bell' : 'feather')),
      h('span', { class: 'entry-text' }, e.title === entryLabel(e) ? null : h('span', { class: 'sr-only' }, `${entryLabel(e)}: `), h('strong', {}, e.title), h('span', { class: 'small muted' }, [e.type === 'extra' ? entryLabel(e) : null, size.of(e.id) ? size.say(size.of(e.id)) : 'empty'].filter(Boolean).join(' · '))),
      h('span', { class: 'meta' }, accessText(e), statusText(e, changed.has(e.id)))));
  const behind = (data.behind || []).filter((id) => proj.entries.some((e) => e.id === id && standing(e) === 'out'));
  const behindLine = behind.length ? h('div', { class: 'notice slim' }, h('span', {}, behind.length === 1 ? 'You changed a chapter readers already have. They still see the earlier version.' : `You changed ${behind.length} chapters readers already have. They still see the earlier versions.`), h('button', { type: 'button', class: 'plain', onclick: (e) => publishFromHere(e.currentTarget) }, 'Send the changes')) : null;
  // Chapters under the name of their volume, when the novel has volumes.
  const listed = (chapters) => {
    const groups = [];
    for (const e of chapters) {
      const name = vols.get(e.volume) || '';
      if (!groups.length || groups[groups.length - 1].name !== name) groups.push({ name, list: [] });
      groups[groups.length - 1].list.push(e);
    }
    return groups.map((g) => h('section', {}, g.name ? h('h2', { class: 'volume' }, g.name) : null, h('ul', { class: 'entries' }, g.list.map(row))));
  };
  // A long novel shows its newest chapters first: that's where the author is working.
  const FEW = 100;
  const chapters = h('div', {}, story.length > FEW
    ? [listed(story.slice(-FEW).reverse()), h('button', { type: 'button', class: 'plain', onclick: () => { const at = scrollY; fill(chapters, listed([...story].reverse())); scrollTo(0, at); chapters.querySelectorAll('.entry-row a')[FEW].focus({ preventScroll: true }); } }, `Show the ${(story.length - FEW).toLocaleString()} earlier chapters`)]
    : listed(story));
  return h('div', {},
    behindLine,
    story.length ? h('div', { class: 'actions-row' },
      h('button', { onclick: add('chapter') }, icon('plus'), 'New chapter'),
      h('button', { class: 'plain', onclick: () => {
        const dlg = modal('Something else', h('div', { class: 'menu' },
          h('button', { type: 'button', onclick: () => { dlg.close(); add('extra')(); } }, icon('feather'), h('span', {}, h('strong', {}, 'Side story'), 'An extra that sits between chapters')),
          h('button', { type: 'button', onclick: () => { dlg.close(); add('notice')(); } }, icon('bell'), h('span', {}, h('strong', {}, 'News for readers'), 'A short message, such as “back in March”')),
          comic ? null : h('a', { href: `#/novel/${slug}/import`, onclick: () => dlg.close() }, icon('upload'), h('span', {}, h('strong', {}, 'Chapters I’ve already written'), 'From Word, an e-book or a text file'))));
      } }, 'Add something else')) : null,
    story.length
      ? chapters
      : emptyState(comic ? 'picture' : 'feather', comic ? 'Every comic starts with one picture' : 'Every story starts with one line', 'Nobody sees it until you say so.', h('button', { onclick: add('chapter') }, comic ? 'Add chapter 1' : 'Write chapter 1')),
    notices.length ? h('section', {}, h('h2', { class: 'volume' }, 'News for readers'), h('ul', { class: 'entries' }, notices.map(row))) : null,
    (proj.bin || []).length ? h('details', { class: 'bin' }, h('summary', {}, plural(proj.bin.length, 'deleted chapter')), h('ul', { class: 'plain-list' }, [...proj.bin].reverse().map((x) => h('li', {}, h('span', {}, x.entry.title, h('span', { class: 'small muted' }, `, deleted ${whenText(x.at)}`)), h('button', { type: 'button', class: 'link-button', onclick: () => putBack(slug, x.id) }, 'Put it back'))))) : null);
}
async function putBack(slug, id) {
  try { await flush(); const e = await api('POST', `api/novels/${slug}/entries/${id}/restore`); toast(`“${e.title}” is back.`); if (location.hash === `#/novel/${slug}`) route(); else location.hash = `#/novel/${slug}`; } catch (err) { fail(err); }
}

function novelDetails(proj, slug) {
  const nv = proj.novel;
  const hosted = Boolean(ws.online.address && (nv.address || '').startsWith(ws.online.address)); // it lives at the address in the account
  nv.links = nv.links || []; nv.volumes = nv.volumes || []; nv.credits = nv.credits || [];
  const turns = field('Which way do pages turn?', select(nv, 'page_direction', [['', 'As the text runs'], ['ltr', 'Left to right'], ['rtl', 'Right to left, like manga']]));
  turns.hidden = nv.layout !== 'pages';
  return h('div', {},
    h('div', { class: 'panel' },
      field('Title', text(nv, 'title', { max: 300, dropEmpty: false })),
      field('Tagline', text(nv, 'subtitle', { max: 300, placeholder: 'optional, one line' })),
      field('Blurb', text(nv, 'summary', { multiline: true, max: 5000, rows: 5, placeholder: 'What readers see first. A few sentences about the story.' })),
      field('Is it finished?', select(nv, 'status', STATUSES))),
    h('div', { class: 'panel' }, h('h2', {}, 'Cover'),
      h('div', { class: 'cover-row' },
        h('button', { type: 'button', class: 'cover-button', 'aria-label': 'Change the cover', onclick: () => openCover(proj, slug) }, coverOf({ slug, title: nv.title, cover: nv.cover })),
        h('div', {},
          h('button', { type: 'button', class: 'plain', onclick: () => openCover(proj, slug) }, icon('picture'), nv.cover ? 'Change the cover' : 'Use my own picture'),
          nv.cover ? field('What’s on it?', text(nv, 'cover_alt', { multiline: true, max: 1000, rows: 2, placeholder: 'e.g. “A white lighthouse on a dark marsh at night”' }), 'Read aloud to readers who can’t see it.') : h('p', { class: 'hint' }, 'This one was drawn from your title. Readers see it until you bring your own.')))),
    h('div', { class: 'panel' }, h('h2', {}, 'Who is it for?'),
      field('Age rating', select(nv, 'rating', RATINGS)),
      field('Content warnings', warningsPicker(nv, 'warnings'), 'Tick anything readers might want to know before they start.'),
      field('Genres and tags', commaList(nv, 'tags', 'fantasy, mystery, slow burn'), 'Separate with commas.')),
    rightsPanel(proj),
    h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'More options'), h('span', { class: 'hint' }, 'Web address, language, volumes, links, connected stories, credits')),
      h('h3', {}, 'Connected stories'), h('p', { class: 'hint' }, 'A sequel, an earlier edition, another story in the same world, or the original a fan work is based on.'),
      listEditor(nv.related = nv.related || [], (r, remove) => h('div', { class: 'row' },
        field('It is…', select(r, 'rel', RELATIONS)),
        field('Its web address', text(r, 'url', { type: 'url', placeholder: 'https://…/novel.json' })),
        field('Its title', text(r, 'title', { max: 300, placeholder: 'optional' })), removeBtn(remove)),
      () => ({ rel: 'sequel', url: '' }), '+ Add a connected story'),
      hosted ? h('p', {}, h('strong', {}, 'Web address: '), h('a', { href: nv.address, target: '_blank', rel: 'noopener' }, nv.address.replace(/^https?:\/\//, ''))) : field('Web address', text(nv, 'address', { type: 'url', placeholder: 'https://my-novel.example/' }), account().available ? 'Only if this novel lives on your own website. Leave it alone and it goes to the address in your account.' : isPretend(nv.address)
        ? 'This is a pretend address for trying things out. Before you publish for real, change it to the web address where you will upload your files.'
        : 'Where you will upload your files. Readers follow this address.'),
      h('div', { class: 'row' },
        field('Language', text(nv, 'language', { placeholder: 'en' }), 'A short code: en, hi, es, pt-BR…'),
        field('Writing direction', select(nv, 'direction', [['', 'Automatic'], ['ltr', 'Left to right'], ['rtl', 'Right to left']])),
        field('What is it?', select(nv, 'kind', KINDS)),
        field('How is it read?', select(nv, 'layout', [['', 'As text'], ['strip', 'As a comic, scrolling down'], ['pages', 'As a comic, turning pages']], { onchange: () => { turns.hidden = nv.layout !== 'pages'; } })),
        turns),
      h('h3', {}, 'Volumes'), h('p', { class: 'hint' }, 'Split a long story into parts. Chapter numbers keep counting across volumes.'),
      listEditor(nv.volumes, (v, remove) => h('div', { class: 'row' },
        field('Number', text(v, 'number', { type: 'number', number: true })),
        field('Title', text(v, 'title', { max: 300 })), removeBtn(remove)),
      () => { const n = nv.volumes.length + 1; let id = `volume-${n}`; while (nv.volumes.some((x) => x.id === id)) id += 'b'; return { id, number: n, title: `Volume ${n}` }; }, '+ Add a volume'),
      h('h3', {}, 'Links for this story'), h('p', { class: 'hint' }, 'A reader community, a wiki, a shop for this book…'), linksEditor(nv.links),
      h('h3', {}, 'Other people to credit'), h('p', { class: 'hint' }, 'You are credited automatically. Add co-authors, translators, editors, illustrators or narrators.'),
      listEditor(nv.credits, (c, remove) => h('div', { class: 'row' },
        field('Name', text(c, 'name', { max: 200 })), field('Role', select(c, 'role', ROLES)), field('Web page', text(c, 'url', { type: 'url', placeholder: 'optional' })), removeBtn(remove)),
      () => ({ name: '', role: 'translator' }), '+ Add a person'),
      unusedPictures(slug),
      h('p', { class: 'hint' }, `Permanent id: ${nv.id}. Made once; it never changes, even if you move your novel.`)));
}

// Pictures no chapter uses any more: they only take up room. Shown when there are some.
function unusedPictures(slug) {
  const box = h('div', {});
  const url = `api/novels/${slug}/unused-pictures`;
  const say = (n) => (n === 1 ? '1 picture' : `${n} pictures`);
  api('GET', url).then(({ count, bytes, inHistory }) => {
    if (!count) return;
    const room = bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${Math.round(bytes / 1e6)} MB`;
    fill(box, h('h3', {}, 'Unused pictures'),
      h('p', { class: 'hint' }, `${say(count)} (${room}) ${count === 1 ? 'isn’t' : 'aren’t'} in any chapter any more.`),
      h('button', { type: 'button', class: 'plain', onclick: () => {
        const dlg = modal(`Take out ${say(count)}?`, h('p', {}, inHistory ? 'Some of them are in earlier versions of a chapter. Going back to one of those will leave a gap where the picture was.' : 'Nothing in this novel shows them.'), [
          h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Keep them'),
          h('button', { type: 'button', class: 'danger', onclick: async () => {
            try { const gone = await api('DELETE', url); dlg.close(); fill(box); toast(`Took out ${say(gone.count)}.`); } catch (e) { fail(e); }
          } }, 'Take them out')]);
      } }, icon('trash'), 'Take them out'));
  }).catch(() => {}); // only a hint: the page works without it
  return box;
}

// identity 4: what others may do with the story, asked as plain questions (lib/rights.js turns the answers
// into a licence apps understand).
function rightsPanel(proj) {
  const nv = proj.novel;
  nv.license = nv.license || { id: 'all-rights-reserved' };
  nv.ai = nv.ai || {};
  nv.made = nv.made || {};
  const c = proj.copies = proj.copies || { allowed: false, bundle: true, mirrors: [], p2p: [] };
  const a = Rights.answersFor(nv.license.id);
  const rules = h('div', {});
  const shown = h('p', { class: 'reads' });
  const year = new Date().getFullYear();
  const who = (ws.author && ws.author.name) || 'Your name';
  const save = () => {
    nv.license.id = Rights.idFor(a);
    if (nv.license.id !== 'custom') delete nv.license.url;
    if (Rights.isOurLine(nv.rights)) delete nv.rights; // the desk writes the matching line when it publishes
    markDirty(); draw();
  };
  const ask = (question, key, options) => h('fieldset', { class: 'ask' }, h('legend', {}, question),
    options.map(([v, label]) => h('label', { class: 'check' }, h('input', { type: 'radio', name: `r-${key}`, checked: a[key] === v, onchange: () => { a[key] = v; save(); } }), label)));
  const draw = () => {
    fill(rules,
      a.ask === 'no' ? h('div', { class: 'indent' },
        ask('Do they have to say you wrote it?', 'credit', [[true, 'Yes'], [false, 'No, I give it up completely']]),
        a.credit ? ask('May they make money from it?', 'money', [[false, 'No'], [true, 'Yes']]) : null,
        a.credit ? ask('May they change it: translate it, record it, write their own version?', 'change', [['no', 'No'], ['same', 'Yes, if they share theirs the same way'], ['yes', 'Yes']]) : null,
        h('p', { class: 'notice warn' }, h('strong', {}, 'You can’t take this back. '), 'You can stop offering it later, but anyone who already has a copy may keep using it under these rules.')) : null,
      a.ask === 'own' ? h('div', { class: 'indent' }, field('Web page with your terms', text(nv.license, 'url', { type: 'url', placeholder: 'https://…' }))) : null);
    const r = Rights.LICENSES[nv.license.id] || Rights.LICENSES['all-rights-reserved'];
    fill(shown, h('strong', {}, 'Readers will see: '), `“${r.readers}”`, r.name ? h('span', { class: 'muted' }, ` (${r.name})`) : null);
  };
  draw();
  const yesNo = (key) => h('select', { onchange: (e) => { if (e.target.value === '') delete nv.ai[key]; else nv.ai[key] = e.target.value === 'yes'; markDirty(); } }, [['no', 'No'], ['yes', 'Yes'], ['', 'I’d rather not say']].map(([v, l]) => h('option', { value: v, selected: v === (nv.ai[key] === undefined ? '' : nv.ai[key] ? 'yes' : 'no') ? 'selected' : null }, l)));
  const how = [['', 'I’d rather not say'], ['human', 'By a person'], ['ai-assisted', 'By a person, with help from AI'], ['ai', 'By AI']];
  return h('div', { class: 'panel', id: 'rights' }, h('h2', {}, 'Your rights'),
    h('p', {}, 'The story is yours the moment you write it down, whatever you choose here. ', h('a', { href: '#/help/copyright' }, 'Who owns what')),
    h('fieldset', { class: 'ask' }, h('legend', {}, 'If someone wants to put your story on their site, translate it or sell it, do they have to ask you?'),
      [['yes', 'Yes, ask me first', 'Most authors choose this.'], ['no', 'No, they can go ahead, with some rules'], ['own', 'I have my own terms, on a web page']].map(([v, l, hint]) => radio('r-ask', a.ask === v, l, () => { a.ask = v; save(); }, hint))),
    rules,
    checkbox(c, 'allowed', 'Readers may pass on exact copies of the free chapters, with my name on', { keepFalse: true }),
    h('p', { class: 'hint indent' }, 'It helps your story survive if your website ever disappears. Paid chapters are never included. Copies that are out stay out, even if you change your mind.'),
    shown,
    h('h3', {}, 'AI'),
    h('div', { class: 'row' }, field('May companies train AI on it?', yesNo('training')), field('May an AI quote it to answer people?', yesNo('answers'))),
    h('p', { class: 'hint' }, 'Honest companies look for this and follow it. It can’t stop the others, but it puts your “no” in writing.'),
    h('div', { class: 'row' }, field('How was the text written?', select(nv.made, 'text', how)), field('How was the cover made?', select(nv.made, 'cover', how))),
    h('h3', {}, 'Contact'),
    field('Where should people write to ask?', text(nv, 'rights_contact', { placeholder: 'an email address or a web page' }), 'Everyone can see this. Writing under a pen name? Use an address made for it.'),
    checkbox(nv, 'unlisted', 'Keep it out of clubs and Discover'),
    h('details', {}, h('summary', {}, 'Write the copyright line myself'),
      field('Copyright line', text(nv, 'rights', { multiline: true, max: 2000, rows: 2, placeholder: Rights.rightsLine(nv.license.id === 'custom' ? 'custom' : nv.license.id, year, who) }), 'Leave it empty and the desk writes it for you.')));
}

// What a reader app would see, to work out the ways to unlock each chapter (monetization §3).
function previewNovel(proj) {
  return {
    offers: (proj.novel.offers || []).map((o) => ({ ...o, price: o.price && o.price.filter((p) => p.amount) })),
    entries: proj.entries.map((e) => ({ ...e, access: e.type === 'notice' ? 'free' : e.access })),
  };
}
function waysText(ways) {
  return ways.map((w) => {
    if (w.route === 'chapter') return `buy it for ${w.price.filter((p) => p.amount).map(Money.label).join(' or ')}`;
    if (w.route === 'free_on') return `free for everyone on ${fmtDate(w.date)}`;
    const p = (w.offer.price || []).find((x) => x.amount);
    return `${w.offer.title}${p ? ` (${Money.label(p)})` : ''}`;
  });
}
function waysFor(proj, e) {
  const ways = Offers.unlockOptions(previewNovel(proj), { ...e, access: 'locked', price: (e.price || []).filter((p) => p.amount) });
  return { ways, buyable: ways.some((w) => w.route !== 'free_on' && (w.route !== 'chapter' || w.price.length)) };
}

function novelMoney(proj, slug) {
  const nv = proj.novel;
  nv.offers = nv.offers || [];
  nv.connect = nv.connect || {};
  const locked = proj.entries.filter((e) => e.type !== 'notice' && e.access === 'locked');
  const overview = h('div', {});
  const drawOverview = () => {
    fill(overview, locked.length ? h('ul', { class: 'entries' }, locked.map((e) => {
      const { ways, buyable } = waysFor(proj, e);
      return h('li', { class: 'entry-row' }, h('a', { href: `#/novel/${slug}/entry/${e.id}` }, h('span', { class: 'num', 'aria-hidden': 'true' }, e.number ? String(e.number) : icon('feather')),
        h('span', { class: 'entry-text' }, e.title === entryLabel(e) ? null : h('span', { class: 'sr-only' }, `${entryLabel(e)}: `), h('strong', {}, e.title),
          buyable ? h('span', { class: 'small muted' }, waysText(ways).join(' · ')) : h('span', { class: 'small bad-text' }, 'Nobody can buy this yet. Give it a price, or add an offer below.'))));
    })) : h('p', { class: 'muted' }, `No early-access chapters. To sell one, open the chapter, press ${(nv.offers || []).length || proj.host || nv.connect.page ? 'the button at the top right' : '“Publish”, then “More options” and “Sell it early”'}, and choose “Only paying readers for now”.`));
  };
  drawOverview();
  const offerGuard = (o) => ({
    info: feeInfo(slug),
    what: o.type === 'tip' ? 'the smallest tip' : o.type === 'subscription' ? 'each renewal' : 'each purchase',
    advice: () => (o.type === 'tip' ? 'A slightly higher smallest tip lets more of each thank-you reach you.'
      : o.type === 'subscription' ? 'Fees come out of every renewal, so a monthly or yearly membership keeps more than a weekly one.'
        : 'A higher price, covering more chapters, lets more of each payment reach you.'),
  });
  let fresh = null; // the offer just added starts open
  const offerForm = (o, remove) => {
    const volumes = nv.volumes || [];
    const scope = o.entries ? 'entries' : o.volume ? 'volume' : 'all';
    const scopeBox = h('div', {});
    const drawScope = (s, user = true) => {
      if (s === 'all') { delete o.entries; delete o.volume; fill(scopeBox, h('p', { class: 'hint' }, 'The whole story, including chapters you add later.')); }
      if (s === 'volume') { delete o.entries; o.volume = o.volume || (volumes[0] && volumes[0].id); fill(scopeBox, volumes.length ? select(o, 'volume', volumes.map((v) => [v.id, v.title]), { onchange: drawOverview }) : h('p', { class: 'hint' }, 'Add volumes under “About the story” › More options first.')); }
      if (s === 'entries') {
        delete o.volume; o.entries = o.entries || [];
        fill(scopeBox, proj.entries.filter((e) => e.type !== 'notice').sort((a, b) => a.number - b.number).map((e) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: o.entries.includes(e.id), onchange: (ev) => { o.entries = ev.target.checked ? [...o.entries, e.id] : o.entries.filter((x) => x !== e.id); markDirty(); drawOverview(); } }), entryName(e))));
      }
      if (user) markDirty();
      drawOverview();
    };
    const scopeSelect = h('select', { onchange: (e) => drawScope(e.target.value) }, [['all', 'The whole story'], ['volume', 'One volume'], ['entries', 'Chapters I choose']].filter(([v]) => o.type !== 'bundle' || v !== 'all').map(([v, l]) => h('option', { value: v, selected: v === scope ? 'selected' : null }, l)));
    queueMicrotask(() => drawScope(o.type === 'bundle' && scope === 'all' ? 'volume' : scope, o.type === 'bundle' && scope === 'all'));
    if (o.type !== 'wait') o.price = o.price || [{ currency: homeCurrency() }];
    const [kindName, kindHint] = OFFER_TYPES[o.type] || [o.type, ''];
    const line = h('summary', {});
    const drawLine = () => fill(line, h('span', { class: 'entry-text' }, h('strong', {}, o.title || kindName),
      h('span', { class: 'hint' }, [o.title === kindName ? null : kindName, (o.price || []).filter((p) => p.amount).map(Money.label).join(' or ')].filter(Boolean).join(' · '))));
    drawLine();
    return h('details', { class: 'offer', open: o === fresh || null, oninput: () => setTimeout(drawLine), onchange: () => setTimeout(drawLine) }, line,
      h('p', { class: 'hint' }, `${kindHint}.`),
      h('div', { class: 'row' },
        field('Name readers see', text(o, 'title', { max: 200, dropEmpty: false, onchange: drawOverview })),
        o.type === 'subscription' ? field('Renews every', select(o, 'period', [['week', 'week'], ['month', 'month'], ['year', 'year']])) : null,
        o.type === 'pass' ? field('Lasts', select(o, 'duration', DURATIONS)) : null,
        o.type === 'wait' ? field('One free chapter every', select(o, 'interval', DURATIONS)) : null),
      o.type !== 'wait' ? field(o.type === 'tip' ? 'Smallest tip' : 'Price', priceEditor(o.price, drawOverview, offerGuard(o))) : null,
      o.type !== 'tip' ? field('What does it cover?', h('div', {}, scopeSelect, scopeBox)) : null,
      h('details', {}, h('summary', { class: 'small' }, 'More'),
        field('Description', text(o, 'description', { max: 2000 })),
        o.type === 'subscription' || o.type === 'pass' ? field('Level (tier)', text(o, 'tier', { type: 'number', number: true, placeholder: 'every level', onchange: drawOverview }), 'For several membership levels: a level-2 membership also unlocks level-1 chapters. Leave empty if you only have one.') : null,
        o.type !== 'wait' ? checkbox(o, 'flexible', 'Pay what you want (this price is the minimum)') : null,
        o.type !== 'wait' && o.type !== 'tip' ? checkbox(o, 'giftable', 'Can be given as a gift') : null),
      removeBtn(() => { remove(); drawOverview(); }));
  };
  const addButtons = h('div', { class: 'offer-kinds' }, Object.entries(OFFER_TYPES).map(([type, [name, hint]]) => h('button', { type: 'button', class: 'plain kind', onclick: () => {
    let id = type; for (let i = 2; nv.offers.some((x) => x.id === id); i++) id = `${type}-${i}`;
    const o = { id, type, title: name };
    if (type === 'subscription') { o.period = 'month'; o.title = 'Monthly membership'; }
    if (type === 'pass') { o.duration = 'P1D'; o.title = 'Day pass'; }
    if (type === 'wait') { o.interval = 'PT23H'; o.title = 'Free every 23 hours'; }
    if (type === 'tip') o.flexible = true;
    fresh = o; nv.offers.push(o); markDirty(); drawOffers(); drawOverview();
  } }, h('strong', {}, `+ ${name}`), h('span', { class: 'hint' }, hint))));
  const offersBox = h('div', {});
  const drawOffers = () => fill(offersBox, nv.offers.map((o, i) => offerForm(o, () => { nv.offers.splice(i, 1); markDirty(); drawOffers(); })));
  drawOffers();
  const connectPage = text(nv.connect, 'page', { type: 'url', placeholder: 'https://my-novel.example/unlock' });
  const connectToken = text(nv.connect, 'token', { type: 'url', placeholder: 'https://my-novel.example/unlock/token' });
  const hosted = Boolean(proj.host && (proj.host.address || '').trim());
  const needsConnect = !hosted && (locked.length || nv.offers.length) && !(nv.connect.page && nv.connect.token);
  return h('div', {},
    h('p', { class: 'muted page-lead' }, 'Only if you want to sell something. Taking real payments needs a payment host; reading apps never touch the money.'),
    h('div', { class: 'panel' }, h('h2', {}, 'Early-access chapters'), overview),
    h('div', { class: 'panel list-edit' }, h('h2', {}, 'Ways to support you'), h('p', { class: 'hint' }, 'Readers see every way to get a locked chapter. Add as many as you like.'), offersBox, h('h3', {}, 'Add one'), addButtons),
    hosted ? h('div', { class: 'panel' }, h('h2', {}, 'Payment host'), h('p', {}, 'Your own host takes payments, at ', h('span', { class: 'mono' }, `${siteOf(nv.address) || ''}/unlock`), '. ', h('a', { href: `#/novel/${slug}/readers` }, 'Change it in Readers & money'), '.')) : null,
    hosted ? null : h('details', { class: 'panel', open: needsConnect || null }, h('summary', {}, h('strong', {}, 'Payment host addresses'), needsConnect ? h('span', { class: 'bad-text' }, 'Needed before you can publish locked chapters') : h('span', { class: 'hint' }, 'From your payment host')),
      h('p', { class: 'hint' }, 'Your payment host gives you two web addresses: the page where readers pay, and one reader apps use behind the scenes. Until you have a host, use test addresses.'),
      field('Payment page', connectPage),
      field('Behind-the-scenes address', connectToken),
      h('button', { class: 'plain', onclick: () => {
        nv.connect.page = connectPage.value = `${nv.address}unlock`;
        nv.connect.token = connectToken.value = `${nv.address}unlock/token`;
        markDirty();
      } }, 'Use test addresses for now')));
}

function novelCopies(proj, slug) {
  proj.copies = proj.copies || { allowed: false, bundle: true, mirrors: [], p2p: [] };
  const c = proj.copies;
  const p2pMsg = h('div', { class: 'hint' });
  const p2pBox = h('textarea', { rows: 3, 'aria-label': 'Peer-to-peer links', placeholder: 'magnet:?xt=…   or   ipfs://…   or   ipns://…', oninput: (e) => {
    const lines = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
    const bad = lines.filter((l) => !/^(magnet:\?|ipfs:\/\/|ipns:\/\/)/.test(l));
    p2pMsg.textContent = bad.length ? `These don’t look like peer-to-peer links: ${bad.join(', ')}` : '';
    c.p2p = lines.filter((l) => !bad.includes(l)); markDirty();
  } }, (c.p2p || []).join('\n'));
  const verifyOut = h('div', {});
  const rep = lastResult && lastResult.reports.find((r) => r.slug === slug);
  return h('div', {},
    c.allowed ? null : h('div', { class: 'notice' }, 'You haven’t allowed readers to pass on copies, so no download file goes out with your story. You can change that in ', h('a', { href: `#/novel/${slug}/details` }, 'Details, Your rights'), '.'),
    h('div', { class: 'panel' }, h('h2', {}, 'A single file with the whole story'),
      checkbox(c, 'bundle', 'Make a download file (ZIP) of the free parts every time I publish', { keepFalse: true }),
      h('p', { class: 'hint' }, 'One file readers can download to read offline or keep, and that you can use as a backup or to move to a new host.'),
      rep && rep.bundle ? h('p', {}, `Last one made: ${kb(rep.bundle.size)}.`) : null,
      h('button', { class: 'plain', onclick: async () => {
        try {
          const r = await api('POST', `api/novels/${slug}/verify-bundle`, {});
          fill(verifyOut, r.ok ? h('div', { class: 'notice good' }, `The file checks out (${kb(r.size)}, ${r.files.length} files): sealed by you, nothing changed, no paid text inside.`) : h('div', { class: 'notice bad' }, 'Problems: ', r.problems.join('; ')));
        } catch (e) { fill(verifyOut, h('div', { class: 'notice warn' }, e.message.includes('no bundle') ? 'Publish first: there is no file yet.' : e.message)); }
      } }, 'Check it like a reader app would'), verifyOut),
    h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'Advanced: mirrors and peer-to-peer sharing')),
      field('Mirror sites', lineList(c, 'mirrors', 'https://mirror.example/my-novel/novel.json'), 'Other web addresses that keep an exact copy of your files. One per line.'),
      field('Peer-to-peer links', h('div', {}, p2pBox, p2pMsg), 'Links to your download file on a peer-to-peer network, if you share it there.'),
      rep && rep.bundle ? h('p', { class: 'small' }, 'Magnet link for your latest download file: ', h('span', { class: 'mono' }, rep.bundle.magnet)) : null,
      h('p', { class: 'hint' }, 'This app makes the download file, a .torrent file next to it, and its magnet link, but doesn’t connect to any network itself. To share it, open the .torrent file in a torrent program (or add the file to an IPFS program) and leave it running. Each new publish makes a new file with a new link, and that link can’t be written inside the story file itself (the story file is inside the download), so share it on your web page.')));
}

// Start once every screen's script has loaded (editor.js and the others come after this file).
document.addEventListener('DOMContentLoaded', async () => {
  if (window.osaReady) await window.osaReady.catch(() => {}); // route() shows what went wrong
  startAccount();
  route();
});
