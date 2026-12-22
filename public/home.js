'use strict';
// The home screen: back into the chapter you were writing, your novels as covers, and your writing days.
// And the start screen for someone with an empty desk. Every part comes from what is on the desk.
/* global announceNovels, h, fill, api, fail, toast, route, ws, isWeb, icon, coverOf, applyTone, field, modal, plural, writingPanel, liveCovers, exampleRow, downloadFile, fileToBase64, Plan, $app */

const kindLabel = (e) => (e.type === 'notice' ? 'News' : e.type === 'extra' ? e.label || 'Side story' : `Chapter ${e.number}`);

function emptyState(art, title, text, action) {
  return h('div', { class: 'empty' }, icon(art), h('h3', {}, title), text ? h('p', {}, text) : null, action || null);
}

// From a title to an open first chapter, in one go.
async function startNovel(box) {
  const title = box.value.trim();
  if (!title) { box.focus(); return toast('Type a title first. Any title will do for now.'); }
  try {
    const p = await api('POST', 'api/novels', { title });
    const e = await api('POST', `api/novels/${p.slug}/entries`, { type: 'chapter' });
    location.hash = `#/novel/${p.slug}/entry/${e.id}`;
  } catch (err) { fail(err); }
}
function titleForm() {
  const box = h('input', { type: 'text', maxlength: 300, autocomplete: 'off', 'aria-label': 'Title of your new novel', placeholder: 'What’s it called?' });
  const form = h('form', { class: 'title-form', onsubmit: (e) => { e.preventDefault(); startNovel(box); } }, box, h('button', { type: 'submit' }, 'Create'));
  return { box, form };
}
function newNovel() {
  const { box, form } = titleForm();
  const row = h('div', { class: 'cover-ideas', 'aria-hidden': 'true' });
  const dlg = modal('New novel', h('div', {}, form, row, h('p', { class: 'small muted' }, 'Already written some of it? ', h('a', { href: '#/import', onclick: () => dlg.close() }, 'Import a manuscript'))));
  form.addEventListener('submit', () => box.value.trim() && dlg.close());
  liveCovers(row, box, ws.novels.length ? ws.novels.map((n) => n.title) : ['Untitled']);
  box.focus();
}

// ---------- an empty desk ----------

async function viewStart() {
  const { examples } = ws.exists ? { examples: [] } : await api('GET', 'api/examples');
  const { box, form } = titleForm();
  const row = h('div', { class: 'cover-ideas', 'aria-hidden': 'true' });
  const titles = examples.flatMap((x) => x.novels);
  fill($app, h('div', { class: 'start' },
    h('h1', {}, 'What’s your story called?'),
    form,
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
      h('span', { class: 'button' }, icon('pen'), last.words ? 'Keep writing' : 'Start writing')));
  return applyTone(el, cover, `${n.slug}/${n.cover || n.title}`);
}

// What to do next to get a first chapter to readers. Shows one step, and disappears when all are done.
function nextStep() {
  const a = ws.author || {};
  const own = ws.key.has && !ws.key.example;
  const first = ws.novels[0];
  const steps = [
    [ws.novels.some((n) => n.counts.released + n.counts.scheduled > 0), 'Pick a day for your first chapter', 'Drafts stay private until you say when.', first ? `#/novel/${first.slug}/plan` : '#/', 'Open the schedule'],
    [Boolean(a.name && a.address), 'Tell readers who you are', 'A pen name is fine.', '#/profile', 'Add your name'],
    [own, 'Make your seal', 'It proves the story is really yours. One click.', '#/profile', 'Make it'],
    [own && ws.key.backedUp, 'Keep a copy of your seal', 'Without it, nobody can prove a new chapter comes from you.', '#/profile', 'Save the copy'],
    [ws.exported, 'Publish', 'Get everything readers need, ready to upload.', '#/publish', 'Publish'],
  ];
  const done = steps.filter((s) => s[0]).length;
  const next = steps.find((s) => !s[0]);
  if (!next || ws.key.example) return null;
  return h('section', { class: 'next-step' },
    h('div', { class: 'dots', role: 'img', 'aria-label': `${done} of ${steps.length} steps done` }, steps.map((s) => h('i', { class: s[0] ? 'on' : '' }))),
    h('div', {}, h('strong', {}, next[1]), h('span', { class: 'muted' }, next[2])),
    h('a', { class: 'button plain', href: next[3] }, next[4]));
}

function shelfLine(n) {
  const { released, scheduled, draft } = n.counts;
  if (!released && !scheduled) return draft ? `${plural(draft, 'draft')}, nothing out yet` : 'Empty so far';
  return [released ? `${released} out` : null, scheduled ? `${scheduled} on the way` : null, draft ? plural(draft, 'draft') : null].filter(Boolean).join(' · ');
}
const novelTile = (n) => h('a', { class: 'book', href: `#/novel/${n.slug}` }, coverOf(n), h('strong', {}, n.title), h('span', { class: 'small muted' }, shelfLine(n)));

async function resetDesk() {
  if (!confirm('Clear the desk? Everything on it is deleted from this browser (your seal is kept). This can’t be undone.')) return;
  try { await api('POST', 'api/reset', {}); location.hash = '#/new'; route(); } catch (e) { fail(e); }
}

async function viewHome() {
  if (!ws.exists) return viewStart();
  announceNovels().catch(() => {}); // novels that wait for their files to be online (clubs.js)
  fill($app,
    ws.key.example ? h('div', { class: 'notice slim' }, h('span', {}, `This is ${(ws.author || {}).name || 'an example'}’s desk. Look around and try anything.`), isWeb() ? h('button', { class: 'plain', onclick: resetDesk }, 'Clear it and start mine') : null) : null,
    ws.last ? keepWriting(ws.last) : null,
    nextStep(),
    h('div', { class: 'page-head' }, h('h1', {}, 'My novels'), ws.novels.length ? h('button', { class: 'plain', onclick: newNovel }, icon('plus'), 'New novel') : null),
    ws.novels.length
      ? h('div', { class: 'shelf' }, ws.novels.map(novelTile))
      : emptyState('feather', 'What’s your first one called?', '', h('div', { class: 'narrow' }, titleForm().form, h('p', { class: 'small muted' }, 'Already written some of it? ', h('a', { href: '#/import' }, 'Import a manuscript')))),
    ws.novels.length ? writingPanel() : null,
    isWeb() ? h('p', { class: 'small muted keep-note' }, 'Your desk is kept in this browser only. ', h('button', { type: 'button', class: 'link-button', onclick: saveDeskCopy }, 'Download a copy')) : null);
}

// ---------- a copy of the whole desk ----------

async function saveDeskCopy() {
  try { const name = await downloadFile('api/desk-copy', 'writing-desk.zip'); toast(`Saved ${name}. Keep it somewhere safe.`); } catch (e) { fail(e); }
}
function deskCopyPanel() {
  const pick = h('input', { type: 'file', accept: '.zip,application/zip', class: 'sr-only', id: 'desk-copy', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const r = await api('POST', 'api/desk-copy', { data: await fileToBase64(f) });
      toast(`${r.added.length ? `Brought back ${r.added.map((t) => `“${t}”`).join(', ')}.` : 'Nothing new in that copy.'}${r.kept.length ? ` Left alone, because it’s already here: ${r.kept.map((t) => `“${t}”`).join(', ')}.` : ''}`);
      route();
    } catch (err) { fail(err); }
  } });
  return h('section', { class: 'panel' }, h('h2', {}, 'A copy of everything'),
    h('p', { class: 'muted' }, isWeb() ? 'Your desk lives in this browser. Download a copy to keep it safe, or to carry on in another browser or on your computer.' : `Your desk is the folder ${ws.dir}. You can also keep a copy of it, or carry on from one in another place.`),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'plain shrink', onclick: saveDeskCopy }, icon('download'), 'Download a copy'), h('label', { class: 'button plain shrink', for: 'desk-copy' }, icon('upload'), 'Bring one back'), pick),
    h('p', { class: 'hint' }, 'Your seal isn’t in it. That has its own copy, above.'),
    isWeb() ? h('button', { type: 'button', class: 'link-button danger-text', onclick: resetDesk }, 'Clear this desk') : null);
}
