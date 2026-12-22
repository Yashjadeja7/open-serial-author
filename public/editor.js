'use strict';
// The chapter editor: the page and the words, with the preview and the settings a tap away.
// Also: keyboard shortcuts, find and replace, focus mode (with typewriter scrolling), words this
// session, a word target, and Tidy punctuation. Uses the helpers in app.js and the shared editing code in
// lib/editing.js. (Find and replace across the whole novel is in find.js.)
/* global md, icon, Editing, openHistory, whenText, localDay, h, fill, api, field, text, select, checkbox, radio, warningsPicker, priceEditor, waysFor, waysText, feeInfo, bundleButton,
   markDirty, flush, toast, fail, setSrc, saveStatus, onPage, modal, entryLabel, isFuture, fmtDate, toLocalInput,
   fromLocalInput, nowLocal, offsetText, fileToBase64, saveTimer:writable, dirty:writable, saver:writable, $app */

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const keyName = (k) => (IS_MAC ? `⌘${k}` : `Ctrl+${k}`);
const pref = (k, fallback) => { try { const v = localStorage.getItem(`osa.${k}`); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } };
const setPref = (k, v) => { try { localStorage.setItem(`osa.${k}`, JSON.stringify(v)); } catch {} };
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Replace part of the text the way typing would, so the browser's own Undo (Ctrl+Z) still works.
function typeInto(area, from, to, insert) {
  area.focus();
  area.setSelectionRange(from, to);
  if (!document.execCommand || !document.execCommand('insertText', false, insert)) {
    area.setRangeText(insert, from, to, 'end');
    area.dispatchEvent(new Event('input'));
  }
}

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
  // Words changed by restoring, replacing or tidying since the last save: not counted as writing today.
  let notTyped = 0;
  const untyped = (before, after) => { notTyped += md.stats(after).words - md.stats(before).words; };
  saver = async () => {
    const sendText = textDirty;
    textDirty = false;
    await api('PUT', `api/novels/${slug}`, proj);
    if (!sendText) return;
    const n = notTyped;
    notTyped = 0;
    const r = await api('PUT', `api/novels/${slug}/texts/${id}`, { text: area.value, day: localDay(), notTyped: n }).catch((err) => { textDirty = true; notTyped += n; throw err; });
    drawToday(r);
  };

  const titleBox = text(e, 'title', { max: 300, dropEmpty: false, class: 'title-input', placeholder: isNotice ? 'Headline' : 'Chapter title', onchange: () => { heading.textContent = e.title || ''; page.querySelector('.preview-title').textContent = e.title || ''; } });
  titleBox.setAttribute('aria-label', isNotice ? 'Headline' : 'Chapter title');
  const heading = h('span', {}, e.title);

  // The writing box. A copy of the text sits behind it (transparent): it makes the box grow with the
  // text, and shows where things are (search matches, the caret for typewriter scrolling).
  const area = h('textarea', { class: 'story', spellcheck: 'true', 'aria-label': isNotice ? 'News text' : 'Chapter text', placeholder: 'Start writing here…' }, t.text);
  const mirror = h('div', { class: 'story-mirror', 'aria-hidden': 'true' });
  const marks = []; // [{ start, end, current }] to show behind the text (find and replace fills this)
  let caretMark = null;
  const drawMirror = (withCaret = false) => {
    const v = area.value;
    const caret = withCaret ? area.selectionEnd : -1;
    const kids = [];
    let at = 0;
    const plain = (to) => {
      if (caret >= at && caret <= to) { kids.push(v.slice(at, caret), (caretMark = h('span', { class: 'caret' })), v.slice(caret, to)); } else kids.push(v.slice(at, to));
      at = to;
    };
    for (const m of marks) { plain(m.start); kids.push(h('mark', { class: m.current ? 'current' : null }, v.slice(m.start, m.end))); at = m.end; }
    plain(v.length);
    kids.push('\u200b'); // so a last empty line still has height
    fill(mirror, kids);
  };

  const preview = h('div', { class: 'preview', lang: proj.novel.language || 'en', dir: proj.novel.direction || 'auto' });
  const problems = h('div', {});
  const readTime = h('span', { class: 'small muted' });
  const wordsNow = h('span', {});
  const sessionWords = h('span', { class: 'session' });
  const todayWords = h('span', { class: 'today-words' });
  // Today's words in every chapter, against the daily goal (from the writing journal).
  function drawToday({ today = 0, goal = null } = {}) {
    if (!goal && !today) return fill(todayWords);
    fill(todayWords, h('span', { 'aria-hidden': 'true' }, ' · '), goal ? `${today.toLocaleString()} of ${goal.toLocaleString()} today` : `${today.toLocaleString()} today`);
  }
  const targetBox = h('div', { class: 'target' });
  const sessionStart = md.stats(t.text).words;
  let words = sessionStart;

  // ---- word target for this chapter (kept in the project, never published) ----
  let editingTarget = false;
  const drawTarget = () => {
    if (editingTarget) return;
    if (!e.target) return fill(targetBox, h('button', { type: 'button', class: 'link-button', onclick: editTarget }, 'Set a word target'));
    const done = words >= e.target;
    const pct = Math.min(100, Math.round((words / e.target) * 100));
    fill(targetBox,
      h('div', { class: `meter ${done ? 'done' : ''}`, role: 'progressbar', 'aria-label': 'Word target', 'aria-valuemin': '0', 'aria-valuemax': String(e.target), 'aria-valuenow': String(Math.min(words, e.target)), 'aria-valuetext': `${words.toLocaleString()} of ${e.target.toLocaleString()} words` }, h('span', { style: `width:${pct}%` })),
      h('span', { class: `small ${done ? 'ok-text' : 'muted'}` }, done ? `${e.target.toLocaleString()} reached` : `${pct}% of ${e.target.toLocaleString()}`),
      h('button', { type: 'button', class: 'link-button', 'aria-label': 'Change the word target', onclick: editTarget }, 'Change'));
  };
  function editTarget() {
    editingTarget = true;
    const box = h('input', { type: 'number', min: '1', step: '100', inputmode: 'numeric', value: e.target || '', placeholder: '2000', 'aria-label': 'Words to aim for in this chapter' });
    const done = (keep) => {
      const n = Math.round(Number(box.value));
      if (keep && n > 0) e.target = n; else if (!keep) delete e.target;
      editingTarget = false; markDirty(); drawTarget();
    };
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); done(true); } if (ev.key === 'Escape') { ev.stopPropagation(); editingTarget = false; drawTarget(); } });
    fill(targetBox, h('label', { class: 'inline' }, 'Aim for', box, 'words'),
      h('button', { type: 'button', class: 'link-button', onclick: () => done(true) }, 'Done'),
      e.target ? h('button', { type: 'button', class: 'link-button muted', onclick: () => done(false) }, 'No target') : null);
    box.focus();
  }

  const drawStats = () => {
    const delta = words - sessionStart;
    wordsNow.textContent = plural(words, 'word');
    sessionWords.textContent = `${delta >= 0 ? '+' : '−'}${Math.abs(delta).toLocaleString()} this session`;
    sessionWords.classList.toggle('up', delta > 0);
    readTime.textContent = `${plural(words, 'word')} · about ${Math.max(1, Math.round(words / 230))} min read`;
    drawTarget();
  };

  const refresh = () => {
    const src = area.value;
    preview.innerHTML = md.render(md.parse(src)); // escapes everything; pictures only through <img>
    for (const img of preview.querySelectorAll('img')) {
      const s = img.getAttribute('src');
      if (md.isRelativeLink(s) && /^images\//.test(s)) setSrc(img, `api/novels/${slug}/files/${s}`);
      else img.removeAttribute('src');
    }
    const shown = page && page.querySelector('.preview-title');
    if (shown) shown.textContent = e.title || '';
    if (!src.trim()) preview.append(h('p', { class: 'placeholder' }, 'Your words will appear here, as readers will see them.'));
    words = md.stats(src).words;
    drawStats();
    const lint = md.lint(src);
    fill(problems, lint.length
      ? h('div', {}, h('h3', {}, 'Worth a look'), h('ul', { class: 'problems' }, lint.map((p) => h('li', { class: p.level }, p.line ? h('span', { class: 'where' }, `Line ${p.line}: `) : null, p.message))))
      : null);
  };

  // ---- typewriter scrolling (focus mode): keep the line being written in the middle of the screen ----
  let typewriter = pref('typewriter', false);
  let caretFrame = 0;
  const followCaret = () => {
    if (!document.body.classList.contains('focus-mode') || !typewriter || document.activeElement !== area) return;
    cancelAnimationFrame(caretFrame);
    caretFrame = requestAnimationFrame(() => {
      drawMirror(true);
      const y = caretMark.getBoundingClientRect().top;
      window.scrollBy({ top: y - window.innerHeight * 0.45, behavior: 'instant' });
    });
  };

  area.addEventListener('input', () => {
    textDirty = true; markDirty();
    if (!findBar.hidden) runFind(area.selectionEnd, false); else drawMirror();
    followCaret();
    clearTimeout(area._t); area._t = setTimeout(refresh, 150);
  });
  for (const ev of ['click', 'keyup']) area.addEventListener(ev, followCaret);

  // ---- toolbar: wrap the selection, or insert at the cursor ----
  const style = (marker) => () => {
    const r = Editing.toggleMarker(area.value, area.selectionStart, area.selectionEnd, marker);
    if (r.text === area.value) return area.focus();
    // Replace only the part that changed, so Undo puts back exactly that.
    let a = 0;
    while (a < r.text.length && r.text[a] === area.value[a]) a++;
    let z = 0;
    while (z < r.text.length - a && z < area.value.length - a && r.text[r.text.length - 1 - z] === area.value[area.value.length - 1 - z]) z++;
    typeInto(area, a, area.value.length - z, r.text.slice(a, r.text.length - z));
    area.setSelectionRange(r.start, r.end);
  };
  const insertLine = (line) => () => {
    const { selectionStart: a, value: v } = area;
    const before = v.slice(0, a);
    const pre = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    typeInto(area, a, a, `${pre}${line}\n\n`);
  };
  const prefixLines = (prefix) => () => {
    let { selectionStart: a, selectionEnd: b, value: v } = area;
    a = v.lastIndexOf('\n', a - 1) + 1;
    const out = v.slice(a, b).split('\n').map((l) => prefix + l).join('\n');
    typeInto(area, a, b, out);
    area.setSelectionRange(a, a + out.length);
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
        insertLine(`![${picDesc.value.trim().replace(/[[\]]/g, '')}](${r.name})`)();
        picBox.hidden = true; picDesc.value = ''; picFile.value = '';
      } catch (err) { fail(err); }
    } }, 'Add to the text'), h('button', { class: 'plain shrink', onclick: () => { picBox.hidden = true; } }, 'Cancel')));

  // ---- History: keep the saved text as a version before a big change; restore an earlier one ----
  const keepVersion = async (reason) => { try { await flush(); await api('POST', `api/novels/${slug}/versions/${id}`, { reason }); } catch {} };
  const showHistory = () => openHistory({ slug, id, title: e.title, current: () => area.value, restore: async (v) => {
    await keepVersion('restore');
    untyped(area.value, v.text);
    typeInto(area, 0, area.value.length, v.text);
    area.setSelectionRange(0, 0);
    toast(`Restored the version from ${whenText(v.at)}. Your text from before is in History too, and ${keyName('Z')} puts it back.`);
  } });

  // ---- tidy punctuation: show every change first, then apply them all at once ----
  // Long stretches without changes are shortened to the words next to each change.
  const around = (parts, keep = 40) => parts.map((p, i) => {
    if (p.was !== undefined || p.t.length <= keep * 2 + 10) return p;
    const head = i > 0 ? p.t.slice(0, keep).replace(/\s+\S*$/, ' ') : '';
    const tail = i < parts.length - 1 ? p.t.slice(-keep).replace(/^\S*\s+/, ' ') : '';
    return { t: `${head}…${tail}` };
  });
  const tidyNow = () => {
    const r = Editing.tidy(area.value);
    if (!r.count) return toast('The punctuation already looks tidy. Nothing to change.');
    const shown = r.lines.slice(0, 200);
    const dlg = modal('Tidy punctuation', [
      h('p', {}, `${plural(r.count, 'change')} on ${plural(r.lines.length, 'line')}: curly quotes, em dashes from “--” and ellipses from “...”. Scene breaks, pictures, web addresses and anything after a \\ are left as they are.`),
      h('ol', { class: 'tidy-list' }, shown.map((l) => ({ ...l, parts: around(l.parts) })).map((l) => h('li', {},
        h('span', { class: 'line-no' }, `Line ${l.n}`),
        h('span', { class: 'tidy-before' }, h('span', { class: 'sr-only' }, 'Before: '), l.parts.map((p) => (p.was === undefined ? p.t : h('del', {}, p.was)))),
        h('span', { class: 'tidy-after' }, h('span', { class: 'sr-only' }, 'After: '), l.parts.map((p) => (p.was === undefined ? p.t : h('ins', {}, p.t))))))),
      r.lines.length > shown.length ? h('p', { class: 'hint' }, `…and ${plural(r.lines.length - shown.length, 'more line')}.`) : null,
    ], [
      h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { type: 'button', onclick: async () => {
        dlg.close();
        await keepVersion('tidy');
        untyped(area.value, r.text);
        typeInto(area, 0, area.value.length, r.text);
        area.setSelectionRange(0, 0);
        toast(`Tidied ${plural(r.count, 'thing')}. ${keyName('Z')} puts it back.`);
      } }, `Tidy ${plural(r.count, 'thing')}`),
    ], { wide: true });
  };

  // ---- find and replace in this chapter (Ctrl+F). Matches are marked in the copy behind the text, so
  // the writing box keeps its own selection and Undo; replacing types into it, so Ctrl+Z undoes it. ----
  const findOpts = { matchCase: pref('findCase', false), wholeWord: pref('findWord', false) };
  let found = [];
  let current = -1;
  const findInput = h('input', { type: 'text', class: 'find-input', placeholder: 'Find in this chapter', 'aria-label': 'Find in this chapter', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const replaceInput = h('input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', autocomplete: 'off', spellcheck: 'false' });
  const findCount = h('span', { class: 'find-count small', 'aria-live': 'polite' });
  const findOption = (key, prefKey, label) => h('label', { class: 'inline small' }, h('input', { type: 'checkbox', checked: findOpts[key], onchange: (ev) => { findOpts[key] = ev.target.checked; setPref(prefKey, ev.target.checked); runFind(found[current] ? found[current].start : area.selectionStart); } }), label);
  const iconButton = (name, label, onclick) => h('button', { type: 'button', class: 'tool', 'aria-label': label, title: label, onclick }, icon(name));
  const replaceRow = h('div', { class: 'find-row replace-row', hidden: true }, replaceInput,
    h('button', { type: 'button', class: 'plain shrink small-button', onclick: () => replaceCurrent() }, 'Replace'),
    h('button', { type: 'button', class: 'plain shrink small-button', onclick: () => replaceEverything() }, 'Replace all'));
  const replaceToggle = h('button', { type: 'button', class: 'tool', 'aria-expanded': 'false', title: 'Show replace', onclick: () => { showReplace(replaceRow.hidden); (replaceRow.hidden ? findInput : replaceInput).focus(); } }, icon('replace'), h('span', { class: 'tool-label' }, 'Replace'));
  const findBar = h('div', { class: 'find-bar', role: 'search', 'aria-label': 'Find and replace in this chapter', hidden: true },
    h('div', { class: 'find-row' }, h('div', { class: 'find-field' }, findInput, findCount),
      iconButton('up', 'Previous match (Shift+Enter)', () => step(-1)),
      iconButton('down', 'Next match (Enter)', () => step(1)),
      replaceToggle,
      iconButton('close', 'Close (Esc)', () => closeFind())),
    replaceRow,
    h('div', { class: 'find-row find-options' },
      findOption('matchCase', 'findCase', 'Match case'),
      findOption('wholeWord', 'findWord', 'Whole word'),
      h('a', { class: 'small', href: `#/novel/${slug}/find`, onclick: () => { try { sessionStorage.setItem('osa.find', JSON.stringify({ query: findInput.value, replacement: replaceInput.value, ...findOpts })); } catch {} } }, 'In the whole novel')));
  const showReplace = (on) => { replaceRow.hidden = !on; replaceToggle.setAttribute('aria-expanded', String(on)); };
  const showMatches = (scroll = true) => {
    marks.length = 0;
    found.forEach((m, i) => marks.push({ ...m, current: i === current }));
    drawMirror();
    const q = findInput.value;
    findCount.textContent = !q ? '' : !found.length ? 'No matches' : `${current + 1} of ${found.length.toLocaleString()}${found.length >= 5000 ? '+' : ''}`;
    findCount.classList.toggle('none', Boolean(q) && !found.length);
    const el = scroll && mirror.querySelector('mark.current');
    if (el) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  // Find again; the current match becomes the first one at or after `near`.
  function runFind(near = 0, scroll = true) {
    found = Editing.findAll(area.value, findInput.value, findOpts);
    current = found.length ? Math.max(0, found.findIndex((m) => m.start >= near)) : -1;
    showMatches(scroll);
  }
  function step(dir) {
    if (!found.length) return;
    current = (current + dir + found.length) % found.length;
    showMatches();
  }
  function openFind(withReplace = false) {
    const picked = area.value.slice(area.selectionStart, area.selectionEnd);
    if (picked && picked.length < 100 && !picked.includes('\n')) findInput.value = picked;
    findBar.hidden = false;
    if (withReplace) showReplace(true);
    findInput.focus();
    findInput.select();
    runFind(area.selectionStart);
  }
  function closeFind() {
    const m = found[current];
    findBar.hidden = true;
    found = []; current = -1;
    marks.length = 0;
    drawMirror();
    area.focus();
    if (m) area.setSelectionRange(m.start, m.end);
  }
  function replaceCurrent() {
    const m = found[current];
    if (!m) return findInput.focus();
    const v = area.value;
    const out = Editing.replaceOne(v, m.start, findInput.value, replaceInput.value, findOpts);
    if (out === null) return runFind(m.start);
    untyped(v, out);
    typeInto(area, m.start, m.end, out.slice(m.start, out.length - (v.length - m.end))); // runs the search again
    replaceInput.focus();
    showMatches();
  }
  async function replaceEverything() {
    if (!found.length) return toast(findInput.value ? 'Nothing matches, so nothing was replaced.' : 'Type what to find first.');
    await keepVersion('replace');
    const v = area.value;
    found = Editing.findAll(v, findInput.value, findOpts);
    if (!found.length) return;
    const r = Editing.replaceAll(v, findInput.value, replaceInput.value, findOpts);
    // Only the stretch from the first match to the last changes, as one step for Undo.
    const a = found[0].start;
    const b = found[found.length - 1].end;
    untyped(v, r.text);
    typeInto(area, a, b, r.text.slice(a, r.text.length - (v.length - b)));
    replaceInput.focus();
    toast(`Replaced ${plural(r.count, 'match', 'matches')}. ${keyName('Z')} in the text puts them back.`);
  }
  findInput.addEventListener('input', () => runFind(area.selectionStart));
  const findKeys = (ev, onEnter) => {
    if (ev.key === 'Enter') { ev.preventDefault(); onEnter(ev); }
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeFind(); }
  };
  findInput.addEventListener('keydown', (ev) => findKeys(ev, () => step(ev.shiftKey ? -1 : 1)));
  replaceInput.addEventListener('keydown', (ev) => findKeys(ev, () => (ev.ctrlKey || ev.metaKey ? replaceEverything() : replaceCurrent())));

  // ---- focus mode: just the words, centred; Esc leaves ----
  // A toolbar button: an icon, with its name for screen readers and as a tooltip.
  const tool = (name, label, onclick, extra = {}) => h('button', { type: 'button', class: 'tool', 'aria-label': label, title: extra.title || label, onclick, ...extra }, icon(name), h('span', { class: 'sr-only' }, label));
  const focusButton = tool('focus', 'Focus', () => setFocus(!document.body.classList.contains('focus-mode')), { title: 'Focus mode: hide everything but the text', 'aria-pressed': 'false' });
  const typewriterButton = tool('typewriter', 'Typewriter', () => {
    typewriter = !typewriter; setPref('typewriter', typewriter);
    typewriterButton.setAttribute('aria-pressed', String(typewriter));
    document.body.classList.toggle('typewriter', typewriter);
    area.focus(); followCaret();
  }, { class: 'tool only-focus', title: 'Typewriter scrolling: keep the line you are writing in the middle of the screen', 'aria-pressed': String(typewriter) });
  const leaveFocus = h('button', { type: 'button', class: 'plain leave-focus', onclick: () => setFocus(false) }, 'Leave focus mode', h('kbd', {}, 'Esc'));
  function setFocus(on) {
    document.body.classList.toggle('focus-mode', on);
    document.body.classList.toggle('typewriter', on && typewriter);
    focusButton.setAttribute('aria-pressed', String(on));
    if (on) { area.focus(); followCaret(); } else focusButton.focus();
  }

  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formatting and tools' },
    h('div', { class: 'tool-group' },
      h('button', { type: 'button', title: `Bold (${keyName('B')})`, 'aria-label': 'Bold', onclick: style('**') }, h('b', {}, 'B')),
      h('button', { type: 'button', title: `Italic (${keyName('I')})`, 'aria-label': 'Italic', onclick: style('*') }, h('i', {}, 'I')),
      h('button', { type: 'button', title: `Underline (${keyName('U')})`, 'aria-label': 'Underline', onclick: style('++') }, h('u', {}, 'U')),
      h('span', { class: 'sep', 'aria-hidden': 'true' }),
      tool('heading', 'Heading', prefixLines('# ')),
      tool('scene', 'Scene break', insertLine('* * *')),
      tool('letter', 'Letter or message', prefixLines('> '), { title: 'A set-apart block: letters, signs, messages, status windows' }),
      isNotice ? null : tool('picture', 'Picture', () => { picBox.hidden = false; picFile.focus(); })),
    h('div', { class: 'tool-group' },
      tool('find', 'Find', () => (findBar.hidden ? openFind() : closeFind()), { title: `Find and replace (${keyName('F')})` }),
      tool('tidy', 'Tidy', tidyNow, { title: 'Tidy punctuation: curly quotes, em dashes and ellipses' }),
      tool('history', 'History', showHistory, { title: 'History: earlier versions of this chapter' }),
      typewriterButton,
      focusButton));

  // Keyboard shortcuts while this page is open.
  area.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey) return;
    const marker = { b: '**', i: '*', u: '++' }[ev.key.toLowerCase()];
    if (marker) { ev.preventDefault(); style(marker)(); }
  });
  onPage(document, 'keydown', (ev) => {
    if (document.querySelector('dialog[open]')) return;
    if (ev.key === 'Escape' && !findBar.hidden) { ev.preventDefault(); closeFind(); return; }
    if (ev.key === 'Escape' && document.body.classList.contains('focus-mode')) { ev.preventDefault(); setFocus(false); return; }
    const mod = ev.ctrlKey || ev.metaKey;
    // Ctrl+F: find. Ctrl+H (⌘⌥F on a Mac): find and replace. Ctrl+G / Shift+Ctrl+G: next / previous.
    if (mod && !ev.altKey && !ev.shiftKey && ev.code === 'KeyF') { ev.preventDefault(); openFind(); }
    else if ((mod && ev.altKey && ev.code === 'KeyF') || (!IS_MAC && ev.ctrlKey && !ev.altKey && ev.code === 'KeyH')) { ev.preventDefault(); openFind(true); }
    else if (mod && !ev.altKey && ev.code === 'KeyG' && !findBar.hidden) { ev.preventDefault(); step(ev.shiftKey ? -1 : 1); }
  });

  // ---- when can readers read it? ----
  const releaseBox = h('div', {});
  // The button in the top bar says where the chapter stands; pressing it opens the choices.
  const stateButton = h('button', { type: 'button', class: 'state', 'aria-expanded': 'false', onclick: () => showSettings(!page.classList.contains('show-settings')) });
  const drawState = () => {
    const later = isFuture(e.published);
    const day = e.published && new Date(e.published).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    fill(stateButton, icon(later ? 'clock' : e.published ? 'check' : 'calendar'), h('span', {}, !e.published ? 'Release' : later ? `Out ${day}` : 'Out'));
    stateButton.classList.toggle('plain', Boolean(e.published));
  };
  const drawRelease = () => {
    drawState();
    const mode = !e.published ? 'draft' : isFuture(e.published) ? 'later' : 'now';
    const when = h('input', { type: 'datetime-local', 'aria-label': 'Date and time', value: toLocalInput(e.published), oninput: (ev) => { if (ev.target.value) { e.published = fromLocalInput(ev.target.value); markDirty(); drawState(); } } });
    fill(releaseBox,
      radio('rel', mode === 'draft', 'Not yet', () => { e.published = null; markDirty(); drawRelease(); }, 'Keep it as a draft. Drafts are never published.'),
      radio('rel', mode === 'now', mode === 'now' && e.published ? `Published (${fmtDate(e.published)})` : 'Now', () => { e.published = nowLocal(); markDirty(); drawRelease(); }, 'Readers get it the next time you publish.'),
      radio('rel', mode === 'later', 'Later, on a date I choose', () => { const d = new Date(Date.now() + 864e5); d.setHours(18, 0, 0, 0); e.published = fromLocalInput(toLocalInput(d.toISOString())); markDirty(); drawRelease(); }, 'The text stays private until then.'),
      mode !== 'draft' ? h('div', { class: 'indent' }, field(mode === 'later' ? 'Goes out on' : 'Published on', when, `Your time zone (UTC${offsetText()}).${mode === 'later' ? ' Remember to publish again after this time.' : ''}`)) : null);
  };

  // ---- who can read it? ----
  const accessBox = h('div', {});
  const waysOut = h('div', { class: 'small' });
  const drawWays = () => {
    if (e.access !== 'locked') return fill(waysOut);
    const { ways, buyable } = waysFor(proj, e);
    fill(waysOut, buyable ? h('p', {}, h('strong', {}, 'Readers can: '), waysText(ways).join(' · ')) : h('p', { class: 'bad-text' }, 'Nobody can buy it yet. Give it a price here, or add a membership or other offer under “Selling”.'));
  };
  // Small chapter prices: what card fees leave, and a one-tap bundle (app.js feeNote, bundleButton).
  const otherWays = () => waysFor(proj, e).ways.filter((w) => w.offer && !['tip', 'wait'].includes(w.offer.type));
  const chapterGuard = () => ({
    info: feeInfo(slug),
    what: 'this chapter',
    advice: () => {
      const others = otherWays();
      return others.length ? `Readers can also get it with “${others[0].offer.title}”, so this price is only one way in.` : 'Readers usually buy cheap chapters in bundles or through a subscription; coins are coming later.';
    },
    action: () => (otherWays().length ? null : bundleButton(proj, slug, e, drawAccess)),
  });
  const drawAccess = () => {
    if (isNotice) return;
    const locked = e.access === 'locked';
    e.price = e.price || [];
    fill(accessBox,
      radio('acc', !locked, 'Everyone, for free', () => { e.access = 'free'; markDirty(); drawAccess(); }),
      radio('acc', locked, 'Only paying readers for now (early access)', () => { e.access = 'locked'; markDirty(); drawAccess(); }, 'Readers who pay (or wait) read it first. It can become free for everyone later.'),
      locked ? h('div', { class: 'indent' },
        field('Price to buy just this chapter', priceEditor(e.price, drawWays, chapterGuard()), 'Optional if a membership or other offer covers it.'),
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
    h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'More options'), h('span', { class: 'hint' }, isNotice ? 'Notes' : 'Teaser, number, volume, warnings, notes')),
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

  // Only the page and the words, until something else is asked for: the preview beside the text (in its
  // place on a phone), and the settings in a drawer.
  const page = h('div', { class: 'editor-page' });
  const previewButton = h('button', { type: 'button', class: 'plain preview-toggle', title: 'See it as readers will', 'aria-pressed': 'false', onclick: () => showPreview(!page.classList.contains('show-preview')) }, icon('eye'), h('span', {}, 'Preview'));
  function showPreview(on) {
    page.classList.toggle('show-preview', on);
    previewButton.setAttribute('aria-pressed', String(on));
    if (innerWidth >= 1024) setPref('preview', on);
  }
  function showSettings(on) {
    page.classList.toggle('show-settings', on);
    stateButton.setAttribute('aria-expanded', String(on));
    if (on) drawer.focus({ preventScroll: true }); else stateButton.focus({ preventScroll: true });
  }
  const drawer = h('aside', { class: 'settings-area', 'aria-label': 'Chapter settings', tabindex: '-1' },
    h('div', { class: 'drawer-head' }, h('h2', {}, isNotice ? 'About this news' : 'About this chapter'), h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close the settings', onclick: () => showSettings(false) }, icon('x'))),
    settings,
    h('button', { type: 'button', class: 'link-button danger-text', onclick: del }, isNotice ? 'Delete this news' : 'Delete this chapter'));
  fill(page,
    h('section', { class: 'write-area', 'aria-label': 'Write' },
      h('div', { class: 'sheet' },
        h('p', { class: 'entry-kind' }, isNotice ? 'News for readers' : entryLabel(e)),
        titleBox,
        h('div', { class: 'paper' }, h('div', { class: 'paper-head' }, toolbar, findBar),
          h('div', { class: 'story-box' }, mirror, area)),
        picBox, problems)),
    h('section', { class: 'preview-area', 'aria-label': 'Preview' }, h('h2', { class: 'preview-title' }), preview, h('p', { class: 'small muted' }, readTime)),
    drawer);
  document.body.classList.add('writing');
  onPage(document, 'keydown', (ev) => { if (ev.key === 'Escape' && page.classList.contains('show-settings') && !document.querySelector('dialog[open]')) showSettings(false); });

  fill($app,
    h('header', { class: 'editor-top' },
      h('a', { class: 'back', href: `#/novel/${slug}`, 'aria-label': `Back to ${proj.novel.title}` }, icon('back'), h('span', {}, proj.novel.title)),
      h('h1', { class: 'sr-only' }, entryLabel(e), ': ', heading),
      saveStatus(),
      previewButton,
      stateButton),
    page,
    leaveFocus,
    h('div', { class: 'editor-bar' },
      h('span', { class: 'bar-words small muted' }, wordsNow, h('span', { class: 'session-part' }, ' · ', sessionWords), todayWords), h('span', { class: 'grow' }), targetBox));
  if (innerWidth >= 1024 && pref('preview', false)) showPreview(true);
  drawRelease();
  drawAccess();
  drawMirror();
  refresh();
  api('GET', `api/journal/${localDay()}`).then(drawToday, () => {});
  if (!t.text && /^(Chapter \d+|News|Side story)$/.test(e.title)) { titleBox.focus(); titleBox.select(); }
  // Arriving from the novel's find page: show that match.
  let jump = null;
  try { jump = JSON.parse(sessionStorage.getItem('osa.jump')); sessionStorage.removeItem('osa.jump'); } catch {}
  if (jump && jump.id === id && jump.query) {
    findInput.value = jump.query;
    replaceInput.value = jump.replacement || '';
    findOpts.matchCase = Boolean(jump.matchCase);
    findOpts.wholeWord = Boolean(jump.wholeWord);
    for (const [i, box] of [...findBar.querySelectorAll('.find-options input')].entries()) box.checked = i === 0 ? findOpts.matchCase : findOpts.wholeWord;
    findBar.hidden = false;
    if (jump.replacement) showReplace(true);
    runFind(Number(jump.start) || 0);
    findInput.focus({ preventScroll: true });
  }
}
