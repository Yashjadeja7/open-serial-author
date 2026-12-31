'use strict';
// History: earlier versions of a chapter, kept by the desk (lib/history.js). Compare any of them with the
// text now, read it, and restore it. Restoring is undoable twice over: the text from before is kept in
// History, and the editor's Ctrl+Z puts it back.
/* global h, fill, api, modal, fail, plural, md, Editing */

const REASON_TEXT = {
  auto: 'While writing',
  'big-change': 'Before a big cut',
  publish: 'When you published',
  replace: 'Before “replace all”',
  tidy: 'Before tidying punctuation',
  restore: 'Before restoring a version',
  import: 'When imported',
  device: 'Written on another device',
};

function whenText(iso) {
  const d = new Date(iso);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(d)) / 864e5);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString(undefined, { dateStyle: 'medium' })}, ${time}`;
}

// A comparison, with unchanged paragraphs folded away (one is shown either side of each change).
function diffView(d) {
  if (!d.blocks.some((b) => b.parts)) return h('p', { class: 'muted' }, 'No differences: this version is the same as your text now.');
  const clip = (line, end) => (line.length <= 180 ? line : end ? `…${line.slice(-160).replace(/^\S*\s/, '')}` : `${line.slice(0, 160).replace(/\s\S*$/, '')}…`);
  return h('div', { class: 'diff' }, d.blocks.map((b, i) => {
    // Spaces and line breaks around an added or removed stretch are shown plainly, not highlighted.
    const mark = (p) => {
      if (p.op === '=') return p.t;
      const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(p.t);
      return [lead, core ? h(p.op === '+' ? 'ins' : 'del', {}, core) : null, trail];
    };
    if (b.parts) return h('div', { class: 'diff-change' }, b.parts.map(mark));
    const lines = b.same.filter((l) => l.trim());
    const head = i > 0 && lines.length ? lines[0] : null;
    const tail = i < d.blocks.length - 1 && lines.length > (head === null ? 0 : 1) ? lines[lines.length - 1] : null;
    const hidden = lines.length - (head === null ? 0 : 1) - (tail === null ? 0 : 1);
    return [
      head !== null ? h('div', { class: 'diff-same' }, clip(head, false)) : null,
      hidden > 0 ? h('div', { class: 'diff-fold' }, `⋯ ${plural(hidden, 'paragraph')} unchanged`) : null,
      tail !== null ? h('div', { class: 'diff-same' }, clip(tail, true)) : null,
    ];
  }));
}

// Open History for one chapter. current() gives the editor's text now; restore(version) puts a version back.
// readable(text): how to show it, for a comic (its pictures by name, with their words).
async function openHistory({ slug, id, title, current, restore, readable = null }) {
  const show = readable || ((x) => x);
  let versions;
  try {
    versions = (await api('GET', `api/novels/${slug}/versions/${id}`)).versions;
  } catch (err) { return fail(err); }
  const texts = new Map();
  let chosen = null;
  let mode = 'changes';

  const list = h('ol', { class: 'history-list', 'aria-label': 'Earlier versions, newest first' });
  const detail = h('div', { class: 'history-detail', tabindex: '-1' });
  const box = h('div', { class: 'history' }, list, detail);
  const restoreButton = h('button', { type: 'button', disabled: true, onclick: async () => {
    if (!chosen || !texts.has(chosen.id)) return;
    dlg.close();
    await restore({ ...chosen, text: texts.get(chosen.id) });
  } }, 'Restore this version');

  const nowWords = md.stats(current()).words;
  const drawList = () => fill(list, versions.map((v) => h('li', {},
    h('button', { type: 'button', class: 'version', 'aria-current': chosen && chosen.id === v.id ? 'true' : null, onclick: () => choose(v) },
      h('strong', {}, whenText(v.at)),
      h('span', { class: 'small muted' }, REASON_TEXT[v.reason] || 'Saved'),
      h('span', { class: 'small muted' }, readable ? null : plural(v.words, 'word'), v.published ? h('span', { class: 'chip ok' }, 'Published') : null)))));

  async function choose(v) {
    chosen = v;
    drawList();
    box.classList.add('showing');
    restoreButton.disabled = true;
    if (!texts.has(v.id)) {
      fill(detail, h('p', { class: 'muted' }, 'Opening…'));
      try { texts.set(v.id, (await api('GET', `api/novels/${slug}/versions/${id}/${v.id}`)).text); } catch (err) { return fail(err); }
    }
    if (chosen !== v) return;
    restoreButton.disabled = false;
    drawDetail();
    detail.focus({ preventScroll: true });
  }

  function drawDetail() {
    const v = chosen;
    const text = texts.get(v.id);
    const d = Editing.diffText(show(text), show(current()));
    const change = v.words - nowWords;
    const tab = (key, label) => h('button', { type: 'button', 'aria-pressed': String(mode === key), onclick: () => { mode = key; drawDetail(); } }, label);
    fill(detail,
      h('button', { type: 'button', class: 'link-button back-to-list', onclick: () => { box.classList.remove('showing'); list.querySelector('[aria-current]')?.focus(); } }, icon('back'), 'All versions'),
      h('div', { class: 'history-head' },
        h('h3', {}, whenText(v.at), v.published ? h('span', { class: 'chip ok' }, 'Published') : null),
        h('p', { class: 'small muted' }, REASON_TEXT[v.reason] || 'Saved', readable ? null : ` · ${plural(v.words, 'word')}`,
          readable ? null : change ? ` (${plural(Math.abs(change), 'word')} ${change > 0 ? 'more' : 'fewer'} than now)` : ' (as many as now)')),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Show' }, tab('changes', 'Changes since then'), tab('text', readable ? 'How it was' : 'The text then')),
      mode === 'changes'
        ? [h('p', { class: 'small diff-key' }, h('ins', {}, 'Added since'), ' ', h('del', {}, 'Removed since'), !readable && (d.added || d.removed) ? ` · ${plural(d.added, 'word')} added, ${plural(d.removed, 'word')} removed` : ''), diffView(d)]
        : h('div', { class: 'version-text' }, show(text)));
  }

  drawList();
  fill(detail, versions.length
    ? h('p', { class: 'muted pick' }, 'Choose a version to compare it with your text now.')
    : null);
  const body = versions.length ? box : h('div', { class: 'empty-history' },
    h('p', {}, h('strong', {}, 'No earlier versions yet.')),
    h('p', { class: 'muted' }, 'While you write, the desk keeps a version about every five minutes, and also whenever you publish, replace all, tidy punctuation or restore one. They are kept with your work and never published.'));
  const dlg = modal(`History: ${title || 'this chapter'}`, body, [
    h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Close'),
    versions.length ? restoreButton : null,
  ].filter(Boolean), { wide: true });
  if (versions.length && matchMedia('(min-width: 760px)').matches) choose(versions[0]); // phones start with the list
}
