'use strict';
// A novel's Glossary tab (core §10): characters, places, things, groups and terms readers can look up.
// Each term is published only once the chapter it first appears in is out, so nothing is spoiled.
// Terms are edited on the page's copy of the novel and saved with it; new ones get their id from the desk.
/* global h, fill, api, toast, fail, markDirty, flush, picture, fileToBase64, emptyState, plural, entryLabel, isFuture, field, text, select, commaList */

const TERM_KINDS = [['character', 'Character'], ['place', 'Place'], ['thing', 'Thing'], ['group', 'Group'], ['term', 'Word or idea']];
const kindName = (k) => (TERM_KINDS.find((x) => x[0] === k) || TERM_KINDS[4])[1];

function novelGlossary(proj, data, slug) {
  proj.glossary = proj.glossary || [];
  const root = h('div', { class: 'glossary' });
  let open = null; // the term being edited
  let query = '';
  let kind = '';
  let found = null; // { mentions, candidates } from the chapters
  const story = proj.entries.filter((e) => e.type !== 'notice').sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const entry = (id) => proj.entries.find((e) => e.id === id);
  const isOut = (e) => Boolean(e && e.published && !isFuture(e.published));
  const pictures = (data.images || []).slice().sort();

  // Where a term stands: listed, waiting for its chapter, or unfinished (and why).
  function standing(t) {
    if (!t.name) return { tone: 'warn', text: 'Needs a name' };
    if (!t.description) return { tone: 'warn', text: 'Needs a description' };
    if (t.image && !t.image_alt) return { tone: 'warn', text: 'Describe its picture' };
    const e = t.first_appears && entry(t.first_appears);
    if (t.first_appears && !e) return { tone: 'warn', text: 'Its chapter was deleted' };
    if (e && !isOut(e)) return { tone: 'accent', text: `Waits for ${entryLabel(e)}` };
    return { tone: 'ok', text: 'Listed' };
  }

  const reload = async () => {
    try { found = await api('GET', `api/novels/${slug}/glossary/mentions`); } catch { found = { mentions: {}, candidates: [] }; }
    draw();
  };

  async function addTerm(init = {}) {
    try {
      await flush();
      const t = await api('POST', `api/novels/${slug}/glossary`, init);
      proj.glossary.push(t);
      open = t.id;
      query = '';
      kind = '';
      if (found) found.candidates = found.candidates.filter((c) => c.name !== t.name);
      draw();
      const box = root.querySelector(`.gloss-editor ${t.name ? 'textarea' : 'input'}`);
      if (box) box.focus();
      if (t.name) reload();
    } catch (err) { fail(err); }
  }

  function remove(t) {
    if (!confirm(`Delete “${t.name || 'this term'}” from the glossary?`)) return;
    proj.glossary = proj.glossary.filter((x) => x.id !== t.id);
    for (const x of proj.glossary) if (x.related) x.related = x.related.filter((id) => id !== t.id);
    open = null;
    markDirty();
    draw();
  }

  // The first chapter that names the term, as a hint (and a spoiler warning when it's listed earlier).
  function mentionHint(t, redraw) {
    const m = found && found.mentions[t.id];
    if (!found) return h('p', { class: 'hint' }, 'Looking for it in your chapters…');
    if (!m || !m.first) return h('p', { class: 'hint' }, t.name ? 'Not named in any chapter yet.' : '');
    const e = entry(m.first);
    const said = `${entryLabel(e)} “${e.title}”`;
    const where = h('span', {}, `First named in ${said} (${plural(m.count, 'time')} in ${plural(m.chapters, 'chapter')}).`);
    const at = (id) => story.findIndex((x) => x.id === id);
    const use = h('button', { type: 'button', class: 'link-button', onclick: () => { t.first_appears = e.id; markDirty(); redraw(); } }, `Use ${entryLabel(e)}`);
    if (!t.first_appears) return h('p', { class: 'hint gloss-warn' }, where, ' It’s listed from the start, so readers could see it before then. ', use);
    if (at(t.first_appears) > at(e.id)) return h('p', { class: 'hint' }, where, ' ', use);
    if (at(t.first_appears) < at(e.id)) return h('p', { class: 'hint gloss-warn' }, where, ' The chapter you chose comes earlier, so readers could see it before it’s named. ', use);
    return h('p', { class: 'hint' }, where);
  }

  function editor(t) {
    const box = h('div', { class: 'gloss-editor' });
    const changed = () => { const row = root.querySelector(`[data-term="${t.id}"] .gloss-standing`); if (row) { const s = standing(t); row.className = `chip ${s.tone} gloss-standing`; row.textContent = s.text; } };
    const redraw = () => { fill(box, ...parts()); changed(); };
    const firstChoices = [['', 'From the start (nothing to hide)'], ...story.map((e) => [e.id, `${entryLabel(e)}: ${e.title || 'untitled'}${isOut(e) ? '' : e.published ? ' (planned)' : ' (draft)'}`])];
    const upload = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', onchange: async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      try {
        await flush();
        const r = await api('POST', `api/novels/${slug}/files`, { kind: 'image', name: f.name, data: await fileToBase64(f) });
        t.image = r.name;
        if (!pictures.includes(r.name)) pictures.push(r.name);
        markDirty();
        redraw();
        const alt = box.querySelector('.gloss-alt');
        if (alt) alt.focus();
      } catch (err) { fail(err); }
    } });
    const parts = () => [
      h('div', { class: 'gloss-grid' },
        field('Name', text(t, 'name', { max: 200, dropEmpty: false, onchange: () => { const n = root.querySelector(`[data-term="${t.id}"] .gloss-name`); if (n) n.textContent = t.name || 'Untitled'; changed(); } })),
        field('Kind', select(t, 'type', TERM_KINDS))),
      field('Description', text(t, 'description', { multiline: true, rows: 3, max: 5000, dropEmpty: false, placeholder: 'One or two sentences, as a reader would need them. No spoilers past its first chapter.', onchange: changed }), 'Readers see this when they look it up.'),
      field('Other names', commaList(t, 'aliases', 'e.g. Gran, Grandmother Ilse'), 'Nicknames and short forms, separated by commas, so reading apps can find them in the text.'),
      field('First appears in', select(t, 'first_appears', firstChoices, { onchange: redraw }), 'It’s listed for readers once this chapter is out.'),
      mentionHint(t, redraw),
      h('div', { class: 'gloss-picture' },
        h('span', { class: 'label' }, 'Picture (optional)'),
        t.image
          ? h('div', { class: 'gloss-pic-row' },
            picture(`api/novels/${slug}/files/${t.image}`, { class: 'gloss-pic', alt: '' }),
            h('div', { class: 'gloss-pic-words' },
              field('Describe the picture', h('input', { type: 'text', class: 'gloss-alt', value: t.image_alt || '', maxlength: 1000, placeholder: 'What it shows, for readers who can’t see it', oninput: (ev) => { if (ev.target.value) t.image_alt = ev.target.value; else delete t.image_alt; markDirty(); changed(); } })),
              h('button', { type: 'button', class: 'link-button', onclick: () => { delete t.image; delete t.image_alt; markDirty(); redraw(); } }, 'Remove picture')))
          : h('div', { class: 'gloss-pic-row' },
            h('label', { class: 'button plain small gloss-upload' }, upload, 'Add a picture'),
            pictures.length ? h('select', { 'aria-label': 'Or use a picture already in this novel', onchange: (ev) => { if (ev.target.value) { t.image = ev.target.value; markDirty(); redraw(); } } },
              h('option', { value: '' }, 'Or use one already in this novel…'), pictures.map((p) => h('option', { value: p }, p.replace(/^images\//, '')))) : null)),
      proj.glossary.length > 1 ? h('fieldset', { class: 'gloss-related' }, h('legend', {}, 'Related'),
        h('div', { class: 'gloss-chips' }, proj.glossary.filter((x) => x.id !== t.id).map((x) => {
          const on = (t.related || []).includes(x.id);
          return h('button', { type: 'button', class: `toggle-chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', onclick: () => {
            t.related = on ? (t.related || []).filter((id) => id !== x.id) : [...(t.related || []), x.id];
            if (!t.related.length) delete t.related;
            markDirty();
            redraw();
          } }, x.name || 'Untitled');
        }))) : null,
      h('details', { class: 'gloss-article', open: t.article_text ? true : null },
        h('summary', {}, 'A longer page (optional)'),
        field('Longer page', text(t, 'article_text', { multiline: true, rows: 8, max: 200000, placeholder: '# Wren\n\nHistory, family, what they want… in Serial Markdown, like a chapter.' }), 'For readers who want more, like a wiki page. Keep later secrets out of it.')),
      h('div', { class: 'gloss-actions' },
        h('button', { type: 'button', class: 'danger', onclick: () => remove(t) }, 'Delete'),
        h('button', { type: 'button', onclick: () => { open = null; draw(); const r = root.querySelector(`[data-term="${t.id}"] .gloss-open`); if (r) r.focus(); } }, 'Done')),
    ];
    fill(box, ...parts());
    return box;
  }

  function row(t) {
    const s = standing(t);
    const e = t.first_appears && entry(t.first_appears);
    const isOpen = open === t.id;
    return h('li', { class: `gloss-row${isOpen ? ' open' : ''}`, 'data-term': t.id },
      h('button', { type: 'button', class: 'gloss-open', 'aria-expanded': isOpen ? 'true' : 'false', onclick: () => { open = isOpen ? null : t.id; draw(); const b = root.querySelector(`[data-term="${t.id}"] .gloss-open`); if (b) b.focus(); } },
        t.image ? picture(`api/novels/${slug}/files/${t.image}`, { class: 'gloss-thumb', alt: '' }) : h('span', { class: `gloss-thumb gloss-initial ${t.type}`, 'aria-hidden': 'true' }, (t.name || '?').replace(/^(the|a|an)\s+/i, '').slice(0, 1).toUpperCase()),
        h('span', { class: 'gloss-main' },
          h('strong', { class: 'gloss-name' }, t.name || 'Untitled'),
          h('span', { class: 'gloss-sub small muted' }, `${kindName(t.type)} · ${e ? entryLabel(e) : 'from the start'}${t.aliases && t.aliases.length ? ` · also ${t.aliases.join(', ')}` : ''}`)),
        h('span', { class: `chip ${s.tone} gloss-standing` }, s.text)),
      isOpen ? editor(t) : null);
  }

  function suggestions() {
    if (!found || !found.candidates.length) return null;
    return h('section', { class: 'panel gloss-suggest', 'aria-labelledby': 'gloss-suggest-title' },
      h('h2', { id: 'gloss-suggest-title' }, 'Names in your chapters'),
      h('p', { class: 'hint' }, 'These come up often but aren’t in the glossary yet. Add one and it starts at the chapter that first names it.'),
      h('div', { class: 'gloss-chips' }, found.candidates.map((c) => h('button', { type: 'button', class: 'toggle-chip add', onclick: () => addTerm({ name: c.name, type: c.type || 'character', first_appears: c.first }) },
        h('span', { 'aria-hidden': 'true' }, '+ '), c.name, h('span', { class: 'muted' }, ` ${c.count}`)))));
  }

  function draw() {
    const q = query.trim().toLowerCase();
    const shown = proj.glossary.filter((t) => (!kind || t.type === kind) && (!q || [t.name, t.description, ...(t.aliases || [])].some((x) => (x || '').toLowerCase().includes(q))));
    const listed = proj.glossary.filter((t) => standing(t).tone === 'ok').length;
    const head = h('div', { class: 'gloss-head' },
      h('div', {}, h('h2', { id: 'gloss-title' }, 'Glossary'),
        h('p', { class: 'hint' }, 'Characters, places and words readers can look up while they read. Each one is shown only once the chapter it first appears in is out, so nothing is spoiled.')),
      h('button', { type: 'button', onclick: () => addTerm({}) }, '+ Add a term'));
    const tools = proj.glossary.length > 4 ? h('div', { class: 'gloss-tools' },
      h('input', { type: 'search', value: query, placeholder: 'Find a term', 'aria-label': 'Find a term', oninput: (ev) => { query = ev.target.value; const pos = ev.target.selectionStart; draw(); const s = root.querySelector('.gloss-tools input'); s.focus(); s.setSelectionRange(pos, pos); } }),
      h('select', { 'aria-label': 'Kind', onchange: (ev) => { kind = ev.target.value; draw(); } }, [['', 'All kinds'], ...TERM_KINDS].map(([v, l]) => h('option', { value: v, selected: v === kind ? 'selected' : null }, l)))) : null;
    fill(root,
      h('section', { class: 'panel gloss-panel', 'aria-labelledby': 'gloss-title' },
        head,
        proj.glossary.length ? h('p', { class: 'small muted gloss-count' }, `${plural(proj.glossary.length, 'term')}, ${listed} listed for readers now.`) : null,
        tools,
        proj.glossary.length
          ? (shown.length ? h('ul', { class: 'gloss-list' }, shown.map(row)) : h('p', { class: 'muted' }, 'No terms match.'))
          : emptyState('book', 'No glossary yet', 'Add the characters, places and words your readers might want to look up. Reading apps show them only once their chapter is out.', h('button', { onclick: () => addTerm({}) }, 'Add the first term'))),
      suggestions());
  }

  draw();
  reload();
  return root;
}
