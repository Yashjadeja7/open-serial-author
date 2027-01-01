'use strict';
// The home screen: back into the chapter you were writing, your novels as covers, and your writing days.
// And the start screen for someone with an empty desk. Every part comes from what is on the desk.
/* global guidePanel, isOnline, canGoOnline, keepSafeLine, account, signedIn, whenText, announceNovels, tellBridges, h, fill, api, fail, toast, route, ws, isWeb, icon, coverOf, applyTone, field, modal, plural, writingPanel, liveCovers, exampleRow, downloadFile, Plan, $app */

const kindLabel = (e) => (e.type === 'notice' ? 'News' : e.type === 'extra' ? e.label || 'Side story' : `Chapter ${e.number}`);

function emptyState(art, title, text, action) {
  return h('div', { class: 'empty' }, icon(art), h('h3', {}, title), text ? h('p', {}, text) : null, action || null);
}

// From a title to an open first chapter, in one go.
async function startNovel(box, layout) {
  const title = box.value.trim();
  if (!title) { box.focus(); return toast('Type a title first. Any title will do for now.'); }
  try {
    const p = await api('POST', 'api/novels', { title, layout });
    const e = await api('POST', `api/novels/${p.slug}/entries`, { type: 'chapter' });
    location.hash = `#/novel/${p.slug}/entry/${e.id}`;
  } catch (err) { fail(err); }
}
function titleForm() {
  const box = h('input', { type: 'text', maxlength: 300, autocomplete: 'off', 'aria-label': 'Title of your new novel', placeholder: 'What’s it called?' });
  let layout; // 'strip': a comic to scroll through (comic.js)
  const kinds = h('div', { class: 'segmented', role: 'group', 'aria-label': 'What are you making?' }, [[undefined, 'pen', 'Story'], ['strip', 'picture', 'Comic']].map(([v, pic, label]) => h('button', { type: 'button', 'aria-pressed': String(v === layout), onclick: (e) => { layout = v; for (const b of kinds.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); box.focus(); } }, icon(pic), label)));
  const form = h('form', { class: 'title-form', onsubmit: (e) => { e.preventDefault(); startNovel(box, layout); } }, box, h('button', { type: 'submit' }, 'Create'));
  return { box, form, kinds };
}
function newNovel() {
  const { box, form, kinds } = titleForm();
  const row = h('div', { class: 'cover-ideas', 'aria-hidden': 'true' });
  const dlg = modal('New novel', h('div', {}, kinds, form, row, h('p', { class: 'small muted' }, 'Already written some of it? ', h('a', { href: '#/import', onclick: () => dlg.close() }, 'Import a manuscript'))));
  form.addEventListener('submit', () => box.value.trim() && dlg.close());
  liveCovers(row, box, ws.novels.length ? ws.novels.map((n) => n.title) : ['Untitled']);
  box.focus();
}

// ---------- an empty desk ----------

async function viewStart() {
  const { examples } = ws.exists ? { examples: [] } : await api('GET', 'api/examples');
  const { box, form, kinds } = titleForm();
  const row = h('div', { class: 'cover-ideas', 'aria-hidden': 'true' });
  const titles = examples.flatMap((x) => x.novels);
  fill($app, h('div', { class: 'start' },
    h('h1', {}, 'What’s your story called?'),
    kinds, form,
    h('p', { class: 'muted' }, 'You can change it later. Already written some of it? ', h('a', { href: '#/import' }, 'Import a manuscript')),
    row,
    examples.length ? h('section', {}, h('h2', {}, 'Or snoop around someone else’s desk'), exampleRow(examples)) : null));
  liveCovers(row, box, titles.length ? titles : ['Untitled']);
  if (matchMedia('(pointer: fine)').matches) box.focus();
}

// ---------- home ----------

// Straight back to the sentence you stopped at.
function keepWriting(last) {
  const n = ws.novels.find((x) => x.slug === last.slug);
  const cover = coverOf(n);
  const el = h('a', { class: 'keep tone', href: `#/novel/${last.slug}/entry/${last.id}` },
    cover,
    h('span', { class: 'keep-text' },
      h('span', { class: 'keep-where' }, last.title === kindLabel(last) ? last.title : `${n.title}, ${kindLabel(last)}`),
      h('strong', {}, last.title === kindLabel(last) ? n.title : last.title),
      last.tail ? h('q', { class: 'keep-tail' }, last.tail) : null,
      h('span', { class: 'button' }, icon(n.comic ? 'picture' : 'pen'), n.comic ? 'Open the chapter' : last.words ? 'Keep writing' : 'Start writing')));
  return applyTone(el, cover, `${n.slug}/${n.cover || n.title}`);
}

function shelfLine(n) {
  const { released, scheduled, draft, ready } = n.counts;
  if (!released && !scheduled && !ready) return draft ? `${plural(draft, 'draft')}, only you can see ${draft === 1 ? 'it' : 'them'}` : 'Empty so far';
  const online = isOnline(n.slug) || canGoOnline(); // without an account the desk makes files; whether they were uploaded it can't know
  return [released ? `${released} ${online ? 'online' : 'published'}` : null, ready ? `${ready} ready${online ? ', not online yet' : ' to publish'}` : null, scheduled ? `${scheduled} on the way` : null, draft ? plural(draft, 'draft') : null].filter(Boolean).join(' · ');
}
const novelTile = (n) => h('a', { class: 'book', href: `#/novel/${n.slug}` }, coverOf(n), h('strong', {}, n.title), h('span', { class: 'small muted' }, shelfLine(n)));

async function resetDesk() {
  const example = Boolean(ws.key.example);
  if (!example && !confirm('Clear this desk? Every novel, draft and older version on it is deleted from this browser. This can’t be undone. Download a copy first if you’re not sure.')) return;
  try { await api('POST', 'api/reset', example ? { example: true } : {}); location.hash = '#/new'; route(); } catch (e) { fail(e); }
}
const restoreNovel = async (n) => { try { await api('POST', `api/novels/${n.slug}/restore`); toast(`“${n.title}” is back.`); route(); } catch (e) { fail(e); } };

async function viewHome() {
  if (!ws.exists) return viewStart();
  announceNovels().catch(() => {}); // novels that wait for their files to be online (clubs.js)
  tellBridges().catch(() => {}); // the same for Mastodon (bridge.js)
  const example = ws.key.example;
  fill($app,
    example ? h('div', { class: 'notice slim' }, h('span', {}, `This is ${(ws.author || {}).name || 'an example'}’s desk. Try anything: nothing here goes online.`), isWeb() ? h('button', { class: 'plain', onclick: resetDesk }, 'Start my own') : null) : keepSafeLine(),
    ws.last ? keepWriting(ws.last) : null,
    guidePanel(),
    h('div', { class: 'page-head' }, h('h1', {}, 'My novels'), ws.novels.length ? h('button', { class: 'plain', onclick: newNovel }, icon('plus'), 'New novel') : null),
    ws.novels.length
      ? h('div', { class: 'shelf' }, ws.novels.map(novelTile))
      : emptyState('feather', 'What’s your first one called?', '', h('div', { class: 'narrow' }, titleForm().form, h('p', { class: 'small muted' }, 'Already written some of it? ', h('a', { href: '#/import' }, 'Import a manuscript')))),
    (ws.bin || []).length ? h('details', { class: 'bin' }, h('summary', {}, plural(ws.bin.length, 'deleted novel')), h('ul', { class: 'plain-list' }, ws.bin.map((n) => h('li', {}, h('span', {}, n.title, h('span', { class: 'small muted' }, `, deleted ${whenText(n.deleted)}`)), h('button', { type: 'button', class: 'link-button', onclick: () => restoreNovel(n) }, 'Put it back'))))) : null,
    ws.novels.length && !example ? writingPanel() : null,
    isWeb() && !example && !account().available ? h('p', { class: 'small muted keep-note' }, 'Your desk is kept in this browser only. ', h('button', { type: 'button', class: 'link-button', onclick: saveDeskCopy }, 'Download a copy')) : null);
}

// ---------- a copy of the whole desk ----------

async function saveDeskCopy() {
  try { const name = await downloadFile('api/desk-copy', 'writing-desk.zip'); toast(`Saved ${name}. Keep it somewhere safe.`); } catch (e) { fail(e); }
}
// The ZIP goes as it is, not as text: with a comic in it, it can be hundreds of megabytes.
async function sendDeskCopy(file, choices = {}) {
  if (file.size > 2 * 1024 ** 3) throw new Error('That file is too big (2 GB at most).');
  if (window.osaLocal) return api('POST', 'api/desk-copy', { bytes: new Uint8Array(await file.arrayBuffer()), choices });
  const res = await fetch(`api/desk-copy?choices=${encodeURIComponent(JSON.stringify(choices))}`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status})`);
  return data;
}
async function bringBack(file) {
  const r = await sendDeskCopy(file);
  const names = (list) => list.map((t) => `“${t}”`).join(', ');
  const said = [r.added.length ? `Brought back ${names(r.added)}.` : null, (r.replaced || []).length ? `Took the copy’s version of ${names(r.replaced)}. The one from before is in its History.` : null].filter(Boolean).join(' ');
  if (!(r.differ || []).length) { toast(said || 'Everything in that copy is already here.'); return route(); }
  // The same novel in both, but not the same words: the author decides.
  const choices = {};
  const size = (x) => `${plural(x.chapters, 'chapter')}, ${plural(x.words, 'word')}`;
  const dlg = modal('Two versions', [
    said ? h('p', {}, said) : null,
    r.differ.map((d) => { choices[d.slug] = 'both'; return h('fieldset', { class: 'ask' }, h('legend', {}, h('strong', {}, d.title)),
      h('p', { class: 'muted' }, `On this desk: ${size(d.here)}. In the copy: ${size(d.copy)}.`),
      [['both', 'Keep both, side by side'], ['copy', 'Use the one in the copy'], ['here', 'Keep the one here']].map(([v, l]) => h('label', { class: 'check' }, h('input', { type: 'radio', name: `copy-${d.slug}`, checked: v === 'both', onchange: () => { choices[d.slug] = v; } }), l))); })],
  [h('button', { type: 'button', onclick: async () => {
    dlg.close();
    const wanted = Object.fromEntries(Object.entries(choices).filter(([, v]) => v !== 'here'));
    if (!Object.keys(wanted).length) { toast('Nothing was changed.'); return route(); }
    try { await sendDeskCopy(file, wanted); toast('Done.'); route(); } catch (e) { fail(e); }
  } }, 'Go ahead')]);
}
function deskCopyPanel() {
  const pick = h('input', { type: 'file', accept: '.zip,application/zip', class: 'sr-only', id: 'desk-copy', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    e.target.value = '';
    try { await bringBack(f); } catch (err) { fail(err); }
  } });
  return h('section', { class: 'panel' }, h('h2', {}, 'A copy of everything'),
    h('p', { class: 'muted' }, signedIn() ? 'Every novel, draft and older version, in one file for yourself.' : isWeb() ? 'Your desk lives in this browser. Download a copy to keep it safe, or to carry on in another browser or on your computer.' : `Your desk is the folder ${ws.dir}. You can also keep a copy of it, or carry on from one in another place.`),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'plain shrink', onclick: saveDeskCopy }, icon('download'), 'Download a copy'), h('label', { class: 'button plain shrink', for: 'desk-copy' }, icon('upload'), 'Bring one back'), pick),
    h('p', { class: 'hint' }, 'Your seal isn’t in it. That has its own copy, above.'),
    isWeb() && !signedIn() ? h('button', { type: 'button', class: 'link-button danger-text', onclick: resetDesk }, 'Clear this desk') : null);
}
