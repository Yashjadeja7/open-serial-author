'use strict';
// Editing helpers for Serial Markdown text (spec/2-text.md), shared by the chapter editor in the page
// (as window.Editing) and the engine (find and replace across a whole novel). No requires.
//
//   toggleMarker(text, start, end, marker)   bold, italic or underline on a selection (Ctrl+B, I, U)
//   tidy(text)                               curly quotes, em dashes and ellipses; never touches markers
//   findAll, replaceAll, replaceOne, context  find and replace

const WORD_CHAR = /[\p{L}\p{N}_'’]/u;
const SPACE = /\s/;

// ---------- style markers ----------

// How many of `ch` sit right before `i` (or from `i` onwards, if forward), up to 3.
function runOf(text, i, ch, forward) {
  let n = 0;
  if (forward) while (n < 3 && text[i + n] === ch) n++;
  else while (n < 3 && text[i - 1 - n] === ch) n++;
  return n;
}

// Add or remove `marker` ("**" bold, "*" italic, "++" underline) around text[start..end].
// Returns { text, start, end } with the styled words selected. An empty selection inside a word styles
// the word; elsewhere it puts down a pair of markers with the caret between them.
function toggleMarker(text, start, end, marker) {
  if (start === end) {
    let a = start;
    let b = end;
    while (a > 0 && WORD_CHAR.test(text[a - 1])) a--;
    while (b < text.length && WORD_CHAR.test(text[b])) b++;
    if (a === b) {
      const at = start + marker.length;
      return { text: text.slice(0, start) + marker + marker + text.slice(end), start: at, end: at };
    }
    start = a;
    end = b;
  }
  // Markers next to a space can't open or close, so keep spaces (and line ends) outside them.
  while (start < end && SPACE.test(text[start])) start++;
  while (end > start && SPACE.test(text[end - 1])) end--;
  if (start === end) return { text, start, end };

  // Several paragraphs: styles can't cross a blank line, so style each paragraph on its own.
  const inner = text.slice(start, end);
  if (/\n[ \t]*\n/.test(inner)) {
    const pieces = inner.split(/(\n[ \t]*\n\s*)/);
    const out = pieces.map((piece, i) => {
      if (i % 2 === 1 || !piece.trim()) return piece;
      const block = /^( {0,3}(?:#{1,3}[ \t]+|>[ \t]?))?([\s\S]*)$/.exec(piece);
      return (block[1] || '') + marker + block[2] + marker;
    }).join('');
    return { text: text.slice(0, start) + out + text.slice(end), start, end: start + out.length };
  }

  // The selection may include markers already ("**word**"): look at the words inside them.
  if (marker === '++') {
    if (inner.length > 4 && inner.startsWith('++') && inner.endsWith('++')) { start += 2; end -= 2; }
    const on = text.slice(start - 2, start) === '++' && text.slice(end, end + 2) === '++';
    if (on) return { text: text.slice(0, start - 2) + text.slice(start, end) + text.slice(end + 2), start: start - 2, end: end - 2 };
    return { text: text.slice(0, start) + '++' + text.slice(start, end) + '++' + text.slice(end), start: start + 2, end: end + 2 };
  }
  const lead = runOf(text, start, '*', true);
  const trail = runOf(text, end, '*', false);
  const inside = Math.min(lead, trail);
  if (inside && end - start > inside * 2) { start += inside; end -= inside; }
  const r = Math.min(runOf(text, start, '*', false), runOf(text, end, '*', true));
  const italic = r === 1 || r === 3;
  const bold = r >= 2;
  const n = marker.length; // 1 for italic, 2 for bold
  const on = n === 1 ? italic : bold;
  if (on) return { text: text.slice(0, start - n) + text.slice(start, end) + text.slice(end + n), start: start - n, end: end - n };
  return { text: text.slice(0, start) + marker + text.slice(start, end) + marker + text.slice(end), start: start + n, end: end + n };
}

// ---------- tidy punctuation ----------

const SCENE_BREAK = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,})$/;
const IMAGE_LINE = /^( {0,3}!\[)((?:\\.|[^\]\\])*)(\]\([^()\s]*\)[ \t]*)$/;
// Never changed: web addresses, and HTML-style comments and arrows ("<!--", "-->").
const KEEP = /\bhttps?:\/\/[^\s<>()]+|\bwww\.[^\s<>()]+|<!--|-->/g;
// Before an opening quote: the start of a line, a space, or an opening bracket, dash or quote.
const OPENS_AFTER = /^$|[\s([{“‘—–\-/]/u;
// Words that start with an apostrophe, not an opening quote: ’tis, ’em, ’90s, rock ’n’ roll.
const LEADING_APOSTROPHE = /^(?:\d\d(?:s|\b)|(?:tis|twas|em|cause|til|n|round)\b)/i;
const MARKER = /[*+]/;

function tidyLine(line) {
  if (SCENE_BREAK.test(line)) return null;
  const img = IMAGE_LINE.exec(line);
  if (img) {
    const alt = tidyText(img[2]);
    return alt ? { text: img[1] + alt.text + img[3], parts: [{ t: img[1] }, ...alt.parts, { t: img[3] }] } : null;
  }
  return tidyText(line);
}

// Returns null when nothing changes; otherwise the new text and its parts ({ t } or { t, was }).
function tidyText(s) {
  const keep = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) if (s[i] === '\\' && i + 1 < s.length) { keep[i] = keep[i + 1] = 1; i++; } // "\-" means a real "-"
  for (const m of s.matchAll(KEEP)) keep.fill(1, m.index, m.index + m[0].length);
  const out = s.split(''); // what each character becomes ('' for the rest of a "--" or "...")
  // The character before/after i, looking through style markers: in *"Hi"* the quote opens.
  const prev = (i) => { let j = i - 1; while (j >= 0 && (out[j] === '' || (MARKER.test(s[j]) && !keep[j]))) j--; return j < 0 ? '' : out[j]; };
  const next = (i) => { let j = i + 1; while (j < s.length && MARKER.test(s[j]) && !keep[j]) j++; return j >= s.length ? '' : s[j]; };
  let changed = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (keep[i]) continue;
    if (c === '"') {
      if (/\d'\d+$/.test(s.slice(0, i))) continue; // 5'10": feet and inches, left alone
      const p = prev(i);
      out[i] = OPENS_AFTER.test(p) && p !== '“' ? '“' : '”'; // "" is an empty pair, not two openings
      changed = true;
      continue;
    }
    if (c === "'") {
      const p = prev(i);
      if (/\d/.test(p) && /\d/.test(next(i))) continue; // 5'10: feet and inches, left alone
      out[i] = !OPENS_AFTER.test(p) || p === '‘' ? '’' : LEADING_APOSTROPHE.test(s.slice(i + 1, i + 8)) ? '’' : '‘'; // closing quote or apostrophe: don’t, dogs’
      changed = true;
      continue;
    }
    if (c === '-' || c === '.') {
      let j = i;
      while (j < s.length && s[j] === c && !keep[j]) j++;
      const run = j - i;
      if ((c === '-' && (run === 2 || run === 3)) || (c === '.' && run >= 3)) {
        out[i] = c === '-' ? '—' : '…' + '.'.repeat(run - 3);
        out.fill('', i + 1, j);
        changed = true;
      }
      i = j - 1;
    }
  }
  if (!changed) return null;
  // Parts for showing what changed: runs of unchanged text, and each change with what it was.
  const parts = [];
  let plain = '';
  for (let i = 0; i < s.length; i++) {
    if (out[i] === s[i]) { plain += s[i]; continue; }
    if (out[i] === '') continue;
    let j = i + 1;
    while (j < s.length && out[j] === '') j++;
    if (plain) parts.push({ t: plain });
    plain = '';
    parts.push({ t: out[i], was: s.slice(i, j) });
  }
  if (plain) parts.push({ t: plain });
  return { text: out.join(''), parts };
}

// tidy(text) -> { text, count, lines: [{ n, before, after, parts }] } (only the lines that change).
function tidy(text) {
  const src = String(text || '');
  const lines = src.split('\n');
  const changed = [];
  let count = 0;
  const out = lines.map((line, i) => {
    const r = tidyLine(line);
    if (!r) return line;
    const n = r.parts.filter((p) => p.was !== undefined).length;
    count += n;
    changed.push({ n: i + 1, before: line, after: r.text, parts: r.parts });
    return r.text;
  });
  return { text: out.join('\n'), count, lines: changed };
}

// ---------- find and replace ----------

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A search for `query`. Straight and curly quotes find each other, so "don't" also finds “don’t”.
function matcher(query, { matchCase = false, wholeWord = false } = {}) {
  if (!query) return null;
  let src = [...query].map((c) => (/['’‘]/.test(c) ? "['’‘]" : /["“”]/.test(c) ? '["“”]' : escapeRe(c))).join('');
  if (wholeWord) src = `(?<![\\p{L}\\p{N}_])${src}(?![\\p{L}\\p{N}_])`;
  return new RegExp(src, matchCase ? 'gu' : 'giu');
}

// Every match: [{ start, end }]. Stops at `limit` so a search for "e" stays quick.
function findAll(text, query, opts = {}, limit = 5000) {
  const re = matcher(query, opts);
  const out = [];
  if (!re) return out;
  for (const m of String(text).matchAll(re)) {
    if (!m[0]) break;
    out.push({ start: m.index, end: m.index + m[0].length });
    if (out.length >= limit) break;
  }
  return out;
}

// With "match case" off, the replacement follows each match's capitals, unless it has capitals of its
// own: replacing "jon" with "jonathan" turns "Jon" into "Jonathan" and "JON" into "JONATHAN".
function fitCase(found, replacement, matchCase) {
  if (matchCase || /\p{Lu}/u.test(replacement)) return replacement;
  const letters = found.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return replacement.toUpperCase();
  if (letters && letters[0] !== letters[0].toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  return replacement;
}

function replaceAll(text, query, replacement, opts = {}) {
  const re = matcher(query, opts);
  if (!re) return { text, count: 0 };
  let count = 0;
  const out = String(text).replace(re, (m) => { count++; return fitCase(m, replacement, opts.matchCase); });
  return { text: out, count };
}

// Replace the match that starts at `start`. Returns null if the text there no longer matches.
function replaceOne(text, start, query, replacement, opts = {}) {
  const re = matcher(query, opts);
  if (!re) return null;
  re.lastIndex = start;
  const m = re.exec(text);
  if (!m || m.index !== start) return null;
  return text.slice(0, start) + fitCase(m[0], replacement, opts.matchCase) + text.slice(start + m[0].length);
}

// The words around a match, on its own line, for a list of results: { line, before, match, after }.
function context(text, start, end, size = 48) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = text.indexOf('\n', end);
  if (lineEnd < 0) lineEnd = text.length;
  let a = Math.max(lineStart, start - size);
  let b = Math.min(lineEnd, end + size);
  if (a > lineStart) { const sp = text.indexOf(' ', a); if (sp > 0 && sp < start) a = sp + 1; }
  if (b < lineEnd) { const sp = text.lastIndexOf(' ', b); if (sp >= end) b = sp; }
  const line = text.slice(0, start).split('\n').length;
  return { line, before: (a > lineStart ? '…' : '') + text.slice(a, start), match: text.slice(start, end), after: text.slice(end, b) + (b < lineEnd ? '…' : '') };
}

// Search many chapters at once: [{ id, text }] -> { total, shown, chapters: [{ id, count, matches }] }.
// Every match is counted; only the first `perChapter` in each chapter (and `max` in all) come with their
// surrounding words, so a search for "the" in a long novel stays quick to send and to show.
function searchTexts(list, query, opts = {}, { perChapter = 100, max = 1000 } = {}) {
  let total = 0;
  let shown = 0;
  const chapters = [];
  for (const { id, text } of list) {
    const found = findAll(text, query, opts);
    if (!found.length) continue;
    total += found.length;
    const room = Math.max(0, Math.min(perChapter, max - shown));
    const matches = found.slice(0, room).map(({ start, end }) => ({ start, end, ...context(text, start, end) }));
    shown += matches.length;
    chapters.push({ id, count: found.length, matches });
  }
  return { total, shown, chapters };
}

// ---------- comparing two versions ----------

// The difference between two lists, as runs: [{ op: '=' | '-' | '+', items }]. What both share at the
// start and end is set aside first (most edits are in one place); the rest is compared with a longest
// common subsequence table. If that would be bigger than `limit` cells, the middle comes back as
// "all removed, all added" instead, so comparing never freezes the page.
function diffLists(a, b, limit = 4e6) {
  const runs = [];
  const push = (op, items) => {
    if (!items.length) return;
    const last = runs[runs.length - 1];
    if (last && last.op === op) last.items = last.items.concat(items); else runs.push({ op, items: items.slice() });
  };
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  push('=', a.slice(0, start));
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);
  const n = A.length;
  const m = B.length;
  if (n && m && (n + 1) * (m + 1) <= limit) {
    const W = m + 1;
    const L = new (Math.min(n, m) < 65535 ? Uint16Array : Uint32Array)((n + 1) * W); // L[i][j]: common length of A[i..] and B[j..]
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) L[i * W + j] = A[i] === B[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { push('=', [A[i]]); i++; j++; } else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) { push('-', [A[i]]); i++; } else { push('+', [B[j]]); j++; }
    }
    push('-', A.slice(i));
    push('+', B.slice(j));
  } else {
    push('-', A);
    push('+', B);
  }
  push('=', a.slice(endA));
  return runs;
}

// Chinese and Japanese have no spaces: each character counts (text 1.1).
const countWords = (s) => (String(s).match(/[\u3040-\u9FFF\uF900-\uFAFF]|(?:(?![\u3040-\u9FFF\uF900-\uFAFF])[\p{L}\p{N}])+(?:['’][\p{L}\p{N}]+)*/gu) || []).length;

// What changed from `before` to `after`, paragraph by paragraph, then word by word inside changed ones:
// { added, removed (words), blocks: [{ same: [lines] } or { parts: [{ op, t }] }] }.
function diffText(before, after) {
  const lines = (t) => String(t).replace(/\n+$/, '').split('\n');
  const tokens = (ls) => (ls.length ? ls.join('\n').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\s+|[^\s\p{L}\p{N}]/gu) || [] : []);
  const runs = diffLists(lines(before), lines(after));
  const blocks = [];
  let added = 0;
  let removed = 0;
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k];
    if (r.op === '=') { blocks.push({ same: r.items }); continue; }
    let del = [];
    let ins = [];
    if (r.op === '-') { del = r.items; if (runs[k + 1] && runs[k + 1].op === '+') ins = runs[++k].items; } else ins = r.items;
    const parts = diffLists(tokens(del), tokens(ins), 1e6).map((w) => ({ op: w.op, t: w.items.join('') }));
    // A whole paragraph added or removed: keep it apart from its neighbours.
    if (del.length && ins.length) {
      for (const p of parts) { if (p.op === '-') removed += countWords(p.t); if (p.op === '+') added += countWords(p.t); }
    } else if (del.length) removed += countWords(del.join(' ')); else added += countWords(ins.join(' '));
    blocks.push({ parts });
  }
  return { added, removed, blocks };
}

// ---------- keys and pasting ----------

// In the files a blank line starts a new paragraph. So that nobody has to know that, Enter makes one.
// What to change when Enter is pressed with a..b selected: { from, to, insert }, or null for nothing.
// Shift+Enter ends the line but not the paragraph (a poem, an address).
function enterAt(text, a, b, { shift = false } = {}) {
  const before = text.slice(0, a);
  const line = before.slice(before.lastIndexOf('\n') + 1);
  const quoted = /^>/.test(line);
  if (shift) return line.trim() ? { from: a, to: b, insert: quoted ? '\\\n> ' : '\\\n' } : null;
  if (quoted) {
    if (line.replace(/^>\s*/, '')) return { from: a, to: b, insert: '\n>\n> ' };
    const start = before.replace(/(^|\n)(>[ \t]*\n)*>[ \t]*$/, '').length; // Enter on an empty line leaves the letter
    return { from: start, to: b, insert: start ? '\n\n' : '' };
  }
  if (!line.trim()) { // already on an empty line
    if (!before.trim() || /\n[ \t]*\n[ \t]*$/.test(before)) return a === b ? null : { from: a, to: b, insert: '' };
    return { from: a, to: b, insert: '\n' };
  }
  return { from: a, to: b, insert: '\n\n' };
}
// Backspace at the start of a paragraph joins it to the one before, in one press.
function backAt(text, a, b) {
  if (a !== b) return null;
  const m = /(\S)(\n>[ \t]*\n> |\n\n)$/.exec(text.slice(0, a));
  return m ? { from: a - m[2].length, to: a, insert: '' } : null;
}
// Are lines ended with one Enter, so apps would run them together? Lines cut at a fixed width don't count.
function looseLines(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n');
  const pairs = [...t.matchAll(/([^\n]+)\n(?=([^\n]+))/g)].filter((m) => m[1].trim() && m[2].trim() && !/\\$|^\s*>/.test(m[1]) && !/^\s*>/.test(m[2]));
  if (!pairs.length) return 0;
  const full = t.split('\n').filter((l) => l.trim()).map((l) => l.trim().length);
  const cut = full.length > 3 && Math.max(...full) <= 90 && full.filter((n) => n > 50).length > full.length * 0.6;
  return cut ? 0 : pairs.length;
}
const spreadLines = (text) => text.replace(/([^\n\\])[ \t]*\n(?=[ \t]*[^\s>])/g, (m, last, at) => (/^\s*>/.test(text.slice(text.lastIndexOf('\n', at) + 1, at + 1)) ? m : `${last}\n\n`));
// Plain text from elsewhere, ready to go into a chapter.
function pasted(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[\u200b\ufeff]/g, '');
  return looseLines(t) ? spreadLines(t) : t;
}

// How the text looks while it's being written: bold looks bold, and the marks that make it so fade back.
// Answers the parts that aren't plain, in order: [{ start, end, cls }], cls from b, i, u, h (heading), m (a mark).
function styled(text) {
  const out = [];
  const add = (start, end, cls) => { if (end > start && cls) out.push({ start, end, cls }); };
  let at = 0;
  for (const par of text.split(/(\n[ \t]*\n)/)) {
    const from = at;
    at += par.length;
    if (!/[*+#>[-]/.test(par)) continue;
    if (/^\s*(\*[ \t]*\*[ \t]*\*|-[ \t]*-[ \t]*-)[ \t*-]*\s*$/.test(par)) { add(from, at, 'm'); continue; }
    if (/^\s*!\[[^\]]*\]\([^()\s]*\)\s*$/.test(par)) { add(from, at, 'm'); continue; }
    const on = { b: false, i: false, u: false };
    let head = false;
    const looks = () => [head && 'h', on.b && 'b', on.i && 'i', on.u && 'u'].filter(Boolean).join(' ');
    let i = 0;
    let since = 0;
    const flush = (to) => { add(from + since, from + to, looks()); since = to; };
    const mark = (len) => { flush(i); add(from + i, from + i + len, 'm'); i += len; since = i; };
    while (i < par.length) {
      const rest = par.slice(i, i + 2100);
      if (i === 0 || par[i - 1] === '\n') {
        if (head) { flush(i); head = false; }
        const start = /^ {0,3}(#{1,6}|>)[ \t]+/.exec(rest);
        if (start) { mark(start[0].length); head = start[1] !== '>'; continue; }
      }
      if (par[i] === '\\' && i + 1 < par.length) { i += 2; continue; }
      const run = /^(\*{1,3}|\+\+)/.exec(rest);
      if (!run) { i += 1; continue; }
      const [m] = run;
      const kinds = m === '++' ? ['u'] : m.length === 3 ? ['b', 'i'] : m.length === 2 ? ['b'] : ['i'];
      const before = i ? par[i - 1] : ' ';
      const after = par[i + m.length] || ' ';
      const closes = kinds.every((k) => on[k]) && !/\s/.test(before);
      const opens = !closes && kinds.every((k) => !on[k]) && !/\s/.test(after) && new RegExp(`[^\\s]${m.replace(/[*+]/g, '\\$&')}`).test(par.slice(i + m.length));
      if (!closes && !opens) { i += m.length; continue; }
      if (opens) { mark(m.length); for (const k of kinds) on[k] = true; } else { flush(i); for (const k of kinds) on[k] = false; mark(m.length); }
    }
    flush(par.length);
  }
  return out;
}

module.exports = { styled, enterAt, backAt, looseLines, spreadLines, pasted, toggleMarker, tidy, matcher, findAll, replaceAll, replaceOne, fitCase, context, searchTexts, diffLists, diffText };
