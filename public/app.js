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
async function api(method, url, body) {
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
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}
const fail = (e) => { console.error(e); toast(e.message || String(e)); };

// ---------- autosave ----------
// Each page sets `saver`. Any change calls markDirty(); a second later the page saves itself.
let saver = null;
let dirty = false;
let changeCount = 0;
let saveTimer = null;
const setStatus = (t, cls = '') => document.querySelectorAll('.save-status').forEach((s) => { s.textContent = t; s.className = `save-status hint ${cls}`; });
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
    if (changeCount === at) { dirty = false; setStatus('All changes saved ✓', 'ok'); }
    return true;
  } catch (e) {
    setStatus(`Not saved: ${e.message}`, 'bad');
    return false;
  }
}
const saveStatus = () => h('span', { class: 'save-status hint ok', role: 'status' }, 'All changes saved ✓');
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
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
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
const LICENSES = [
  ['', 'Choose…'],
  ['all-rights-reserved', 'All rights reserved: others need to ask you first'],
  ['CC-BY-4.0', 'Anyone may share and change it, if they credit you (CC BY)'],
  ['CC-BY-SA-4.0', 'Anyone may share and change it, crediting you and sharing changes the same way (CC BY-SA)'],
  ['CC-BY-NC-4.0', 'Anyone may share and change it, crediting you, but not to make money (CC BY-NC)'],
  ['CC-BY-NC-ND-4.0', 'Anyone may share it unchanged, crediting you, but not to make money (CC BY-NC-ND)'],
  ['CC0-1.0', 'Anyone may do anything with it, no credit needed (CC0)'],
  ['custom', 'My own terms (link to a page that explains them)'],
];
const LICENSE_WORDS = {
  'all-rights-reserved': 'All rights reserved.', 'CC-BY-4.0': 'Licensed CC BY 4.0.', 'CC-BY-SA-4.0': 'Licensed CC BY-SA 4.0.',
  'CC-BY-NC-4.0': 'Licensed CC BY-NC 4.0.', 'CC-BY-NC-ND-4.0': 'Licensed CC BY-NC-ND 4.0.', 'CC0-1.0': 'Dedicated to the public domain (CC0 1.0).',
};
const RELATIONS = [['sequel', 'Its sequel (comes after this one)'], ['prequel', 'Its prequel (comes before)'], ['new-edition', 'A newer edition of this story'], ['previous-edition', 'An older edition'], ['spin-off', 'A side series'], ['same-world', 'Another story in the same world'], ['based-on', 'The original this fan work is based on']];
const ROLES = [['translator', 'Translator'], ['editor', 'Editor'], ['illustrator', 'Illustrator'], ['narrator', 'Narrator'], ['author', 'Co-author']];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'BRL', 'IDR', 'PHP', 'coins'];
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

// Prices: stored in smallest units (monetization 4.1), typed and shown as normal money.
function priceEditor(arr, onChange = () => {}) {
  return listEditor(arr, (p, remove, redraw) => {
    const amountBox = h('input', { type: 'text', inputmode: 'decimal', value: p.amount ? Money.fromSmallest(p.currency, p.amount) : '', placeholder: '0.00' });
    const msg = h('div', { class: 'hint' }, p.amount ? Money.label(p) : '');
    amountBox.addEventListener('input', () => {
      const n = Money.toSmallest(p.currency, amountBox.value);
      if (n) { p.amount = n; msg.textContent = Money.label(p); } else { delete p.amount; msg.textContent = amountBox.value ? `That isn’t an amount in ${p.currency}` : ''; }
      markDirty(); onChange();
    });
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
      p.currency === 'coins' ? field('Which wallet’s coins?', text(p, 'issuer', { type: 'url', placeholder: 'https://wallet.example' })) : null,
      h('details', {}, h('summary', { class: 'small' }, 'More: sale price, price for one country'),
        h('div', { class: 'row' }, field('Usual price (if on sale)', wasBox), field('Sale ends', untilBox), field('Only in country', text(p, 'region', { placeholder: 'e.g. IN', max: 2 }), '2-letter code, optional'))));
  }, () => ({ currency: (arr[0] && arr[0].currency) || 'INR' }), arr.length ? '+ Add a price in another currency' : '+ Add a price');
}

// ---------- routing ----------

let ws = null; // workspace summary
let lastResult = null; // last check/publish result

async function loadWs() { ws = await api('GET', 'api/workspace'); return ws; }
const isWeb = () => ws && ws.mode === 'browser';

// The tablet menu (a drawer) and the web version's banner.
const menuButton = document.getElementById('menu-button');
const scrim = document.getElementById('scrim');
function setMenu(open) {
  document.body.classList.toggle('menu-open', open);
  scrim.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
  if (open) document.querySelector('.side-nav a').focus();
}
menuButton.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
scrim.addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('menu-open')) { setMenu(false); menuButton.focus(); } });

function drawChrome() {
  fill(document.getElementById('mode-banner'), isWeb()
    ? h('div', { class: 'mode-banner', role: 'note' },
      h('span', {}, h('strong', {}, 'Web version. '), 'Your work is saved in this browser only. For real publishing, run the app on your computer.'),
      ws.exists ? h('button', { class: 'quiet', onclick: async () => {
        if (!confirm('Start over? Everything in this browser’s writing desk is deleted (your seal is kept). This can’t be undone.')) return;
        try { await api('POST', 'api/reset', {}); location.hash = '#/'; route(); } catch (e) { fail(e); }
      } }, 'Start over') : null)
    : null);
  fill(document.getElementById('sidebar-foot'), isWeb() ? 'Web version · saved in this browser' : `Saved on this computer`);
}

async function route() {
  if (dirty) await flush(); // leaving a page saves it first
  saver = null;
  dirty = false;
  setMenu(false);
  forgetPictures();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const section = parts[0] === 'novel' ? '' : parts[0] || '';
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
    if (parts[0] === 'profile') return viewProfile();
    if (parts[0] === 'publish') return viewPublish();
    if (parts[0] === 'novel' && parts[2] === 'entry') return await viewEntry(parts[1], parts[3]);
    if (parts[0] === 'novel') return await viewNovel(parts[1], parts[2] || 'chapters');
    return viewHome();
  } catch (e) {
    fill($app, h('div', { class: 'notice bad' }, e.message), h('p', {}, h('a', { href: '#/' }, 'Back to my novels')));
  }
}
window.addEventListener('hashchange', route);

// ---------- home ----------

function gettingStarted() {
  const a = ws.author || {};
  const steps = [
    ['Tell readers who you are', Boolean(a.name && a.address), '#/profile'],
    ['Make your seal', ws.key.has && !ws.key.example, '#/profile'],
    ['Keep a backup of your seal', ws.key.has && !ws.key.example && ws.key.backedUp, '#/profile'],
    ['Start a novel', ws.novels.length > 0, '#/'],
    ['Publish a first chapter', ws.novels.some((n) => n.counts.released > 0), ws.novels[0] ? `#/novel/${ws.novels[0].slug}` : '#/'],
    ['Get your files ready to upload', ws.exported, '#/publish'],
  ];
  const done = steps.filter((s) => s[1]).length;
  if (done === steps.length) return null;
  const pct = Math.round((done / steps.length) * 100);
  return h('section', { class: 'panel progress-card steps', 'aria-labelledby': 'gs-title' },
    h('div', { class: 'ring', style: `--p:${pct}`, role: 'img', 'aria-label': `${done} of ${steps.length} steps done` }, h('span', {}, `${done}/${steps.length}`)),
    h('div', {},
      h('h2', { id: 'gs-title' }, 'Getting started'),
      h('ol', {}, steps.map(([label, ok, href]) => h('li', { class: ok ? 'done' : '' }, h('span', { class: 'tick', 'aria-hidden': 'true' }, ok ? '✓' : ''), ok ? h('span', {}, label) : h('a', { href }, label), ok ? h('span', { class: 'sr-only' }, ' (done)') : null)))));
}

const STATUS_WORDS = { ongoing: 'Ongoing', completed: 'Finished', hiatus: 'On a break' };
function emptyState(art, title, text, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'art', 'aria-hidden': 'true' }, art), h('h3', {}, title), h('p', {}, text), action || null);
}

async function viewHome() {
  if (!ws.exists) {
    const { examples } = await api('GET', 'api/examples');
    fill($app,
      h('section', { class: 'hero' },
        h('div', {},
          h('h1', {}, 'Your story, your files.'),
          h('p', { class: 'lead' }, 'Write your web novel here and publish it as plain files you own. Readers follow it in any Open Serial reader app, and you can host it anywhere.'),
          h('p', { class: 'muted' }, 'Nothing goes online until you upload it yourself, so you can try anything without worry.'),
          h('a', { class: 'button big', href: '#/profile' }, 'Start writing')),
        h('div', { class: 'hero-art', 'aria-hidden': 'true' },
          h('div', { class: 'muted' }, 'Chapter 1'),
          h('p', {}, 'In the city of Seven Bridges, every map was drawn in ink except one.'),
          h('p', { class: 'muted' }, '✓ Published · sealed · 2,010 words'))),
      h('h2', {}, 'Or look around an example first'),
      h('div', { class: 'example-grid' }, examples.map((x) => h('button', { class: 'example-card', onclick: async () => {
        try { await api('POST', 'api/example', { name: x.name }); toast(`Opened “${x.title}”`); route(); } catch (e) { fail(e); }
      } }, h('strong', {}, x.title), h('span', { class: 'small' }, x.blurb), h('span', { class: 'small muted' }, x.novels.join(' · '))))),
      h('p', { class: 'muted small', style: 'margin-top:1.5rem' }, isWeb() ? 'Your work is kept in this browser.' : `Your work is kept on this computer, in ${ws.dir}`));
    return;
  }
  const a = ws.author || {};
  const title = h('input', { type: 'text', 'aria-label': 'Title of your new novel', placeholder: 'Title of your new novel' });
  const create = async () => {
    if (!title.value.trim()) { title.focus(); return toast('Type a title first. You can change it later.'); }
    try { const p = await api('POST', 'api/novels', { title: title.value }); location.hash = `#/novel/${p.slug}/details`; } catch (e) { fail(e); }
  };
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
  const card = (n) => h('a', { class: 'novel-card', href: `#/novel/${n.slug}` },
    n.cover ? picture(`api/novels/${n.slug}/files/${n.cover}`, { class: 'cover', alt: '' }) : h('div', { class: 'cover placeholder', 'aria-hidden': 'true' }, (n.title || '?')[0]),
    h('div', {},
      h('h3', {}, n.title),
      h('div', { class: 'small muted' }, `${n.counts.released} published${n.counts.scheduled ? ` · ${n.counts.scheduled} coming up` : ''}${n.counts.draft ? ` · ${n.counts.draft} draft${n.counts.draft === 1 ? '' : 's'}` : ''}`),
      h('div', { class: 'chips' },
        h('span', { class: `chip ${n.status === 'completed' ? 'ok' : 'accent'}` }, STATUS_WORDS[n.status] || 'Ongoing'),
        n.counts.scheduled ? h('span', { class: 'chip' }, '⏱ Scheduled') : null,
        !n.counts.released ? h('span', { class: 'chip warn' }, 'Not published yet') : null)));
  fill($app,
    h('div', { class: 'page-head' }, h('h1', {}, a.name ? `Hello, ${a.name}` : 'My novels')),
    ws.key.has && !ws.key.example && !ws.key.backedUp ? h('div', { class: 'notice bad' }, 'Your seal isn’t backed up yet. ', h('a', { href: '#/profile' }, 'Back it up now'), ' — it only takes a minute.') : null,
    ws.key.example ? h('div', { class: 'notice warn' }, 'This example uses a practice seal that anyone can copy. ', h('a', { href: '#/profile' }, 'Make your own'), ' before you publish for real.') : null,
    gettingStarted(),
    h('h2', {}, 'My novels'),
    ws.novels.length
      ? h('div', { class: 'novel-grid' }, ws.novels.map(card),
        h('div', { class: 'novel-card new-card' }, h('strong', {}, 'Start another novel'), title, h('button', { onclick: create }, 'Create')))
      : emptyState('📖', 'Your first novel starts here', 'Give it a title. You can change everything later, and nothing is published until you say so.',
        h('div', { class: 'row', style: 'max-width:28rem;margin:0 auto' }, title, h('button', { class: 'shrink', onclick: create }, 'Create'))));
}

// ---------- profile and seal ----------

function viewProfile() {
  const a = structuredClone(ws.author || { name: '', address: '', links: [], languages: [], otherNovels: [] });
  a.links = a.links || [];
  const k = ws.key;
  saver = async () => {
    const out = { ...a };
    if (out.address && !/\.json$/.test(out.address.trim())) out.address = out.address.trim().replace(/\/?$/, '/') + 'author.json';
    await api('PUT', 'api/author', out);
  };
  if (!a.address && a.name === '') a.address = '';
  const nameBox = text(a, 'name', { max: 200, placeholder: 'Your name or pen name', onchange: () => {
    // Suggest a pretend address from the name, until the author types their own.
    if (!a.addressTouched) { const s = (a.name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ''); a.address = s ? `https://${s}.example/author.json` : ''; addrBox.value = a.address; }
  } });
  const addrBox = text(a, 'address', { type: 'url', placeholder: 'https://your-name.example/author.json', onchange: () => { a.addressTouched = true; } });
  const avatarInput = h('input', { type: 'file', accept: 'image/*', onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { await flush(); await api('POST', 'api/author/avatar', { name: f.name, data: await fileToBase64(f) }); toast('Picture saved'); route(); } catch (err) { fail(err); }
  } });

  let keyPanel;
  if (ws.signing === 'unsupported') {
    keyPanel = h('div', { class: 'notice warn' }, 'This browser can’t make seals, so your files will be published without one. A newer browser can, and so can the app on your computer.');
  } else if (!k.has) {
    keyPanel = h('div', {},
      h('p', {}, 'Your seal works like the wax seal on an old letter. Reader apps use it to check that your novel really comes from you and that nobody has changed a word, even when someone shares a copy.'),
      h('button', { class: 'big', onclick: async () => { try { await flush(); await api('POST', 'api/keys/new', {}); toast('Seal made. Now keep a backup!'); route(); } catch (e) { fail(e); } } }, 'Make my seal'));
  } else if (k.example) {
    keyPanel = h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, 'This is a practice seal. '), 'It comes with the example and anyone can copy it, so it proves nothing. Make your own before you publish for real.'),
      h('button', { onclick: async () => { try { await api('POST', 'api/keys/new', {}); toast('Your own seal is ready. Now keep a backup!'); route(); } catch (e) { fail(e); } } }, 'Make my own seal'));
  } else if (!k.present) {
    keyPanel = h('div', { class: 'notice bad' }, 'Your seal isn’t on this computer. Use your backup file below to bring it back.');
  } else if (!k.backedUp) {
    keyPanel = h('div', { class: 'notice bad' },
      h('p', {}, h('strong', {}, 'Please keep a backup of your seal now.')),
      h('p', {}, 'If this computer (or browser) breaks and you have no backup, you can’t seal stories as yourself again, and readers will be told your seal changed. Keep the file private: anyone who has it can seal stories as you.'),
      h('ol', {},
        h('li', {}, 'Click “Save backup file”.'),
        h('li', {}, 'Move the file somewhere safe and private: a password manager, or a USB stick kept in a drawer. Not in your novel folder, and not online.'),
        h('li', {}, 'Think about keeping a second copy where a trusted person could reach it (for example with your important papers), so someone can look after your stories if you ever can’t.'),
        h('li', {}, 'Come back and click “I’ve put it somewhere safe”.')),
      h('div', { class: 'row' },
        h('button', { class: 'shrink', onclick: async () => {
          try {
            const b = await api('POST', 'api/keys/backup', {});
            const url = URL.createObjectURL(new Blob([b.text], { type: 'text/plain' }));
            h('a', { href: url, download: b.filename }).click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (e) { fail(e); }
        } }, 'Save backup file'),
        h('button', { class: 'plain shrink', onclick: async () => { try { await api('POST', 'api/keys/backed-up', {}); toast('Thank you!'); route(); } catch (e) { fail(e); } } }, 'I’ve put it somewhere safe')));
  } else {
    keyPanel = h('div', { class: 'notice good' }, '✓ Your seal is ready and backed up. Every time you publish, your novels are sealed automatically.');
  }
  const restoreBox = h('textarea', { rows: 2, 'aria-label': 'Backup file contents', placeholder: 'Open your backup file and paste everything in it here' });

  fill($app,
    h('h1', {}, 'My profile'),
    h('div', { class: 'panel' },
      h('h2', {}, 'About you'),
      field('Name', nameBox, 'Your pen name is fine.'),
      field('About you', text(a, 'bio', { multiline: true, max: 5000, placeholder: 'A few lines readers see on your profile' })),
      field('Picture', h('div', { class: 'row' }, a.avatar ? picture(`api/profile-files/${a.avatar}`, { class: 'shrink avatar', alt: '' }) : null, avatarInput)),
      a.avatar ? field('Describe your picture', text(a, 'avatar_alt', { placeholder: 'For readers who can’t see it' })) : null,
      h('h3', {}, 'Your links'), h('p', { class: 'hint' }, 'Website, newsletter, reader community, support page, shop, social media.'), linksEditor(a.links),
      h('details', {}, h('summary', {}, 'Web address of your profile and more'),
        field('Where your profile will live', addrBox, 'The web address of your author.json file. Use a domain you own: if a website ever drops your novel, readers can find you again here. An address ending in .example is pretend, for trying things out.'),
        field('Your web page', text(a, 'page', { type: 'url', placeholder: 'https://your-name.example/' })),
        h('div', { class: 'row' }, field('Where you live', text(a, 'location', { placeholder: 'optional' }), 'Optional. Leave it empty if you write under a pen name.'), field('Languages you write in', commaList(a, 'languages', 'en, hi'))),
        field('Contact for rights questions', text(a, 'rights_contact', { placeholder: 'rights@your-name.example or https://…' }), 'Optional. An email address or web page where people can ask to translate or adapt your work, or report a copy.'),
        field('Novels you publish somewhere else', lineList(a, 'otherNovels', 'https://elsewhere.example/my-old-story/novel.json'), 'One web address per line. Novels you make here are listed automatically.'))),
    h('div', { class: 'panel' }, h('h2', {}, 'Your seal'), keyPanel,
      h('details', {}, h('summary', {}, 'Moving to a new computer? Bring your seal back'),
        restoreBox, h('button', { onclick: async () => { try { await api('POST', 'api/keys/import', { seed: restoreBox.value }); toast('Seal restored'); route(); } catch (e) { fail(e); } } }, 'Bring it back'))),
    h('div', { class: 'panel' }, h('h2', {}, 'Privacy'),
      checkbox(a, 'hideTimeZone', 'Hide my time zone'),
      h('p', { class: 'hint indent' }, 'Release times are then written in world time (UTC), so they don’t hint at where you live. Readers’ apps still show them in each reader’s own time.'),
      h('p', {}, 'Pictures you publish are always cleaned first: hidden details such as the camera, the date and the place a photo was taken are removed.'),
      h('details', {}, h('summary', {}, h('strong', {}, 'Writing under a pen name? What could give you away')),
        h('p', {}, 'Nothing here ever asks for your real name. When a reader app shows your novel as “verified”, it only means the same person runs the story and this profile. It never reveals who you are. A few things can still connect a pen name to you:'),
        h('ul', {},
          h('li', {}, h('strong', {}, 'Your website’s address. '), 'Who owns a web address is often public. Turn on your registrar’s privacy option, or use an address from your web host instead of your own.'),
          h('li', {}, h('strong', {}, 'Your time zone. '), 'Times like “+05:30” hint at your country. Tick “Hide my time zone” above.'),
          h('li', {}, h('strong', {}, 'Photos. '), 'Phones store where a photo was taken. This app removes that from every picture it publishes, but pictures you upload elsewhere may still have it.'),
          h('li', {}, h('strong', {}, 'Your profile. '), '“Where you live” and links to personal accounts are all optional. Leave them out.'),
          h('li', {}, h('strong', {}, 'Sharing between pen names. '), 'Using the same seal, website, links or payment account for two pen names connects them. Keep each pen name in its own workspace, with its own seal.'),
          h('li', {}, h('strong', {}, 'Getting paid. '), 'Readers never see who receives the money, but the payment service must know, by law.'),
          h('li', {}, h('strong', {}, 'Your writing style and posting habits '), 'can be recognised. Nothing can hide those.'),
          h('li', {}, h('strong', {}, 'Planning ahead. '), 'Keep a copy of your seal backup where a trusted person could reach it, and choose a licence for each story, so your stories can be looked after if you can’t.')))),
    h('div', { class: 'sticky-actions' }, saveStatus(), h('span', { style: 'flex:1' }), h('a', { class: 'button plain', href: '#/' }, 'Done')));
}

// ---------- novel ----------

async function viewNovel(slug, tab) {
  const data = await api('GET', `api/novels/${slug}`);
  const proj = data.project;
  const nv = proj.novel;
  saver = async () => {
    if (nv.address) nv.address = nv.address.trim().replace(/\/?$/, '/');
    const saved = await api('PUT', `api/novels/${slug}`, proj);
    proj.retiredIds = saved.retiredIds;
  };
  const tabs = [['chapters', 'Chapters'], ['details', 'About the story'], ['money', 'Selling (optional)'], ['copies', 'Keeping it safe']];
  const body = tab === 'details' ? novelDetails(proj, slug) : tab === 'money' ? novelMoney(proj, slug) : tab === 'copies' ? novelCopies(proj, slug) : novelChapters(proj, data, slug);
  fill($app,
    h('div', { class: 'crumb' }, h('a', { href: '#/' }, '← My novels')),
    h('div', { class: 'page-head' }, h('h1', {}, nv.title), h('a', { class: 'button plain', href: `#/publish` }, 'Publish…')),
    h('nav', { class: 'tabs', 'aria-label': 'Parts of this novel' }, tabs.map(([t, l]) => h('a', { href: `#/novel/${slug}/${t}`, class: t === tab ? 'on' : '', 'aria-current': t === tab ? 'page' : null }, l))),
    body,
    h('div', { class: 'sticky-actions' }, saveStatus()));
}

function statusText(e) {
  if (!e.published) return h('span', { class: 'chip' }, 'Draft');
  if (isFuture(e.published)) return h('span', { class: 'chip accent' }, `⏱ ${fmtDate(e.published)}`);
  return h('span', { class: 'chip ok' }, `Published ${new Date(e.published).toLocaleDateString(undefined, { dateStyle: 'medium' })}`);
}
function accessText(e) {
  if (e.type === 'notice' || e.access !== 'locked') return null;
  if (e.free_on && !isFuture(e.free_on)) return null;
  return h('span', { class: 'chip warn' }, '🔒 Early access');
}
const entryLabel = (e) => (e.type === 'notice' ? 'News' : e.type === 'extra' ? `${e.label || 'Side story'}` : `Chapter ${e.number}`);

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
  const row = (e) => h('li', { class: 'entry-row' },
    h('a', { href: `#/novel/${slug}/entry/${e.id}` }, h('span', { class: 'muted small' }, entryLabel(e)), h('strong', {}, e.title)),
    h('span', { class: 'meta' }, statusText(e), accessText(e), vols.get(e.volume) ? h('span', { class: 'small muted' }, vols.get(e.volume)) : null, h('span', { class: 'small muted' }, data.words[e.id] ? `${data.words[e.id].toLocaleString()} words` : 'empty')));
  return h('div', {},
    h('div', { class: 'actions-row' },
      h('button', { onclick: add('chapter') }, '+ New chapter'),
      h('button', { class: 'plain', onclick: add('extra') }, '+ Side story'),
      h('button', { class: 'plain', onclick: add('notice') }, '+ News for readers')),
    story.length
      ? h('section', { class: 'panel' }, h('h2', {}, 'Story'), h('ul', { class: 'entries' }, story.map(row)))
      : emptyState('✍️', 'No chapters yet', 'Start your first chapter. It stays a private draft until you choose to publish it.', h('button', { onclick: add('chapter') }, 'Write chapter 1')),
    h('section', { class: 'panel' }, h('h2', {}, 'News for readers'), h('p', { class: 'hint' }, 'Announcements like a new schedule, a break, or a thank-you. Readers see them as news, not as chapters.'),
      notices.length ? h('ul', { class: 'entries' }, notices.map(row)) : h('p', { class: 'muted' }, 'No news yet.')));
}

function novelDetails(proj, slug) {
  const nv = proj.novel;
  nv.links = nv.links || []; nv.volumes = nv.volumes || []; nv.credits = nv.credits || [];
  const coverInput = h('input', { type: 'file', accept: 'image/*', onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      await flush();
      await api('POST', `api/novels/${slug}/files`, { kind: 'cover', name: f.name, data: await fileToBase64(f) });
      toast('Cover saved'); route();
    } catch (err) { fail(err); }
  } });
  return h('div', {},
    h('div', { class: 'panel' },
      field('Title', text(nv, 'title', { max: 300, dropEmpty: false })),
      field('Tagline', text(nv, 'subtitle', { max: 300, placeholder: 'optional, one line' })),
      field('Blurb', text(nv, 'summary', { multiline: true, max: 5000, rows: 5, placeholder: 'What readers see first. A few sentences about the story.' })),
      field('Is it finished?', select(nv, 'status', STATUSES))),
    h('div', { class: 'panel' }, h('h2', {}, 'Cover'),
      h('div', { class: 'row' },
        nv.cover ? picture(`api/novels/${slug}/files/${nv.cover}?t=${Date.now()}`, { class: 'shrink cover-preview', alt: '' }) : null,
        h('div', {},
          field(nv.cover ? 'Choose a different cover' : 'Choose a cover picture', coverInput, 'A picture file under 2 MB.'),
          nv.cover ? field('Describe the cover in words', text(nv, 'cover_alt', { multiline: true, max: 1000, rows: 2, placeholder: 'e.g. “A white lighthouse on a dark marsh at night”' }), 'Needed: read aloud to readers who can’t see it.') : null))),
    h('div', { class: 'panel' }, h('h2', {}, 'Who is it for?'),
      field('Age rating', select(nv, 'rating', RATINGS)),
      field('Content warnings', warningsPicker(nv, 'warnings'), 'Tick anything readers might want to know before they start.'),
      field('Genres and tags', commaList(nv, 'tags', 'fantasy, mystery, slow burn'), 'Separate with commas.')),
    rightsPanel(nv),
    h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'More options'), h('span', { class: 'hint' }, ' — web address, language, volumes, links, connected stories, credits')),
      h('h3', {}, 'Connected stories'), h('p', { class: 'hint' }, 'A sequel, an earlier edition, another story in the same world, or the original a fan work is based on.'),
      listEditor(nv.related = nv.related || [], (r, remove) => h('div', { class: 'row' },
        field('It is…', select(r, 'rel', RELATIONS)),
        field('Its web address', text(r, 'url', { type: 'url', placeholder: 'https://…/novel.json' })),
        field('Its title', text(r, 'title', { max: 300, placeholder: 'optional' })), removeBtn(remove)),
      () => ({ rel: 'sequel', url: '' }), '+ Add a connected story'),
      field('Web address', text(nv, 'address', { type: 'url', placeholder: 'https://my-novel.example/' }), isPretend(nv.address)
        ? 'This is a pretend address for trying things out. Before you publish for real, change it to the web address where you will upload your files.'
        : 'Where you will upload your files. Readers follow this address.'),
      h('div', { class: 'row' },
        field('Language', text(nv, 'language', { placeholder: 'en' }), 'A short code: en, hi, es, pt-BR…'),
        field('Writing direction', select(nv, 'direction', [['', 'Automatic'], ['ltr', 'Left to right'], ['rtl', 'Right to left']])),
        field('What is it?', select(nv, 'kind', KINDS))),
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
      h('p', { class: 'hint' }, `Permanent id: ${nv.id}. Made once; it never changes, even if you move your novel.`)));
}

// identity §4: what others may do with the story, in words and as a licence apps understand.
function rightsPanel(nv) {
  nv.license = nv.license || {};
  const year = new Date().getFullYear();
  const who = (ws.author && ws.author.name) || 'Your Name';
  const rightsBox = text(nv, 'rights', { multiline: true, max: 2000, rows: 2, placeholder: `© ${year} ${who}. All rights reserved.` });
  const urlBox = field('Web page with your terms', text(nv.license, 'url', { type: 'url', placeholder: 'https://…' }));
  urlBox.hidden = nv.license.id !== 'custom';
  const pick = select(nv.license, 'id', LICENSES, { onchange: () => {
    urlBox.hidden = nv.license.id !== 'custom';
    if (nv.license.id !== 'custom') delete nv.license.url;
    // Fill in the words to match, unless the author already wrote their own.
    const words = LICENSE_WORDS[nv.license.id];
    const current = (nv.rights || '').trim();
    if (words && (!current || Object.values(LICENSE_WORDS).some((w) => current.endsWith(w)))) {
      nv.rights = rightsBox.value = `© ${year} ${who}. ${words}`;
    }
  } });
  return h('div', { class: 'panel' }, h('h2', {}, 'Your rights'),
    h('p', { class: 'hint' }, 'You keep the copyright to your story. Here you say what readers and others may do with it.'),
    field('What may others do?', pick, 'Reader apps explain your choice to readers in plain words.'),
    urlBox,
    field('In your own words', rightsBox, 'Reader apps show this too.'),
    field('Contact for rights questions', text(nv, 'rights_contact', { placeholder: 'rights@your-name.example or https://…' }), 'Optional. Where people can ask to translate or adapt this story, or report a copy.'));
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
      return h('li', { class: 'entry-row' }, h('a', { href: `#/novel/${slug}/entry/${e.id}` }, h('span', { class: 'muted small' }, entryLabel(e)), h('strong', {}, e.title)),
        h('span', { class: 'meta small' }, buyable ? `Readers can: ${waysText(ways).join(' · ')}` : h('strong', { class: 'bad-text' }, 'Nobody can buy this yet. Give it a price, or add an offer below.')));
    })) : h('p', { class: 'muted' }, 'No early-access chapters. To sell one, open the chapter and choose “Only paying readers for now”.'));
  };
  drawOverview();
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
          h('input', { type: 'checkbox', checked: o.entries.includes(e.id), onchange: (ev) => { o.entries = ev.target.checked ? [...o.entries, e.id] : o.entries.filter((x) => x !== e.id); markDirty(); drawOverview(); } }), `${entryLabel(e)}: ${e.title}`)));
      }
      if (user) markDirty();
      drawOverview();
    };
    const scopeSelect = h('select', { onchange: (e) => drawScope(e.target.value) }, [['all', 'The whole story'], ['volume', 'One volume'], ['entries', 'Chapters I choose']].filter(([v]) => o.type !== 'bundle' || v !== 'all').map(([v, l]) => h('option', { value: v, selected: v === scope ? 'selected' : null }, l)));
    queueMicrotask(() => drawScope(o.type === 'bundle' && scope === 'all' ? 'volume' : scope, o.type === 'bundle' && scope === 'all'));
    if (o.type !== 'wait') o.price = o.price || [{ currency: 'INR' }];
    const [kindName, kindHint] = OFFER_TYPES[o.type] || [o.type, ''];
    return h('div', {},
      h('div', { class: 'row' }, h('div', {}, h('strong', {}, kindName), h('div', { class: 'hint' }, kindHint)), removeBtn(() => { remove(); drawOverview(); })),
      h('div', { class: 'row' },
        field('Name readers see', text(o, 'title', { max: 200, dropEmpty: false, onchange: drawOverview })),
        o.type === 'subscription' ? field('Renews every', select(o, 'period', [['week', 'week'], ['month', 'month'], ['year', 'year']])) : null,
        o.type === 'pass' ? field('Lasts', select(o, 'duration', DURATIONS)) : null,
        o.type === 'wait' ? field('One free chapter every', select(o, 'interval', DURATIONS)) : null),
      o.type !== 'wait' ? field('Price', priceEditor(o.price, drawOverview)) : null,
      o.type !== 'tip' ? field('What does it cover?', h('div', {}, scopeSelect, scopeBox)) : null,
      h('details', {}, h('summary', { class: 'small' }, 'More'),
        field('Description', text(o, 'description', { max: 2000 })),
        o.type === 'subscription' || o.type === 'pass' ? field('Level (tier)', text(o, 'tier', { type: 'number', number: true, placeholder: 'every level', onchange: drawOverview }), 'For several membership levels: a level-2 membership also unlocks level-1 chapters. Leave empty if you only have one.') : null,
        o.type !== 'wait' ? checkbox(o, 'flexible', 'Pay what you want (this price is the minimum)') : null,
        o.type !== 'wait' && o.type !== 'tip' ? checkbox(o, 'giftable', 'Can be given as a gift') : null));
  };
  const addButtons = h('div', { class: 'offer-kinds' }, Object.entries(OFFER_TYPES).map(([type, [name, hint]]) => h('button', { type: 'button', class: 'plain kind', onclick: () => {
    let id = type; for (let i = 2; nv.offers.some((x) => x.id === id); i++) id = `${type}-${i}`;
    const o = { id, type, title: name };
    if (type === 'subscription') { o.period = 'month'; o.title = 'Monthly membership'; }
    if (type === 'pass') { o.duration = 'P1D'; o.title = 'Day pass'; }
    if (type === 'wait') { o.interval = 'PT23H'; o.title = 'Free every 23 hours'; }
    if (type === 'tip') o.flexible = true;
    nv.offers.push(o); markDirty(); drawOffers(); drawOverview();
  } }, h('strong', {}, `+ ${name}`), h('span', { class: 'hint' }, hint))));
  const offersBox = h('div', {});
  const drawOffers = () => fill(offersBox, nv.offers.map((o, i) => h('div', { class: 'item' }, offerForm(o, () => { nv.offers.splice(i, 1); markDirty(); drawOffers(); }))));
  drawOffers();
  const connectPage = text(nv.connect, 'page', { type: 'url', placeholder: 'https://my-novel.example/unlock' });
  const connectToken = text(nv.connect, 'token', { type: 'url', placeholder: 'https://my-novel.example/unlock/token' });
  const needsConnect = (locked.length || nv.offers.length) && !(nv.connect.page && nv.connect.token);
  return h('div', {},
    h('div', { class: 'notice' }, h('strong', {}, 'Optional. '), 'Skip this if your story is free. Here you decide what you’d like to sell; taking real payments needs a payment host and comes later. Reader apps never take money themselves.'),
    h('div', { class: 'panel' }, h('h2', {}, 'Early-access chapters'), overview),
    h('div', { class: 'panel list-edit' }, h('h2', {}, 'Ways to support you'), h('p', { class: 'hint' }, 'Readers see every way to get a locked chapter. Add as many as you like.'), offersBox, h('h3', {}, 'Add one'), addButtons),
    h('details', { class: 'panel', open: needsConnect || null }, h('summary', {}, h('strong', {}, 'Payment host addresses'), needsConnect ? h('span', { class: 'bad-text' }, ' — needed before you can publish locked chapters') : h('span', { class: 'hint' }, ' — from your payment host')),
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
  proj.copies = proj.copies || { allowed: true, bundle: true, mirrors: [], p2p: [] };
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
  const signed = ws.key.has && ws.key.present && !ws.key.example;
  return h('div', {},
    h('div', { class: 'panel' }, h('h2', {}, 'Let readers keep copies'),
      checkbox(c, 'allowed', 'Yes, anyone may keep and share exact copies of the free parts of this story', { keepFalse: true }),
      h('p', {}, 'This helps your story survive: if your website ever disappears, readers, libraries and other sites can still have it. Paid chapters are never copied, and every copy can be checked against your seal, so nobody can change your words and pass them off as yours.'),
      h('p', { class: 'hint' }, 'Good to know: copies can outlive your website. If you take the story down later, reader apps respect that, but copies already shared stay shared, under the terms in “Your rights”.')),
    h('div', { class: 'panel' }, h('h2', {}, 'Your seal'),
      signed ? h('p', {}, '✓ Sealed automatically every time you publish.') : h('p', {}, ws.key.example ? 'Using the practice seal. ' : 'No seal yet. ', h('a', { href: '#/profile' }, 'Set up your seal'), '.')),
    h('div', { class: 'panel' }, h('h2', {}, 'A single file with the whole story'),
      checkbox(c, 'bundle', 'Make a download file (ZIP) of the free parts every time I publish', { keepFalse: true }),
      h('p', { class: 'hint' }, 'One file readers can download to read offline or keep, and that you can use as a backup or to move to a new host.'),
      rep && rep.bundle ? h('p', {}, `Last one made: ${kb(rep.bundle.size)}.`) : null,
      h('button', { class: 'plain', onclick: async () => {
        try {
          const r = await api('POST', `api/novels/${slug}/verify-bundle`, {});
          fill(verifyOut, r.ok ? h('div', { class: 'notice good' }, `✓ The file checks out (${kb(r.size)}, ${r.files.length} files): sealed by you, nothing changed, no paid text inside.`) : h('div', { class: 'notice bad' }, 'Problems: ', r.problems.join('; ')));
        } catch (e) { fill(verifyOut, h('div', { class: 'notice warn' }, e.message.includes('no bundle') ? 'Publish first: there is no file yet.' : e.message)); }
      } }, 'Check it like a reader app would'), verifyOut),
    h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'Advanced: mirrors and peer-to-peer sharing')),
      field('Mirror sites', lineList(c, 'mirrors', 'https://mirror.example/my-novel/novel.json'), 'Other web addresses that keep an exact copy of your files. One per line.'),
      field('Peer-to-peer links', h('div', {}, p2pBox, p2pMsg), 'Links to your download file on a peer-to-peer network, if you share it there.'),
      rep && rep.bundle ? h('p', { class: 'small' }, 'Magnet link for your latest download file: ', h('span', { class: 'mono' }, rep.bundle.magnet)) : null,
      h('p', { class: 'hint' }, 'This app makes the download file, a .torrent file next to it, and its magnet link, but doesn’t connect to any network itself. To share it, open the .torrent file in a torrent program (or add the file to an IPFS program) and leave it running. Each new publish makes a new file with a new link, and that link can’t be written inside the story file itself (the story file is inside the download), so share it on your web page.')));
}

// ---------- chapter editor ----------

async function viewEntry(slug, id) {
  const [data, t] = await Promise.all([api('GET', `api/novels/${slug}`), api('GET', `api/novels/${slug}/texts/${id}`)]);
  const proj = data.project;
  const e = proj.entries.find((x) => x.id === id);
  if (!e) throw new Error('That chapter doesn’t exist any more.');
  const isNotice = e.type === 'notice';
  e.notes = e.notes || [];
  e.pending = e.pending || {};
  const wasReleased = Boolean(e.released); // readers already have a version of it

  let textDirty = false;
  saver = async () => {
    const sendText = textDirty;
    textDirty = false;
    await api('PUT', `api/novels/${slug}`, proj);
    if (sendText) await api('PUT', `api/novels/${slug}/texts/${id}`, { text: area.value }).catch((err) => { textDirty = true; throw err; });
  };

  const titleBox = text(e, 'title', { max: 300, dropEmpty: false, class: 'title-input', placeholder: isNotice ? 'Headline' : 'Chapter title', onchange: () => { heading.textContent = e.title || ''; } });
  titleBox.setAttribute('aria-label', isNotice ? 'Headline' : 'Chapter title');
  const heading = h('span', {}, e.title);
  const area = h('textarea', { class: 'story', spellcheck: 'true', 'aria-label': isNotice ? 'News text' : 'Chapter text', placeholder: 'Start writing here…' }, t.text);
  const preview = h('div', { class: 'preview', lang: proj.novel.language || 'en', dir: proj.novel.direction || 'auto' });
  const problems = h('div', {});
  const stats = h('span', { class: 'small muted' });
  const refresh = () => {
    const src = area.value;
    preview.innerHTML = md.render(md.parse(src)); // escapes everything; pictures only through <img>
    for (const img of preview.querySelectorAll('img')) {
      const s = img.getAttribute('src');
      if (md.isRelativeLink(s) && /^images\//.test(s)) setSrc(img, `api/novels/${slug}/files/${s}`);
      else img.removeAttribute('src');
    }
    if (!src.trim()) preview.append(h('p', { class: 'placeholder' }, 'Your words will appear here, as readers will see them.'));
    const st = md.stats(src);
    stats.textContent = `${st.words.toLocaleString()} words · about ${Math.max(1, Math.round(st.words / 230))} min read`;
    const lint = md.lint(src);
    fill(problems, lint.length
      ? h('div', { class: 'panel' }, h('h3', {}, 'Things to look at'), h('ul', { class: 'problems' }, lint.map((p) => h('li', { class: p.level }, p.line ? h('span', { class: 'where' }, `Line ${p.line}: `) : null, p.message))))
      : h('p', { class: 'small ok-text' }, '✓ No problems spotted in the text.'));
  };
  area.addEventListener('input', () => { textDirty = true; markDirty(); clearTimeout(area._t); area._t = setTimeout(refresh, 150); });

  // Toolbar: wrap the selection, or insert at the cursor.
  const wrap = (marker) => () => {
    const { selectionStart: a, selectionEnd: b, value: v } = area;
    area.setRangeText(marker + v.slice(a, b) + marker, a, b, 'select');
    area.focus(); area.dispatchEvent(new Event('input'));
  };
  const insertLine = (line) => () => {
    const { selectionStart: a, value: v } = area;
    const before = v.slice(0, a);
    const pre = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    area.setRangeText(`${pre}${line}\n\n`, a, a, 'end');
    area.focus(); area.dispatchEvent(new Event('input'));
  };
  const prefixLines = (prefix) => () => {
    let { selectionStart: a, selectionEnd: b, value: v } = area;
    a = v.lastIndexOf('\n', a - 1) + 1;
    area.setRangeText(v.slice(a, b).split('\n').map((l) => prefix + l).join('\n'), a, b, 'select');
    area.focus(); area.dispatchEvent(new Event('input'));
  };
  const picDesc = h('input', { type: 'text', placeholder: 'e.g. “A hand-drawn map of the river with four bridges”' });
  const picFile = h('input', { type: 'file', accept: 'image/*' });
  const picBox = h('div', { class: 'panel', hidden: true },
    h('h3', {}, 'Add a picture'), field('Picture', picFile, 'A picture file under 2 MB.'), field('Describe it in words', picDesc, 'Needed: read aloud to readers who can’t see it.'),
    h('div', { class: 'row' }, h('button', { class: 'shrink', onclick: async () => {
      const f = picFile.files[0];
      if (!f) return toast('Choose a picture first');
      if (!picDesc.value.trim()) { picDesc.focus(); return toast('Please describe the picture in a few words'); }
      try {
        const r = await api('POST', `api/novels/${slug}/files`, { kind: 'image', name: f.name, data: await fileToBase64(f) });
        insertLine(`![${picDesc.value.trim().replace(/[\[\]]/g, '')}](${r.name})`)();
        picBox.hidden = true; picDesc.value = ''; picFile.value = '';
      } catch (err) { fail(err); }
    } }, 'Add to the text'), h('button', { class: 'plain shrink', onclick: () => { picBox.hidden = true; } }, 'Cancel')));
  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
    h('button', { type: 'button', title: 'Bold', 'aria-label': 'Bold', onclick: wrap('**') }, h('b', {}, 'B')),
    h('button', { type: 'button', title: 'Italic', 'aria-label': 'Italic', onclick: wrap('*') }, h('i', {}, 'I')),
    h('button', { type: 'button', title: 'Underline', 'aria-label': 'Underline', onclick: wrap('++') }, h('u', {}, 'U')),
    h('span', { class: 'sep', 'aria-hidden': 'true' }),
    h('button', { type: 'button', onclick: prefixLines('# ') }, 'Heading'),
    h('button', { type: 'button', onclick: insertLine('* * *') }, 'Scene break'),
    h('button', { type: 'button', title: 'For letters, signs, messages, status windows', onclick: prefixLines('> ') }, 'Letter or message'),
    isNotice ? null : h('button', { type: 'button', onclick: () => { picBox.hidden = false; picFile.focus(); } }, 'Picture'));

  // When can readers read it?
  const releaseBox = h('div', {});
  const drawRelease = () => {
    const mode = !e.published ? 'draft' : isFuture(e.published) ? 'later' : 'now';
    const when = h('input', { type: 'datetime-local', 'aria-label': 'Date and time', value: toLocalInput(e.published), oninput: (ev) => { if (ev.target.value) { e.published = fromLocalInput(ev.target.value); markDirty(); } } });
    fill(releaseBox,
      radio('rel', mode === 'draft', 'Not yet', () => { e.published = null; markDirty(); drawRelease(); }, 'Keep it as a draft. Drafts are never published.'),
      radio('rel', mode === 'now', mode === 'now' && e.published ? `Published (${fmtDate(e.published)})` : 'Now', () => { e.published = nowLocal(); markDirty(); drawRelease(); }, 'Readers get it the next time you publish.'),
      radio('rel', mode === 'later', 'Later, on a date I choose', () => { const d = new Date(Date.now() + 864e5); d.setHours(18, 0, 0, 0); e.published = fromLocalInput(toLocalInput(d.toISOString())); markDirty(); drawRelease(); }, 'The text stays private until then.'),
      mode !== 'draft' ? h('div', { class: 'indent' }, field(mode === 'later' ? 'Goes out on' : 'Published on', when, `Your time zone (UTC${offsetText()}).${mode === 'later' ? ' Remember to publish again after this time.' : ''}`)) : null);
  };

  // Who can read it?
  const accessBox = h('div', {});
  const waysOut = h('div', { class: 'small' });
  const drawWays = () => {
    if (e.access !== 'locked') return fill(waysOut);
    const { ways, buyable } = waysFor(proj, e);
    fill(waysOut, buyable ? h('p', {}, h('strong', {}, 'Readers can: '), waysText(ways).join(' · ')) : h('p', { class: 'bad-text' }, 'Nobody can buy it yet. Give it a price here, or add a membership or other offer under “Selling”.'));
  };
  const drawAccess = () => {
    if (isNotice) return;
    const locked = e.access === 'locked';
    e.price = e.price || [];
    fill(accessBox,
      radio('acc', !locked, 'Everyone, for free', () => { e.access = 'free'; markDirty(); drawAccess(); }),
      radio('acc', locked, 'Only paying readers for now (early access)', () => { e.access = 'locked'; markDirty(); drawAccess(); }, 'Readers who pay (or wait) read it first. It can become free for everyone later.'),
      locked ? h('div', { class: 'indent' },
        field('Price to buy just this chapter', priceEditor(e.price, drawWays), 'Optional if a membership or other offer covers it.'),
        field('Free for everyone from', h('input', { type: 'datetime-local', value: toLocalInput(e.free_on), oninput: (ev) => { if (ev.target.value) e.free_on = fromLocalInput(ev.target.value); else delete e.free_on; markDirty(); drawWays(); } }), 'Optional. When early access ends, it becomes free automatically next time you publish.'),
        h('details', {}, h('summary', { class: 'small' }, 'Membership level'), field('Lowest membership level that unlocks it', text(e, 'tier', { type: 'number', number: true, placeholder: '1', onchange: drawWays }), 'Only matters if you sell more than one membership level.')),
        waysOut) : null);
    drawWays();
  };

  const vols = proj.novel.volumes || [];
  const settings = h('div', {},
    h('div', { class: 'panel' }, h('h2', {}, 'When can readers read it?'), releaseBox),
    isNotice ? null : h('div', { class: 'panel' }, h('h2', {}, 'Who can read it?'), accessBox),
    wasReleased ? h('div', { class: 'panel' }, h('h2', {}, 'Changing something readers already have?'),
      h('p', { class: 'hint' }, `Readers get the new text next time you publish. ${e.released.revision ? `This is version ${e.released.revision.number}.` : ''}`),
      field('What did you change? (optional)', text(e.pending, 'note', { max: 500, placeholder: 'Fixed a few typos' })),
      checkbox(e.pending, 'major', 'This changes the story — tell readers it was revised. Leave unticked for typos and small fixes.')) : null,
    h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'More options'), h('span', { class: 'hint' }, isNotice ? ' — notes' : ' — teaser, number, volume, warnings, author’s notes')),
      isNotice ? null : field('Teaser or “previously on…”', text(e, 'summary', { multiline: true, max: 1000, rows: 2, placeholder: 'e.g. “Wren follows the dotted bridge, and the fox finally speaks.”' }), 'Optional. One or two lines readers see before they open it. Plain text, and keep it spoiler-free.'),
      isNotice ? null : h('div', { class: 'row' },
        field('Number', text(e, 'number', { type: 'number', number: true }), 'Its place in the story. 3.5 puts it between 3 and 4.'),
        e.type === 'extra' ? field('Shown as', text(e, 'label', { max: 50, placeholder: 'Side Story' }), 'Instead of “Chapter”.') : null,
        vols.length ? field('Volume', select(e, 'volume', [['', 'None'], ...vols.map((v) => [v.id, v.title])])) : null),
      isNotice ? null : field('Extra content warnings for this chapter', warningsPicker(e, 'warnings')),
      ['before', 'after'].map((pos) => {
        let n = e.notes.find((x) => x.position === pos);
        const box = h('textarea', { rows: 2, placeholder: pos === 'before' ? 'Shown before the chapter' : 'e.g. “Thanks for reading! Come and chat in my [reader community](https://…)”', oninput: (ev) => {
          if (!n) { n = { position: pos, text: '' }; e.notes.push(n); }
          n.text = ev.target.value; markDirty();
        } }, n ? n.text : '');
        return field(pos === 'before' ? 'Author’s note before' : 'Author’s note after', box, 'Links work here (https:// only).');
      }),
      h('p', { class: 'hint' }, `Permanent id: ${e.id}. Reader apps remember each reader’s place by it; it never changes.`)));

  const del = async () => {
    const msg = wasReleased ? `Delete “${e.title}”? Readers have it already: it disappears for them next time you publish.` : `Delete “${e.title}” and its text?`;
    if (!confirm(msg)) return;
    try {
      proj.entries = proj.entries.filter((x) => x.id !== e.id);
      clearTimeout(saveTimer); dirty = false;
      await api('PUT', `api/novels/${slug}`, proj);
      location.hash = `#/novel/${slug}`;
    } catch (err) { fail(err); }
  };

  // Phones and tablets: one pane at a time, switched with "Write" / "Preview".
  const page = h('div', { class: 'editor-page' });
  const tabWrite = h('button', { type: 'button', role: 'tab', 'aria-selected': 'true', onclick: () => showPane(false) }, 'Write');
  const tabPreview = h('button', { type: 'button', role: 'tab', 'aria-selected': 'false', onclick: () => showPane(true) }, 'Preview');
  const showPane = (preview) => {
    page.classList.toggle('show-preview', preview);
    tabWrite.setAttribute('aria-selected', String(!preview));
    tabPreview.setAttribute('aria-selected', String(preview));
  };
  fill(page,
    h('section', { class: 'write-area', 'aria-label': 'Write' },
      h('div', { class: 'paper' }, toolbar, area),
      h('p', { class: 'hint' }, 'Leave a blank line between paragraphs. No need to repeat the title at the top.'),
      picBox),
    h('section', { class: 'preview-area', 'aria-label': 'Preview' },
      h('div', { class: 'paper' }, h('div', { class: 'preview-head' }, h('span', { class: 'small muted' }, 'How readers will see it'), stats), preview)),
    h('aside', { class: 'settings-area', 'aria-label': 'Chapter settings' }, problems, settings));

  fill($app,
    h('div', { class: 'crumb' }, h('a', { href: `#/novel/${slug}` }, `← ${proj.novel.title}`)),
    h('h1', { class: 'sr-only' }, entryLabel(e), ': ', heading),
    h('div', { class: 'small muted' }, isNotice ? 'News for readers' : entryLabel(e)),
    titleBox,
    h('div', { class: 'pane-tabs', role: 'tablist', 'aria-label': 'Write or preview' }, tabWrite, tabPreview),
    page,
    h('div', { class: 'sticky-actions' }, saveStatus(), h('span', { style: 'flex:1' }), h('a', { class: 'button plain', href: `#/novel/${slug}` }, 'Back to chapters'), h('button', { class: 'danger', onclick: del }, 'Delete')));
  drawRelease();
  drawAccess();
  refresh();
  if (!t.text && /^(Chapter \d+|News|Side story)$/.test(e.title)) { titleBox.focus(); titleBox.select(); }
}

// ---------- publish ----------

function fixLink(p) {
  if (p.where === 'Profile') return '#/profile';
  if (!p.slug) return null;
  if (p.entry) return `#/novel/${p.slug}/entry/${p.entry}`;
  if (/connect|offer|price|locked/i.test(p.message)) return `#/novel/${p.slug}/money`;
  if (/seal/i.test(p.message)) return '#/profile';
  return `#/novel/${p.slug}/details`;
}

// Published files, grouped by web address: { "novel.example": [{ name, size }] }
function groupFiles(files) {
  const groups = new Map();
  for (const f of files || []) {
    const i = f.path.indexOf('/');
    const host = f.path.slice(0, i);
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push({ name: f.path.slice(i + 1), size: f.size });
  }
  return groups;
}

function viewPublish() {
  const out = h('div', { 'aria-live': 'polite' });
  const problemList = (list) => h('ul', { class: 'problems' }, list.map((p) => {
    const link = fixLink(p);
    return h('li', { class: p.level }, h('span', { class: 'where' }, `${p.where}: `), p.message, link ? h('span', {}, ' ', h('a', { href: link }, 'Fix this')) : null);
  }));
  const download = async () => {
    if (!window.osaLocal) return h('a', { href: 'api/export.zip', download: 'my-published-files.zip' }).click();
    const r = await window.osaLocal.request('GET', 'api/export.zip');
    if (!r.file) return toast((r.json && r.json.error) || 'Publish first.');
    const url = URL.createObjectURL(new Blob([r.file.bytes], { type: 'application/zip' }));
    h('a', { href: url, download: 'my-published-files.zip' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  // The web version previews from memory; the local version from its pretend web host.
  const previewLink = (rep) => window.osaLocal
    ? h('button', { class: 'plain shrink', onclick: () => { const u = window.osaLocal.preview(rep.folder); if (u) window.open(u, '_blank', 'noopener'); } }, `Preview “${rep.title}”`)
    : h('a', { class: 'button plain shrink', href: `sites/${rep.folder}`, target: '_blank', rel: 'noopener' }, `Preview “${rep.title}”`);
  const show = (r, published) => {
    lastResult = r;
    const errors = r.problems.filter((p) => p.level === 'error');
    const warnings = r.problems.filter((p) => p.level === 'warning');
    const notes = r.problems.filter((p) => p.level === 'note');
    const groups = groupFiles(r.files);
    const total = (r.files || []).reduce((n, f) => n + f.size, 0);
    const chapters = r.reports.reduce((n, rep) => n + rep.released, 0);
    const allSealed = r.reports.every((x) => x.signed);
    fill(out,
      published && r.written
        ? h('section', { class: 'success' },
          h('h2', {}, h('span', { class: 'badge-ok', 'aria-hidden': 'true' }, '✓'), 'Your files are ready'),
          h('p', {}, isWeb()
            ? 'Everything readers need is in one ZIP file. Nothing is online yet.'
            : 'Everything readers need is in one folder on this computer. Nothing is online yet.'),
          h('div', { class: 'stats' },
            h('div', { class: 'stat' }, h('strong', {}, String(r.reports.length)), h('span', {}, r.reports.length === 1 ? 'novel' : 'novels')),
            h('div', { class: 'stat' }, h('strong', {}, String(chapters)), h('span', {}, 'chapters and news')),
            h('div', { class: 'stat' }, h('strong', {}, String((r.files || []).length)), h('span', {}, `files · ${kb(total)}`)),
            h('div', { class: 'stat' }, h('strong', {}, allSealed ? '✓' : '—'), h('span', {}, allSealed ? 'sealed by you' : 'not sealed'))),
          h('div', { class: 'row' },
            isWeb()
              ? h('button', { class: 'big shrink', onclick: download }, 'Download my files (ZIP)')
              : h('button', { class: 'big shrink', onclick: () => api('POST', 'api/open-export', {}).catch(fail) }, 'Show my files'),
            ...r.reports.filter((rep) => rep.folder).map(previewLink)))
        : errors.length
          ? h('div', { class: 'notice bad' }, h('strong', {}, errors.length === 1 ? 'One thing to fix first' : `${errors.length} things to fix first`), ' — click “Fix this” next to each one, then come back.')
          : h('div', { class: 'notice good' }, '✓ No problems found. ', published ? '' : 'You’re ready to publish.'),
      errors.length ? h('section', { class: 'panel' }, h('h2', {}, 'Must fix'), problemList(errors)) : null,
      warnings.length ? h('section', { class: 'panel' }, h('h2', {}, 'Worth a look'), h('p', { class: 'hint' }, 'These won’t stop you publishing.'), problemList(warnings)) : null,
      published && r.written ? h('section', { class: 'panel' }, h('h2', {}, 'To put it online'),
        h('ol', { class: 'steps-list' },
          h('li', {}, isWeb() ? 'Unzip the file. Inside there is one folder per web address (your novel’s and your profile’s).' : 'Inside the folder there is one folder per web address (your novel’s and your profile’s).'),
          h('li', {}, 'Upload the contents of each one to that web address, using your web host’s upload page.'),
          h('li', {}, 'Upload in this order: first the chapters, news and pictures, then everything else, and last of all the two story files (novel.json and novel.json.sig). That way a reader checking in the middle never finds a chapter that isn’t there yet.'),
          h('li', {}, 'Ask your host to allow other sites to read your files (the setting is called “CORS”, value “*”), so web reader apps can load them.'),
          h('li', {}, 'Never upload your seal backup or this app’s workspace: only these files.'))) : null,
      published && r.written && groups.size ? h('section', { class: 'panel' }, h('h2', {}, 'What’s inside'),
        h('div', { class: 'file-groups' }, [...groups].map(([host, list]) => h('details', { class: 'file-group' },
          h('summary', {}, h('strong', {}, host), h('span', { class: 'hint' }, ` — ${list.length} files, ${kb(list.reduce((n, f) => n + f.size, 0))}`)),
          h('ul', {}, list.map((f) => h('li', {}, h('span', { class: 'mono' }, f.name), h('span', { class: 'muted' }, kb(f.size))))))))) : null,
      notes.length ? h('section', { class: 'panel' }, h('h2', {}, 'Good to know'), problemList(notes)) : null,
      r.fullCheck ? null : h('p', { class: 'hint' }, isWeb()
        ? 'The web version runs the basic checks. The full Open Serial check runs in the version on your computer.'
        : 'Only the basic checks ran (the full Open Serial checker wasn’t found next to this app).'),
      ...r.reports.map((rep) => h('section', { class: 'panel' },
        h('h2', {}, rep.title),
        h('div', { class: 'chips' },
          h('span', { class: 'chip ok' }, `${rep.released} published`),
          rep.scheduled.length ? h('span', { class: 'chip accent' }, `${rep.scheduled.length} coming up`) : null,
          rep.drafts ? h('span', { class: 'chip' }, `${rep.drafts} draft${rep.drafts === 1 ? '' : 's'} (private)`) : null,
          h('span', { class: `chip ${rep.signed ? 'ok' : 'warn'}` }, rep.signed ? 'Sealed ✓' : 'Not sealed')),
        rep.nextChange ? h('p', {}, h('strong', {}, 'Next: '), `something is due on ${fmtDate(rep.nextChange)}. Websites can’t do that on their own: come back after that time, press “Publish” again and upload${isWeb() ? '' : ' (or set it up to happen automatically; see the README)'}.`) : null)));
  };
  const run = (kind) => async () => {
    await flush();
    fill(out, h('p', { class: 'muted' }, kind === 'check' ? 'Checking…' : 'Getting your files ready…'));
    try { show(await api('POST', `api/${kind}`, {}), kind === 'export'); await loadWs(); } catch (e) { fill(out, h('div', { class: 'notice bad' }, e.message)); }
  };
  fill($app,
    h('div', { class: 'page-head' }, h('h1', {}, 'Publish')),
    h('section', { class: 'panel' },
      h('p', { class: 'lead' }, isWeb() ? 'Publishing makes one ZIP file with everything readers need, ready to upload to your website.' : 'Publishing makes a folder with everything readers need, ready to upload to your website.'),
      h('p', { class: 'muted' }, 'Only what is ready goes in. Drafts, chapters coming later and paid chapters stay private. Your seal is added for you.'),
      h('div', { class: 'row' }, h('button', { class: 'big shrink', onclick: run('export') }, 'Publish'), h('button', { class: 'plain shrink', onclick: run('check') }, 'Just check for problems'))),
    out);
}

route();
