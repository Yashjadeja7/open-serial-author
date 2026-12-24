'use strict';
// Find and replace across a whole novel: every chapter, side story and news item, drafts included.
// Each match is listed with the words around it; replace one, one chapter's, or all of them, and undo
// the last "replace all" (kept until the next one, even after leaving the page).
/* global h, fill, field, api, toast, fail, flush, modal, plural, pref, setPref, entryLabel, entryName, statusText, $app */

const remember = (key, value) => { try { sessionStorage.setItem(`osa.${key}`, JSON.stringify(value)); } catch {} };
const recall = (key) => { try { return JSON.parse(sessionStorage.getItem(`osa.${key}`)) || null; } catch { return null; } };
const quoted = (s) => `“${s}”`;

function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

async function viewFind(slug) {
  const data = await api('GET', `api/novels/${slug}`);
  const proj = data.project;
  const byId = new Map(proj.entries.map((e) => [e.id, e]));
  const name = (id) => { const e = byId.get(id); return e ? entryName(e) : id; };
  const was = recall('find') || {};
  const opts = { matchCase: was.matchCase ?? pref('findCase', false), wholeWord: was.wholeWord ?? pref('findWord', false) };

  const query = h('input', { type: 'text', value: was.query || '', placeholder: 'A word or phrase', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const replacement = h('input', { type: 'text', value: was.replacement || '', placeholder: 'Leave empty to remove it', autocomplete: 'off', spellcheck: 'false' });
  const option = (key, prefKey, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: opts[key], onchange: (ev) => { opts[key] = ev.target.checked; setPref(prefKey, ev.target.checked); search(); } }), label);
  const summary = h('p', { class: 'find-summary', role: 'status', 'aria-live': 'polite' });
  const replaceAllButton = h('button', { type: 'button', class: 'shrink', disabled: true, onclick: () => replaceIn(null) }, 'Replace all');
  const undoBox = h('div', {});
  const results = h('div', { class: 'find-results' });
  let last = null; // the last search's answer

  const save = () => remember('find', { query: query.value, replacement: replacement.value, ...opts });
  const request = () => ({ query: query.value, replacement: replacement.value, ...opts });
  const replaceLabel = (n) => (replacement.value ? `Replace ${n === 1 ? '1 match' : `all ${n.toLocaleString()}`}` : `Remove ${n === 1 ? '1 match' : `all ${n.toLocaleString()}`}`);

  // Open the chapter at this match, with the same search ready in its find bar.
  const open = (id, start) => (ev) => {
    if (ev) ev.preventDefault();
    remember('jump', { id, start, ...request() });
    location.hash = `#/novel/${slug}/entry/${id}`;
  };

  function drawUndo(lr) {
    fill(undoBox, lr ? h('div', { class: 'notice undo-note' },
      h('span', {}, h('strong', {}, 'Last replace all: '), quoted(lr.query), ' to ', lr.replacement ? quoted(lr.replacement) : 'removed', ` · ${plural(lr.count, 'time')} in ${plural(lr.chapters.length, 'chapter')} · ${timeAgo(lr.at)}`),
      h('button', { type: 'button', class: 'plain shrink', onclick: undo }, 'Undo it')) : null);
  }

  function draw(r) {
    last = r;
    drawUndo(r.lastReplace);
    replaceAllButton.disabled = !r.total;
    replaceAllButton.textContent = r.total ? replaceLabel(r.total) : 'Replace all';
    if (!query.value) {
      fill(summary, 'Type a word or phrase to find it in every chapter, side story and news item, drafts included.');
      return fill(results);
    }
    if (!r.total) {
      fill(summary, `No matches for ${quoted(query.value)}.`);
      return fill(results);
    }
    fill(summary, h('strong', {}, plural(r.total, 'match', 'matches')), ` in ${plural(r.chapters.length, 'chapter')}`, r.shown < r.total ? ` (showing the first ${r.shown.toLocaleString()})` : '');
    fill(results, r.chapters.map((c) => {
      const e = byId.get(c.id);
      if (!e) return null;
      return h('section', { class: 'panel find-group', 'aria-label': name(c.id) },
        h('div', { class: 'find-group-head' },
          h('a', { href: `#/novel/${slug}/entry/${c.id}`, onclick: open(c.id, c.matches[0] ? c.matches[0].start : 0) }, e.title === entryLabel(e) ? null : h('span', { class: 'muted small' }, entryLabel(e)), h('strong', {}, e.title)),
          h('span', { class: 'meta' }, statusText(e), h('span', { class: 'small muted' }, plural(c.count, 'match', 'matches'))),
          h('button', { type: 'button', class: 'plain shrink small-button', onclick: () => replaceIn([c.id]) }, c.count === 1 ? (replacement.value ? 'Replace' : 'Remove') : `${replacement.value ? 'Replace' : 'Remove'} all ${c.count} here`)),
        h('ol', { class: 'find-list' }, c.matches.map((m) => h('li', {},
          h('a', { class: 'find-context', href: `#/novel/${slug}/entry/${c.id}`, onclick: open(c.id, m.start), title: 'Open the chapter here' },
            h('span', { class: 'line-no' }, `Line ${m.line}`),
            h('span', { class: 'find-text' }, m.before, h('mark', {}, m.match), m.after)),
          h('button', { type: 'button', class: 'link-button', 'aria-label': `${replacement.value ? 'Replace' : 'Remove'} this match on line ${m.line}`, onclick: () => replaceOne(c.id, m.start) }, replacement.value ? 'Replace' : 'Remove')))),
        c.count > c.matches.length ? h('p', { class: 'hint more' }, `…and ${plural(c.count - c.matches.length, 'more match', 'more matches')} in this chapter.`) : null);
    }));
  }

  let searching = 0;
  async function search() {
    save();
    const n = ++searching;
    try {
      await flush();
      const r = await api('POST', `api/novels/${slug}/find`, request());
      if (n === searching) draw(r);
    } catch (err) { fail(err); }
  }

  async function replaceOne(id, start) {
    try {
      await api('POST', `api/novels/${slug}/replace`, { ...request(), at: { id, start } });
      toast(replacement.value ? `Replaced 1 match in ${name(id)}.` : `Removed 1 match from ${name(id)}.`);
    } catch (err) { fail(err); }
    search();
  }

  // Replace every match, in some chapters (ids) or in all of them (null), after saying exactly what
  // will change. Readers only get the new text when the author publishes again.
  function replaceIn(ids) {
    if (!last || !last.total) return;
    const groups = last.chapters.filter((c) => !ids || ids.includes(c.id));
    const count = groups.reduce((n, c) => n + c.count, 0);
    const out = groups.filter((c) => byId.get(c.id) && byId.get(c.id).released).length;
    const what = replacement.value ? `${quoted(query.value)} with ${quoted(replacement.value)}` : quoted(query.value);
    const dlg = modal(replacement.value ? 'Replace all?' : 'Remove all?', [
      h('p', {}, `${replacement.value ? 'Replace' : 'Remove'} ${what}: ${plural(count, 'time')} in ${plural(groups.length, 'chapter')}.`),
      h('ul', { class: 'plain-list small' }, groups.slice(0, 12).map((c) => h('li', {}, `${name(c.id)} — ${plural(c.count, 'time')}`)), groups.length > 12 ? h('li', { class: 'muted' }, `…and ${plural(groups.length - 12, 'more chapter')}`) : null),
      out ? h('p', { class: 'hint' }, `${out === 1 ? 'One of these is' : `${out} of these are`} already out. Readers get the new text the next time you publish.`) : null,
      h('p', { class: 'hint' }, 'You can undo this afterwards, here.'),
    ], [
      h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { type: 'button', onclick: async () => {
        dlg.close();
        try {
          const r = await api('POST', `api/novels/${slug}/replace`, { ...request(), ids: groups.map((c) => c.id) });
          toast(`${replacement.value ? 'Replaced' : 'Removed'} ${plural(r.count, 'match', 'matches')} in ${plural(r.chapters, 'chapter')}.`);
        } catch (err) { fail(err); }
        search();
      } }, replaceLabel(count)),
    ]);
  }

  async function undo() {
    try {
      const r = await api('POST', `api/novels/${slug}/replace/undo`, {});
      if (r.kept.length) {
        modal('Partly undone', [
          h('p', {}, r.restored.length ? `${plural(r.restored.length, 'chapter')} put back as before.` : 'Nothing was put back.'),
          h('p', {}, 'These were changed after the replace, so they were left as they are (nothing you wrote since is lost):'),
          h('ul', { class: 'plain-list small' }, r.kept.map((id) => h('li', {}, name(id)))),
        ], [h('button', { type: 'button', onclick: (ev) => ev.target.closest('dialog').close() }, 'OK')]);
      } else toast(`Undone: ${plural(r.restored.length, 'chapter')} put back as before.`);
    } catch (err) { fail(err); }
    search();
  }

  let timer = 0;
  query.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 200); });
  query.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(timer); search(); } });
  replacement.addEventListener('input', () => { save(); if (last) draw(last); });

  fill($app,
    h('div', { class: 'crumb' }, h('a', { href: `#/novel/${slug}` }, icon('back'), `${proj.novel.title}`)),
    h('div', { class: 'page-head' }, h('h1', {}, 'Find and replace')),
    h('p', { class: 'hint page-lead' }, `In every chapter, side story and news item of ${quoted(proj.novel.title)}, drafts included. Straight and curly quotes find each other.`),
    h('section', { class: 'panel find-form', role: 'search' },
      h('div', { class: 'row find-fields' }, field('Find', query), field('Replace with', replacement)),
      h('div', { class: 'row find-form-foot' }, option('matchCase', 'findCase', 'Match case'), option('wholeWord', 'findWord', 'Whole word'), h('span', { class: 'grow' }), replaceAllButton),
      summary),
    undoBox,
    results);
  query.focus();
  search();
}
