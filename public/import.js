'use strict';
// Import a manuscript: a Word, e-book, text, Markdown or web-page file becomes draft chapters, in a new
// novel or after the chapters of one already here. The engine reads the file (lib/import.js); this page
// shows where chapters would start (window.ImportSplit, lib/import-split.js) and lets the author change
// the rule, join parts, rename them and leave some out before anything is saved.
/* global h, api, fill, flush, toast, fail, $app, ws, ImportSplit, SerialMarkdown, isWeb */

const IMPORT_TYPES = '.docx,.epub,.txt,.md,.markdown,.html,.htm,.xhtml';
const wordsIn = (t) => SerialMarkdown.stats(t).words;
const fmtWords = (n) => `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('That file couldn’t be read.'));
    r.readAsDataURL(file);
  });
}

async function viewImport(slug) {
  let into = null;
  if (slug) into = (await api('GET', `api/novels/${slug}`)).project;
  const state = { file: null, doc: null, rule: null, cuts: [], edits: new Map(), target: slug || '', title: '' };

  const picker = h('input', { type: 'file', accept: IMPORT_TYPES, class: 'sr-only', id: 'import-file', onchange: () => picker.files[0] && open(picker.files[0]) });
  const drop = h('label', { class: 'import-drop', for: 'import-file' },
    h('span', { class: 'import-drop-art', 'aria-hidden': 'true' }, icon('upload')),
    h('strong', {}, 'Choose a manuscript'),
    h('span', { class: 'hint' }, 'or drop it here'),
    h('span', { class: 'small muted' }, 'Word (.docx), e-book (.epub), plain text (.txt), Markdown (.md) or a web page (.html), up to 30 MB.'));
  for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const type of ['dragleave', 'drop']) drop.addEventListener(type, () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) open(f); });

  const body = h('div', { class: 'import-body' });
  const foot = h('div', { class: 'import-foot' });

  async function open(file) {
    fill(body, h('p', { class: 'muted', role: 'status' }, `Reading ${file.name}…`));
    fill(foot);
    try {
      if (file.size > 30 * 1024 * 1024) throw new Error(`That file is too big (${Math.round(file.size / 1048576)} MB). Import files up to 30 MB; split a bigger manuscript into parts.`);
      const doc = await api('POST', 'api/import/read', { name: file.name, data: await readAsBase64(file) });
      Object.assign(state, { file, doc, rule: doc.split, cuts: ImportSplit.cutsFor(doc, doc.split), edits: new Map() });
      state.title = doc.title || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      drop.hidden = true; // "Choose another file" takes its place
      draw();
    } catch (err) {
      fill(body, h('div', { class: 'notice bad', role: 'alert' }, err.message));
      drop.hidden = false;
      picker.value = '';
    }
  }

  // What each part will become, after the author's changes.
  const partsNow = () => ImportSplit.split(state.doc, state.cuts, { count: wordsIn }).map((p) => {
    const e = state.edits.get(p.start) || {};
    const include = e.include !== undefined ? e.include : p.volume ? true : p.front ? p.words >= 200 : !p.empty;
    return { ...p, include, title: e.title !== undefined ? e.title : p.title };
  });

  function draw() {
    const { doc } = state;
    const parts = partsNow();
    const total = parts.reduce((n, p) => n + p.words, 0);
    const { rules } = ImportSplit.rules(doc);
    const chosen = parts.filter((p) => p.include && !p.volume && !p.empty);
    const firstNumber = into ? Math.max(0, ...into.entries.filter((e) => e.type === 'chapter').map((e) => Math.floor(e.number) || 0)) + 1 : 1;
    // Untitled chapters get the number they'll have (the opening, if kept, takes a number too).
    let n = firstNumber;
    const names = parts.map((p) => {
      if (p.volume) return p.title || 'Volume';
      const name = p.title || (p.front ? 'Opening' : `Chapter ${n}`);
      if (p.include && !p.empty) n++;
      return name;
    });

    const ruleList = h('fieldset', { class: 'import-rules' }, h('legend', {}, 'Where does each chapter start?'),
      rules.map((r) => h('label', { class: 'choice' },
        h('input', { type: 'radio', name: 'import-rule', value: r.id, checked: r.id === state.rule, onchange: () => { state.rule = r.id; state.cuts = ImportSplit.cutsFor(doc, r.id); state.edits = new Map(); draw(); } }),
        h('span', {}, h('strong', {}, r.label), h('span', { class: 'hint' }, r.id === 'none' ? ` · ${fmtWords(total)}` : ` · ${r.count === 1 ? '1 chapter' : `${r.count} chapters`}`)))));

    const edit = (p, k, v) => { state.edits.set(p.start, { ...(state.edits.get(p.start) || {}), [k]: v }); };
    const row = (p, i) => {
      const name = names[i];
      const kind = p.volume ? 'Starts a volume' : p.front ? 'Before the first chapter' : p.empty ? 'Only a heading' : fmtWords(p.words);
      const box = h('input', { type: 'checkbox', checked: p.include, 'aria-label': `Import “${name}”`, disabled: p.empty && !p.volume, onchange: (e) => { edit(p, 'include', e.target.checked); draw(); } });
      const titleBox = h('input', { type: 'text', value: p.title, placeholder: name, maxlength: 200, 'aria-label': p.volume ? 'Volume title' : 'Chapter title', onchange: (e) => { edit(p, 'title', e.target.value.trim()); draw(); } });
      const join = i > 0 ? h('button', { type: 'button', class: 'link-button small', title: 'Make this part of the one above', onclick: () => {
        state.cuts = state.cuts.filter((c) => c !== p.start);
        draw();
      } }, 'Join with the one above') : null;
      return h('li', { class: `import-part ${p.include ? '' : 'left-out'} ${p.volume ? 'is-volume' : ''}` },
        h('div', { class: 'import-part-head' }, box, titleBox),
        h('div', { class: 'import-part-meta' }, h('span', { class: p.volume ? 'chip accent' : 'small muted' }, kind), p.first && !p.volume ? h('span', { class: 'import-first small muted' }, p.first) : null, join));
    };

    const novels = ws.novels || [];
    const targetBox = h('select', { 'aria-label': 'Import into', onchange: (e) => { state.target = e.target.value; draw(); } },
      h('option', { value: '', selected: !state.target }, 'A new novel'),
      novels.map((x) => h('option', { value: x.slug, selected: state.target === x.slug }, `After the chapters of “${x.title}”`)));
    const titleBox = h('input', { type: 'text', value: state.title, maxlength: 200, 'aria-label': 'Title of the new novel', placeholder: 'Title of the new novel', oninput: (e) => { state.title = e.target.value; } });

    fill(body,
      h('section', { class: 'panel import-summary' },
        h('div', { class: 'import-file' }, h('strong', {}, state.file.name), h('span', { class: 'muted' }, ` · ${fmtWords(total)}`),
          h('label', { class: 'link-button small push-end', for: 'import-file' }, 'Choose another file')),
        doc.notes.length ? h('ul', { class: 'notice warn import-notes' }, doc.notes.map((t) => h('li', {}, t))) : null,
        ruleList),
      h('section', { class: 'panel' },
        h('h2', {}, `${chosen.length === 1 ? '1 chapter' : `${chosen.length} chapters`} to import`),
        h('p', { class: 'hint' }, 'Check the titles and where each chapter starts. Untick anything you don’t want, like a title page or a table of contents, or join a part to the one above it.'),
        h('ol', { class: 'import-parts' }, parts.map(row))));
    fill(foot,
      h('section', { class: 'panel import-target' },
        h('h2', {}, 'Where should they go?'),
        h('div', { class: 'row' }, targetBox, state.target ? null : titleBox),
        h('p', { class: 'hint' }, 'They arrive as private drafts: nothing is published until you choose. Importing doesn’t count toward your daily writing goal, and each chapter keeps its imported text in History.'),
        h('div', { class: 'actions-row' },
          h('button', { type: 'button', disabled: !chosen.length, onclick: () => save(parts) }, chosen.length === 1 ? 'Import 1 chapter' : `Import ${chosen.length} chapters`),
          h('a', { class: 'button plain', href: slug ? `#/novel/${slug}` : '#/' }, 'Cancel'))));
  }

  async function save(parts) {
    if (!state.target && !state.title.trim()) { toast('Give the new novel a title first. You can change it later.'); return; }
    const send = parts.filter((p) => p.include && (p.volume || !p.empty)).map((p) => (p.volume ? { volume: true, title: p.title } : { title: p.title || (p.front ? 'Opening' : ''), text: p.text }));
    try {
      await flush();
      const r = await api('POST', 'api/import/save', state.target ? { slug: state.target, parts: send } : { title: state.title.trim(), parts: send });
      toast(`Imported ${r.chapters === 1 ? '1 chapter' : `${r.chapters} chapters`} as drafts${r.volumes ? ` in ${r.volumes === 1 ? '1 volume' : `${r.volumes} volumes`}` : ''}.`);
      location.hash = `#/novel/${r.slug}/chapters`;
    } catch (err) { fail(err); }
  }

  fill($app,
    h('div', { class: 'crumb' }, into ? h('a', { href: `#/novel/${slug}` }, icon('back'), `${into.novel.title}`) : h('a', { href: '#/' }, icon('back'), 'My novels')),
    h('div', { class: 'page-head' }, h('h1', {}, into ? 'Import chapters' : 'Import a manuscript')),
    h('p', { class: 'lead import-lead' }, 'Bring in a book you’ve already written. It’s read ', isWeb() ? 'in this browser' : 'on this computer', ' and never sent anywhere. Pictures, scripts and page styles are left out; bold, italics, headings and scene breaks come through.'),
    picker, drop, body, foot);
}
