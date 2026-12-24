'use strict';
// Import a manuscript: a .txt, .md, .html, Word .docx or .epub file becomes Serial Markdown blocks
// (paragraphs, headings, scene breaks, set-apart blocks), ready to be split into chapters
// (lib/import-split.js) and saved as drafts. Runs the same in both versions (no Node built-ins).
//
// Made for files nobody vouches for: sizes are capped before and while unpacking (lib/inflate.js),
// scripts, styles and anything else that isn't text are dropped (never run, never kept as markup), and
// characters the text format would read as styling are escaped so the words come out as written.
// Pictures aren't imported: the author adds them again with "Add picture", which cleans them.
//
// readManuscript(name, bytes) -> { format, title, blocks: [string], fileStarts: [block index], pictures, notes: [string] }

const { openZip } = require('./inflate');

const MAX_FILE = 30 * 1024 * 1024; // what may be uploaded
const MAX_TEXT = 12 * 1024 * 1024; // characters of text once read (a very long novel is ~3 million)
const ZIP_LIMITS = { maxEntries: 5000, maxEntry: 24 * 1024 * 1024, maxTotal: 64 * 1024 * 1024 };

const fail = (message) => Object.assign(new Error(message), { status: 400 });

// ---------- text ----------

function decodeText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\uFEFF/, ''); } catch {}
  try { return new TextDecoder('windows-1252').decode(b); } catch { return new TextDecoder('utf-8').decode(b); }
}

// Invisible characters that only cause trouble (soft hyphens, zero-width spaces, controls), dropped.
// eslint-disable-next-line no-control-regex
const JUNK = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B\u2060\uFEFF]/g;

// A line made only of decoration (* * *, ***, ###, ~~~, ◆, ⁂, ———) is a scene break.
const BREAK_LINE = /^[\s*#~•·◆◇♦❖⁂§=_—–\-]{1,40}$/;
const isBreakLine = (s) => {
  const t = String(s).replace(/\s/g, '');
  return BREAK_LINE.test(s) && (t.length >= 3 || /[⁂§◆◇♦❖•]/.test(t)) && !/^#{1,3} \S/.test(s);
};
// A line break inside a paragraph, until the paragraph's spaces are tidied (then "\" + newline).
const BR = '\uE000';

// A small reading above characters (text 6.5). It travels between three marks, so styling and escaping leave
// it alone. One the format can't hold becomes "characters (reading)".
const [OPEN, BAR, CLOSE] = ['\uE001', '\uE002', '\uE003'];
const PRIVATE = /[\uE000-\uE003]/g;
const WIDE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u{20000}-\u{3FFFF}]/u;
function withReading(base, reading) {
  const [b, r] = [base, reading].map((s) => s.replace(PRIVATE, '').replace(/\s+/g, ' ').trim());
  if (!b || !r) return b || r;
  return /[{}|\\]/.test(b + r) || !WIDE.test(b + r) ? `${b} (${r})` : `${OPEN}${b}${BAR}${r}${CLOSE}`;
}
const showReadings = (s) => s.replaceAll(OPEN, '{').replaceAll(BAR, '|').replaceAll(CLOSE, '}');

const finishLines = (text) => showReadings(text).split(BR).map((l) => l.trim()).join('\\\n').replace(/^(\\\n)+|(\\\n)+$/g, '').trim();

// Characters Serial Markdown reads as styling are escaped, so text from HTML and Word shows as written.
function escapeInline(s) {
  return s.replace(/\\(?=[\\*+#>![\](){|}\-_`])/g, '\\\\').replace(/\*/g, '\\*').replace(/\+\+/g, '\\+\\+').replace(/\{(?=[^{}|\\\n]+\|[^{}|\\\n]+\})/g, '\\{');
}
function escapeLineStart(line) {
  if (/^ {0,3}(#{1,3} |>|!\[)/.test(line)) return line.replace(/^( *)([#>!])/, '$1\\$2');
  if (/^ *[-*](?: *[-*]){2,} *$/.test(line)) return `\\${line.trimStart()}`;
  return line;
}

// ---------- HTML and XHTML (web pages, e-books) ----------

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', copy: '©', reg: '®', trade: '™', deg: '°', middot: '·', bull: '•',
  shy: '', zwj: '\u200D', zwnj: '\u200C', times: '×', divide: '÷', para: '¶', sect: '§', dagger: '†', Dagger: '‡', prime: '′', Prime: '″',
};
const decodeEntities = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,30});/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  }
  return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
});

const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'figure', 'figcaption', 'pre', 'address', 'center', 'body', 'html', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'br']);
const STYLE_TAGS = { em: '*', i: '*', cite: '*', var: '*', dfn: '*', strong: '**', b: '**', u: '++', ins: '++' };
// Whole elements whose content is never text for readers.
const DROP = /<(script|style|template|noscript|iframe|object|embed|svg|math|head|canvas|audio|video|select|textarea|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

// Inline pieces with styles -> Serial Markdown: markers hug the words, empty styling disappears.
function styled(segments) {
  const merged = [];
  for (const s of segments) {
    const last = merged[merged.length - 1];
    if (last && last.b === s.b && last.i === s.i && last.u === s.u) last.text += s.text;
    else merged.push({ ...s });
  }
  return merged.map((s) => {
    const open = (s.b && s.i ? '***' : s.b ? '**' : s.i ? '*' : '') + (s.u ? '++' : '');
    const text = escapeInline(s.text);
    if (!open || !text.trim()) return text;
    const close = (s.u ? '++' : '') + (s.b && s.i ? '***' : s.b ? '**' : s.i ? '*' : '');
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    return `${lead}${open}${core}${close}${trail}`;
  }).join('');
}

// One HTML document -> blocks. Returns { title, blocks, pictures }.
function htmlBlocks(html) {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  let src = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(DROP, ' ');
  const pictures = (src.match(/<img\b/gi) || []).length + (src.match(/<image\b/gi) || []).length;
  src = src.replace(/^[\s\S]*?<body\b[^>]*>/i, '');
  const blocks = [];
  let segs = [];
  let heading = 0;
  let quote = 0;
  const style = { b: 0, i: 0, u: 0 };
  const add = (text) => { if (text) segs.push({ text, b: style.b > 0, i: style.i > 0, u: style.u > 0 }); };
  let ruby = null; // inside <ruby>: { base, reading, at: which of them the text belongs to }
  const endReading = () => { if (ruby) add(withReading(ruby.base, ruby.reading)); ruby = ruby && { base: '', reading: '', at: 'base' }; };
  const flush = () => {
    endReading();
    ruby = null;
    const raw = segs.map((x) => x.text).join('').replace(/[\s\uE000]+/g, ' ').trim();
    const text = finishLines(styled(segs).replace(/[ \t\r\n]+/g, ' '));
    segs = [];
    if (!text) return;
    if (!heading && isBreakLine(raw)) { blocks.push('* * *'); return; }
    if (heading) blocks.push(`${'#'.repeat(Math.min(3, heading))} ${text.replace(/\\\n/g, ' ')}`);
    else {
      const lines = text.split('\n').map(escapeLineStart);
      blocks.push(quote ? lines.map((l) => `> ${l}`).join('\n') : lines.join('\n'));
    }
  };
  const re = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*>|([^<]+)|(<)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[2] !== undefined || m[3] !== undefined) {
      const t = decodeEntities(m[2] !== undefined ? m[2] : '<').replace(JUNK, '').replace(PRIVATE, '');
      if (!ruby) add(t);
      else if (ruby.at) ruby[ruby.at] += t;
      continue;
    }
    const closing = m[0][1] === '/';
    const tag = m[1].toLowerCase().replace(/^.*:/, '');
    if (STYLE_TAGS[tag]) {
      const k = STYLE_TAGS[tag] === '**' ? 'b' : STYLE_TAGS[tag] === '*' ? 'i' : 'u';
      style[k] = Math.max(0, style[k] + (closing ? -1 : 1));
      continue;
    }
    if (tag === 'ruby') { endReading(); ruby = closing ? null : { base: '', reading: '', at: 'base' }; continue; }
    if (ruby && tag === 'rt') { if (closing) endReading(); else ruby.at = 'reading'; continue; }
    if (ruby && tag === 'rp') { ruby.at = closing ? 'base' : null; continue; } // the brackets for old browsers
    if (tag === 'br') { segs.push({ text: BR, b: false, i: false, u: false }); continue; }
    if (!BLOCK_TAGS.has(tag)) continue;
    flush();
    if (tag === 'hr' && !closing) blocks.push('* * *');
    if (/^h[1-6]$/.test(tag)) heading = closing ? 0 : Number(tag[1]);
    if (tag === 'blockquote') quote = Math.max(0, quote + (closing ? -1 : 1));
  }
  flush();
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim() : '';
  return { title, blocks, pictures };
}

// ---------- Word (.docx) ----------

const attr = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag); return m ? decodeEntities(m[1]) : null; };
const isOn = (xml, el) => {
  const m = new RegExp(`<w:${el}(?:\\s[^>]*)?/?>`).exec(xml);
  if (!m) return false;
  const v = attr(m[0], 'w:val');
  return v === null || !/^(0|false|off|none)$/i.test(v);
};

// <w:ruby> holds runs of its own. One piece takes its place: <w:reading>, with its words between our marks.
function docxReadings(xml) {
  const words = (s) => (s.match(/<w:t\b[^>]*>[^<]*/g) || []).map((t) => decodeEntities(t.replace(/^[^>]*>/, ''))).join('').replace(JUNK, '');
  return xml.split('</w:ruby>').map((part, i, all) => {
    const from = i === all.length - 1 ? -1 : part.lastIndexOf('<w:ruby>');
    if (from < 0) return part;
    const inside = part.slice(from);
    const base = inside.indexOf('<w:rubyBase>');
    return base < 0 ? part : `${part.slice(0, from)}<w:reading>${withReading(words(inside.slice(base)), words(inside.slice(0, base))).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:reading>`;
  }).join('');
}

function docxBlocks(zip) {
  const doc = zip.get('word/document.xml');
  if (!doc) throw fail('This Word file has no text in it (word/document.xml is missing).');
  const xml = new TextDecoder('utf-8').decode(doc);
  if (xml.length > MAX_TEXT * 4) throw fail('This document is too big to import.');
  // Paragraph styles: id -> heading level (from the style's name or its outline level).
  const levels = new Map();
  const titleStyles = new Set(['Title']);
  const tocStyles = new Set();
  const stylesBytes = zip.get('word/styles.xml');
  if (stylesBytes) {
    const styles = new TextDecoder('utf-8').decode(stylesBytes);
    for (const s of styles.match(/<w:style\b[\s\S]*?<\/w:style>/g) || []) {
      const id = attr(s.slice(0, s.indexOf('>') + 1), 'w:styleId');
      const nameTag = /<w:name\b[^>]*>/.exec(s);
      const name = nameTag ? attr(nameTag[0], 'w:val') || '' : '';
      const outline = /<w:outlineLvl\b[^>]*>/.exec(s);
      const h = /^heading\s*(\d)$/i.exec(name);
      if (h) levels.set(id, Number(h[1]));
      else if (outline) levels.set(id, Number(attr(outline[0], 'w:val')) + 1);
      if (/^title$/i.test(name)) titleStyles.add(id);
      if (/^toc\s*\d|^toc heading$|^table of contents$/i.test(name)) tocStyles.add(id);
    }
  }
  const body = docxReadings(xml).replace(/<w:del\b[\s\S]*?<\/w:del>/g, '').replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, '');
  const blocks = [];
  let title = '';
  const pictures = (body.match(/<w:drawing\b/g) || []).length + (body.match(/<w:pict\b/g) || []).length;
  for (const p of body.match(/<w:p\b[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g) || []) {
    const pPr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(p);
    const styleTag = pPr && /<w:pStyle\b[^>]*>/.exec(pPr[1]);
    const styleId = styleTag ? attr(styleTag[0], 'w:val') : null;
    if (styleId && (tocStyles.has(styleId) || /^TOC/i.test(styleId))) continue; // a table of contents
    const outline = pPr && /<w:outlineLvl\b[^>]*>/.exec(pPr[1]);
    let level = styleId && levels.has(styleId) ? levels.get(styleId) : outline ? Number(attr(outline[0], 'w:val')) + 1 : 0;
    if (!(level >= 1 && level <= 9)) level = 0;
    const segs = [];
    for (const r of p.match(/<w:r\b[\s\S]*?<\/w:r>/g) || []) {
      const rPr = (/<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(r) || [])[1] || '';
      const style = { b: isOn(rPr, 'b'), i: isOn(rPr, 'i'), u: isOn(rPr, 'u') };
      for (const piece of r.match(/<w:reading>[^<]*|<w:t\b[^>]*>[\s\S]*?<\/w:t>|<w:t\b[^>]*\/>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<w:cr\b[^>]*\/>|<w:noBreakHyphen\b[^>]*\/>/g) || []) {
        if (piece.startsWith('<w:tab')) segs.push({ text: ' ', b: false, i: false, u: false });
        else if (piece.startsWith('<w:br') || piece.startsWith('<w:cr')) { if (!/w:type="(page|column)"/.test(piece)) segs.push({ text: BR, b: false, i: false, u: false }); }
        else if (piece.startsWith('<w:reading>')) segs.push({ text: decodeEntities(piece.slice(11)), ...style });
        else if (piece.startsWith('<w:noBreakHyphen')) segs.push({ text: '-', ...style });
        else {
          const t = decodeEntities(piece.replace(/^<w:t\b[^>]*>|<\/w:t>$|^<w:t\b[^>]*\/>$/g, '')).replace(JUNK, '').replace(PRIVATE, '');
          if (t) segs.push({ text: t, ...style });
        }
      }
    }
    const raw = segs.map((x) => x.text).join('').replace(/[\s\uE000]+/g, ' ').trim();
    const text = finishLines(styled(segs).replace(/[ \t]+/g, ' '));
    if (!text) continue;
    if (styleId && titleStyles.has(styleId) && !title && !blocks.length) { title = text.replace(/\\\n/g, ' ').replace(/\\(.)/g, '$1'); continue; }
    if (level) blocks.push(`${'#'.repeat(Math.min(3, level))} ${text.replace(/\\\n/g, ' ')}`);
    else if (isBreakLine(raw)) blocks.push('* * *');
    else blocks.push(text.split('\n').map(escapeLineStart).join('\n'));
  }
  const core = zip.get('docProps/core.xml');
  if (!title && core) {
    const m = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(new TextDecoder('utf-8').decode(core));
    if (m) title = decodeEntities(m[1]).trim();
  }
  return { title, blocks, pictures };
}

// ---------- EPUB ----------

function resolvePath(base, href) {
  const parts = base.split('/').slice(0, -1);
  for (const p of decodeURIComponent(href.split('#')[0]).split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/');
}

function epubBlocks(zip) {
  const container = zip.get('META-INF/container.xml');
  if (!container) throw fail('This e-book is damaged (META-INF/container.xml is missing).');
  const rootTag = /<rootfile\b[^>]*>/.exec(new TextDecoder('utf-8').decode(container));
  const opfPath = rootTag && attr(rootTag[0], 'full-path');
  const opfBytes = opfPath && zip.get(opfPath);
  if (!opfBytes) throw fail('This e-book is damaged (its package file is missing).');
  const opf = new TextDecoder('utf-8').decode(opfBytes);
  const manifest = new Map();
  for (const item of opf.match(/<item\b[^>]*>/g) || []) manifest.set(attr(item, 'id'), { href: attr(item, 'href') || '', type: attr(item, 'media-type') || '', props: attr(item, 'properties') || '' });
  const titleM = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/.exec(opf);
  const blocks = [];
  const fileStarts = [];
  const fileTitles = [];
  let pictures = 0;
  for (const ref of opf.match(/<itemref\b[^>]*>/g) || []) {
    const item = manifest.get(attr(ref, 'idref'));
    if (!item || /nav/.test(item.props) || !/html|xml/.test(item.type)) continue;
    const bytes = zip.get(resolvePath(opfPath, item.href));
    if (!bytes) continue;
    const r = htmlBlocks(decodeText(bytes));
    pictures += r.pictures;
    if (!r.blocks.some((b) => /[\p{L}\p{N}]/u.test(b))) continue; // a cover or a blank page
    fileStarts.push(blocks.length);
    fileTitles.push(r.title);
    blocks.push(...r.blocks);
  }
  return { title: titleM ? decodeEntities(titleM[1].replace(/<[^>]*>/g, '')).trim() : '', blocks, fileStarts, fileTitles, pictures };
}

// ---------- plain text and Markdown ----------

// How Japanese sites write readings and dots in plain text: ｜漢字《かんじ》, 漢字《かんじ》 and 《《word》》.
// Chinese uses 《 》 around titles, so without the ｜ the reading has to be kana.
const japaneseMarks = (s) => s
  .replace(/《《([^《》\n*]{1,60})》》/g, '*$1*')
  .replace(/[｜|]([^｜|《》\n{}\\]{1,40})《([^《》\n{}|\\]{1,60})》/g, (m, base, reading) => (WIDE.test(base + reading) ? `{${base}|${reading}}` : m))
  .replace(/([\u3400-\u9FFF々〆ヶ]{1,20})《([\u3040-\u30FF]{1,60})》/g, '{$1|$2}');

function textBlocks(text, { markdown }) {
  let t = japaneseMarks(text.replace(/\r\n?/g, '\n').replace(JUNK, ''));
  const notes = [];
  if (markdown && /^---\n[\s\S]*?\n---\n/.test(t)) { t = t.replace(/^---\n[\s\S]*?\n---\n/, ''); notes.push('Its header between --- lines was left out (chapter details go in the desk instead).'); }
  const lines = t.split('\n');
  const blank = lines.filter((l) => !l.trim()).length;
  // One paragraph per line, with no blank lines between: each line is its own paragraph. Unless the lines were
  // cut at a fixed width, as old e-mail and typewriter files are: then they belong together.
  const full = lines.filter((l) => l.trim()).map((l) => l.length);
  const cut = full.length > 3 && Math.max(...full) <= 90 && full.filter((n) => n > 50).length > full.length * 0.7;
  const perLine = !markdown && !cut && blank <= lines.length / 10 + 1 && !/\n[ \t]*\n[^\n]/.test(t.trim().slice(0, lines.length > 20 ? 0 : undefined));
  const raw = perLine ? lines : t.split(/\n[ \t]*\n/);
  const blocks = [];
  for (let b of raw) {
    b = b.replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');
    if (!b.trim()) continue;
    // A heading on its own line, straight above its text: two blocks.
    const lines2 = b.split('\n');
    if (markdown && /^ {0,3}#{1,3} \S/.test(lines2[0]) && lines2.length > 1) { blocks.push(lines2[0].trim()); b = lines2.slice(1).join('\n'); }
    if (isBreakLine(b.trim()) && !/\n/.test(b.trim())) { blocks.push('* * *'); continue; }
    blocks.push(markdown ? b : b.split('\n').map((l) => (/^ {0,3}#{1,3} \S/.test(l) ? `\\${l.trimStart()}` : l)).join('\n'));
  }
  return { title: '', blocks, notes };
}

// ---------- all formats ----------

const FORMATS = { txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', html: 'html', htm: 'html', xhtml: 'html', docx: 'docx', epub: 'epub' };
const formatOf = (name) => FORMATS[(/\.([a-z0-9]+)$/i.exec(String(name || '')) || [])[1]?.toLowerCase()] || null;

function readManuscript(name, bytes) {
  const format = formatOf(name);
  if (!format) throw fail('Choose a .txt, .md, .html, .docx (Word) or .epub file. For other formats, save as one of these first (Google Docs, Pages, Scrivener and LibreOffice can all save .docx).');
  if (!bytes || !bytes.length) throw fail('That file is empty.');
  if (bytes.length > MAX_FILE) throw fail(`That file is too big (${Math.round(bytes.length / 1048576)} MB). Import files up to 30 MB; split a bigger manuscript into parts.`);
  let r;
  if (format === 'docx' || format === 'epub') {
    const zip = openZip(bytes, ZIP_LIMITS);
    r = format === 'docx' ? docxBlocks(zip) : epubBlocks(zip);
  } else {
    const text = decodeText(bytes);
    if (text.length > MAX_TEXT) throw fail('That file holds more text than a manuscript could; nothing was imported.');
    r = format === 'html' ? htmlBlocks(text) : textBlocks(text, { markdown: format === 'markdown' });
  }
  const size = r.blocks.reduce((n, b) => n + b.length, 0);
  if (size > MAX_TEXT) throw fail('That file holds more text than a manuscript could; nothing was imported.');
  if (!r.blocks.some((b) => /[\p{L}\p{N}]/u.test(b))) throw fail('No text was found in that file.');
  const notes = [...(r.notes || [])];
  if (r.pictures) notes.push(`${r.pictures === 1 ? 'A picture was' : `${r.pictures} pictures were`} left out. Add pictures again in the chapter with “Add picture”, which removes their hidden details.`);
  return { format, title: (r.title || '').slice(0, 300), blocks: r.blocks, fileStarts: r.fileStarts || [], fileTitles: r.fileTitles || [], notes };
}

module.exports = { readManuscript, htmlBlocks, formatOf, MAX_FILE, escapeInline };
