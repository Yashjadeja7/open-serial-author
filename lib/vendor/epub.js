'use strict';
// Reference EPUB 3 builder: turn a novel (or some of its chapters) into an e-book file that any
// e-reader opens (Kobo, Apple Books, Google Play Books, Kindle through "Send to Kindle", Calibre…).
//
//   buildEpub(book) -> Uint8Array (the .epub file)
//
// Pure JavaScript with no Node built-ins, so the same file runs in Node, in browsers and in workers.
// Chapter text is Serial Markdown (spec/2-text.md). It is parsed with the reference parser and written
// out as XHTML built from the parsed structure: nothing in a chapter is ever passed through as markup
// (text §8.1), and the words themselves are never changed (text §2.4).
// The output is deterministic: the same book gives the same bytes, so files can be fingerprinted.
//
// book = {
//   id,                      required: the novel's permanent id (core §2), used as the e-book's identifier
//   title,                   required
//   subtitle, summary, language ('en'), direction ('ltr' | 'rtl'),
//   authors: ['Name', …],   or [{ name }]
//   tags: [], rights: '…', license: { id, url }, source: 'https://… public page',
//   modified: ISO time,      when the book last changed (defaults to the newest chapter's `published`)
//   cover: { bytes, type, alt },
//   chapters: [{
//     id, title, label ('Chapter 3', 'Side Story', …), text (Serial Markdown), published,
//     volume: 'Volume title' (chapters in a row with the same volume are grouped in the contents),
//     notes: [{ text, position: 'before' | 'after' }]   author notes (text §7, links allowed),
//     images: { 'picture.png': { bytes, type } }       pictures the text uses, keyed by the link as written
//   }],
//   generator: 'App name'    optional, written as metadata
// }

const { parse, parseNote } = require('./serial-markdown');

const MEDIA = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
};
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

// ---------- text helpers ----------

// Characters XML 1.0 forbids (controls, unpaired surrogates, U+FFFE/FFFF) are dropped; everything else is kept.
// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const clean = (s) => String(s ?? '').replace(XML_BAD, '');
const esc = (s) => clean(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pad = (n) => String(n).padStart(3, '0');
const authorName = (a) => (typeof a === 'string' ? a : (a && a.name) || '');

// What kind of picture the bytes are, from their first bytes; null for anything EPUB can't show.
function sniff(b) {
  const at = (i, ...v) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  const head = new TextDecoder().decode(b.subarray(0, 512)).replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}

// The picture's type: what the bytes say first, then the stated type, then the link's extension.
function typeOf(file, link = '') {
  if (!file || !file.bytes || !file.bytes.length) return null;
  const sniffed = sniff(file.bytes);
  if (sniffed) return sniffed;
  if (file.type && EXT[file.type.toLowerCase()]) return file.type.toLowerCase();
  const m = /\.([a-z0-9]+)$/i.exec(link.split(/[?#]/)[0]);
  return (m && MEDIA[m[1].toLowerCase()]) || null;
}

// EPUB wants dcterms:modified as CCYY-MM-DDThh:mm:ssZ, in UTC, without fractions.
function epubDate(value) {
  const t = Date.parse(value);
  return new Date(Number.isNaN(t) ? 0 : t).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// A safe file name for the download, from the title: letters (accents dropped from Latin ones), digits and dashes.
function epubFileName(title) {
  const base = String(title || 'novel')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'novel'}.epub`;
}

// ---------- Serial Markdown → XHTML ----------

function inline(nodes) {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text': return esc(n.value);
        case 'ruby': return `<ruby>${esc(n.value)}<rt>${esc(n.reading)}</rt></ruby>`;
        case 'break': return '<br/>';
        case 'italic': return `<em>${inline(n.children)}</em>`;
        case 'bold': return `<strong>${inline(n.children)}</strong>`;
        case 'underline': return `<span class="u">${inline(n.children)}</span>`;
        case 'link': return `<a href="${esc(n.href)}">${inline(n.children)}</a>`;
        default: return '';
      }
    })
    .join('');
}

// Blocks of one chapter. Chapter headings (#, ##, ###) sit under the chapter title, so they become h2–h4.
function blocks(nodes, picture) {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'paragraph': return `<p>${inline(n.children)}</p>`;
        case 'heading': return `<h${n.level + 1}>${inline(n.children)}</h${n.level + 1}>`;
        case 'quote': return `<blockquote>${blocks(n.children, picture)}</blockquote>`;
        case 'scene-break': return '<hr class="scene"/>';
        case 'image': return picture(n);
        default: return '';
      }
    })
    .join('\n');
}

function page({ title, lang, dir, body, type = 'bodymatter' }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(lang)}" lang="${esc(lang)}" dir="${dir}">
<head>
<meta charset="UTF-8"/>
<title>${esc(title)}</title>
<link rel="stylesheet" type="text/css" href="${type === 'nav' ? '' : '../'}style.css"/>
</head>
<body epub:type="${type}">
${body}
</body>
</html>
`;
}

const STYLE = `@charset "UTF-8";
body { margin: 0 5%; line-height: 1.5; }
p { margin: 0; text-indent: 1.5em; }
h1 + p, h2 + p, h3 + p, h4 + p, hr + p, header + p, .note + p, blockquote + p, .picture + p { text-indent: 0; }
header { margin: 2em 0 2.5em; text-align: center; }
header .label { text-indent: 0; font-size: 0.85em; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 0.4em; }
h1 { font-size: 1.6em; line-height: 1.25; margin: 0; }
h2, h3, h4 { margin: 1.5em 0 0.75em; line-height: 1.3; }
.u { text-decoration: underline; }
hr.scene { border: 0; margin: 1.5em 0; text-align: center; }
hr.scene::after { content: "* * *"; letter-spacing: 0.5em; }
blockquote { margin: 1em 1.5em; }
blockquote p { text-indent: 0; margin: 0 0 0.5em; }
.picture { margin: 1.5em 0; text-align: center; text-indent: 0; }
.picture img { max-width: 100%; }
.picture-missing { font-style: italic; text-align: center; text-indent: 0; margin: 1em 0; }
.note { margin: 2em 0; padding: 0.75em 1em; border: 1px solid #999; border-radius: 4px; font-size: 0.92em; }
.note p { text-indent: 0; margin: 0 0 0.5em; }
.note .who { font-weight: bold; margin-bottom: 0.4em; }
.title-page { text-align: center; margin-top: 20%; }
.title-page h1 { font-size: 2em; }
.title-page p { text-indent: 0; }
.title-page .subtitle { font-size: 1.2em; margin-top: 0.5em; }
.title-page .by { margin-top: 2em; font-size: 1.1em; }
.about { margin-top: 3em; text-align: left; }
.about p { text-indent: 0; margin-bottom: 0.75em; }
.small { font-size: 0.85em; }
.cover { margin: 0; padding: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100%; }
`;

// ---------- the book ----------

function buildEpub(book) {
  if (!book || !book.id || !book.title) throw new Error('An e-book needs the novel id and title');
  const chapters = (book.chapters || []).filter((c) => c && typeof c.text === 'string');
  if (!chapters.length) throw new Error('An e-book needs at least one chapter');
  const lang = book.language || 'en';
  const dir = book.direction === 'rtl' ? 'rtl' : 'ltr';
  const authors = (book.authors || []).map(authorName).filter(Boolean);
  const newest = chapters.map((c) => Date.parse(c.published)).filter((t) => !Number.isNaN(t)).sort((a, b) => b - a)[0];
  const modified = epubDate(book.modified || (newest ? new Date(newest).toISOString() : 0));

  const files = []; // [path inside OEBPS, text or bytes]
  const manifest = []; // { id, href, type, props }
  const spine = []; // { idref, linear }
  const add = (id, href, type, content, props) => {
    files.push([`OEBPS/${href}`, content]);
    manifest.push({ id, href, type, props });
  };

  // Cover picture and its page.
  let coverHref = null;
  const coverType = book.cover && typeOf(book.cover);
  if (coverType) {
    coverHref = `images/cover.${EXT[coverType]}`;
    add('cover-image', coverHref, coverType, book.cover.bytes, 'cover-image');
    const alt = book.cover.alt || `Cover of ${book.title}`;
    add('cover', 'text/cover.xhtml', 'application/xhtml+xml', page({
      title: book.title, lang, dir, type: 'cover',
      body: `<div class="cover"><img src="../${coverHref}" alt="${esc(alt)}"/></div>`,
    }));
    spine.push({ idref: 'cover' });
  }

  // Title page: title, author, blurb, rights and licence.
  const licence = book.license && (book.license.id || book.license.url)
    ? `<p class="small">Licence: ${esc(book.license.id || '')}${book.license.url ? ` (${esc(book.license.url)})` : ''}</p>` : '';
  const titleBody = [
    '<section class="title-page" epub:type="titlepage">',
    `<h1>${esc(book.title)}</h1>`,
    book.subtitle ? `<p class="subtitle">${esc(book.subtitle)}</p>` : '',
    authors.length ? `<p class="by">${esc(authors.join(', '))}</p>` : '',
    '<div class="about">',
    book.summary ? `<p>${esc(book.summary)}</p>` : '',
    book.rights ? `<p class="small">${esc(book.rights)}</p>` : '',
    licence,
    book.source ? `<p class="small">Read online: ${esc(book.source)}</p>` : '',
    '</div>',
    '</section>',
  ].filter(Boolean).join('\n');
  add('title', 'text/title.xhtml', 'application/xhtml+xml', page({ title: book.title, lang, dir, body: titleBody, type: 'frontmatter' }));
  spine.push({ idref: 'title' });

  // Chapters, with their pictures and author notes.
  let pictureCount = 0;
  const pictureIds = new Map(); // the same picture used twice is stored once
  const toc = []; // { href, label, volume }
  chapters.forEach((c, i) => {
    const href = `text/c${pad(i + 1)}.xhtml`;
    const picture = (n) => {
      const file = c.images && Object.prototype.hasOwnProperty.call(c.images, n.src) ? c.images[n.src] : null;
      const type = typeOf(file, n.src);
      if (!type) return `<p class="picture-missing">[Picture: ${esc(n.alt)}]</p>`;
      let src = pictureIds.get(file);
      if (!src) {
        pictureCount += 1;
        src = `images/p${pad(pictureCount)}.${EXT[type]}`;
        add(`p${pad(pictureCount)}`, src, type, file.bytes);
        pictureIds.set(file, src);
      }
      return `<div class="picture"><img src="../${src}" alt="${esc(n.alt)}"/></div>`;
    };
    const notes = (where) => (c.notes || [])
      .filter((n) => n && typeof n.text === 'string' && (n.position === 'before' ? 'before' : 'after') === where)
      .map((n) => `<aside class="note" epub:type="annotation"><p class="who">A note from the author</p>\n${blocks(parseNote(n.text), picture)}</aside>`)
      .join('\n');
    const label = c.label || '';
    const heading = c.title || label || `Chapter ${i + 1}`;
    const body = [
      `<section epub:type="chapter" role="doc-chapter" aria-labelledby="h">`,
      '<header>',
      label && label !== heading ? `<p class="label">${esc(label)}</p>` : '',
      `<h1 id="h">${esc(heading)}</h1>`,
      '</header>',
      notes('before'),
      blocks(parse(c.text), picture),
      notes('after'),
      '</section>',
    ].filter(Boolean).join('\n');
    add(`c${pad(i + 1)}`, href, 'application/xhtml+xml', page({ title: heading, lang, dir, body }));
    spine.push({ idref: `c${pad(i + 1)}` });
    toc.push({ href, label: label && label !== heading ? `${label}: ${heading}` : heading, volume: c.volume || '' });
  });

  // Table of contents: nav.xhtml (EPUB 3) and toc.ncx (older readers). Volumes nest their chapters.
  const groups = [];
  for (const t of toc) {
    const last = groups[groups.length - 1];
    if (last && last.volume === t.volume) last.items.push(t);
    else groups.push({ volume: t.volume, items: [t] });
  }
  const li = (t) => `<li><a href="${t.href}">${esc(t.label)}</a></li>`;
  const navList = groups
    .map((g) => (g.volume
      ? `<li><a href="${g.items[0].href}">${esc(g.volume)}</a>\n<ol>\n${g.items.map(li).join('\n')}\n</ol></li>`
      : g.items.map(li).join('\n')))
    .join('\n');
  const navBody = [
    '<nav epub:type="toc" id="toc" role="doc-toc">',
    '<h1>Contents</h1>',
    `<ol>\n${navList}\n</ol>`,
    '</nav>',
    '<nav epub:type="landmarks" id="landmarks" hidden="hidden">',
    '<h2>Landmarks</h2>',
    '<ol>',
    coverHref ? '<li><a epub:type="cover" href="text/cover.xhtml">Cover</a></li>' : '',
    '<li><a epub:type="titlepage" href="text/title.xhtml">Title page</a></li>',
    `<li><a epub:type="bodymatter" href="${toc[0].href}">Start reading</a></li>`,
    '</ol>',
    '</nav>',
  ].filter(Boolean).join('\n');
  add('nav', 'nav.xhtml', 'application/xhtml+xml', page({ title: 'Contents', lang, dir, body: navBody, type: 'nav' }), 'nav');

  let order = 0;
  const point = (t) => {
    order += 1;
    return `<navPoint id="n${order}" playOrder="${order}"><navLabel><text>${esc(t.label)}</text></navLabel><content src="${t.href}"/></navPoint>`;
  };
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${esc(lang)}">
<head>
<meta name="dtb:uid" content="${esc(book.id)}"/>
<meta name="dtb:depth" content="1"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${esc(book.title)}</text></docTitle>
<navMap>
${toc.map(point).join('\n')}
</navMap>
</ncx>
`;
  add('ncx', 'toc.ncx', 'application/x-dtbncx+xml', ncx);
  add('css', 'style.css', 'text/css', STYLE);

  // The package document.
  const meta = [
    `<dc:identifier id="book-id">${esc(book.id)}</dc:identifier>`,
    `<dc:title id="t1">${esc(book.title)}</dc:title>`,
    '<meta refines="#t1" property="title-type">main</meta>',
    book.subtitle ? `<dc:title id="t2">${esc(book.subtitle)}</dc:title>\n<meta refines="#t2" property="title-type">subtitle</meta>` : '',
    `<dc:language>${esc(lang)}</dc:language>`,
    ...authors.map((a, i) => `<dc:creator id="a${i + 1}">${esc(a)}</dc:creator>\n<meta refines="#a${i + 1}" property="role" scheme="marc:relators">aut</meta>`),
    book.summary ? `<dc:description>${esc(book.summary)}</dc:description>` : '',
    ...(book.tags || []).map((t) => `<dc:subject>${esc(t)}</dc:subject>`),
    book.rights ? `<dc:rights>${esc(book.rights)}</dc:rights>` : '',
    book.source ? `<dc:source>${esc(book.source)}</dc:source>` : '',
    `<meta property="dcterms:modified">${modified}</meta>`,
    coverHref ? '<meta name="cover" content="cover-image"/>' : '',
    book.generator ? `<meta name="generator" content="${esc(book.generator)}"/>` : '',
  ].filter(Boolean).join('\n');
  const items = manifest
    .map((m) => `<item id="${m.id}" href="${m.href}" media-type="${m.type}"${m.props ? ` properties="${m.props}"` : ''}/>`)
    .join('\n');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${esc(lang)}" dir="${dir}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${meta}
</metadata>
<manifest>
${items}
</manifest>
<spine toc="ncx"${dir === 'rtl' ? ' page-progression-direction="rtl"' : ''}>
${spine.map((s) => `<itemref idref="${s.idref}"/>`).join('\n')}
</spine>
</package>
`;

  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>
`;

  // The mimetype file MUST come first and be stored uncompressed (OCF).
  return zip(
    [['mimetype', 'application/epub+zip'], ['META-INF/container.xml', container], ['OEBPS/package.opf', opf], ...files],
    Date.parse(modified),
  );
}

// ---------- a small ZIP writer (stored entries only, which every EPUB reader accepts) ----------

let CRC_TABLE = null;
function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries, time) {
  const enc = new TextEncoder();
  const d = new Date(Number.isNaN(time) ? 0 : time);
  const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  const dosTime = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1);
  const dosDate = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBytes = enc.encode(name);
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true); // no extra field (the mimetype entry must have none)
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

module.exports = { buildEpub, epubFileName, crc32 };
