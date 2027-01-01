'use strict';
// Comics (a draft of the standard: spec/drafts.md D10): to scroll through, or with pages to turn. Their chapters are ordinary texts with one
// picture after another, and that text is all the desk keeps: which pictures, in which order, and, as each picture's
// description, what is said in it. So History, find and replace, and two devices at once work as for any chapter.
// The picture list readers' apps get is made from it when publishing (lib/build.js).
// No requires: the page uses this file too (window.Strip).
//
//   toBlocks(text) / toText(blocks)   a chapter as [{ src, alt }] pictures and [{ text }] what stands between them
//   altOf(words) / wordsOf(alt)       what the author typed, one line per thing said <-> the description
//   transcriptOf(alt)                 the same for readers' apps: [{ who, text }], [] nothing to say, undefined not written
//   readable(text)                    a chapter as people read it, for History
//   cutsFor(height, calm)             where to cut a long picture into slices
//   byName(a, b)                      file names in the order a person means: 2 before 10
//   isComic(novel), pageDirection(novel)   which way pages turn: 'ltr' or 'rtl'
//   sheetsOf(items, direction)        which pages are seen side by side (as tools/lib/pictures.js in the standard)
//   pageOf(side, direction)           what the author chose for a page -> the word in the picture list
//   isTurned(bytes)                   is this JPEG stored sideways, with a note saying how to turn it?

const IMAGE = /^ {0,3}!\[((?:\\.|[^\]\\])*)\]\(([^()\s]*)\)[ \t]*$/; // as in the standard's own reader
const NOTHING = '…'; // the description of a picture with nothing to say (it can't be empty)
const numbered = (n) => `Picture ${n}`; // …and of one the author hasn't described yet
const NUMBERED = /^Picture \d+$/;
const GAP = '  '; // between two lines of a transcript: a description is one line, and nobody hears or sees two spaces

function toBlocks(text) {
  const blocks = [];
  let words = [];
  const between = () => { const t = words.join('\n').replace(/^\s*\n|\s+$/g, ''); if (t.trim()) blocks.push({ text: t }); words = []; };
  for (const line of String(text || '').split('\n')) {
    const m = IMAGE.exec(line);
    if (m && m[1].trim()) { between(); blocks.push({ src: m[2], alt: m[1].replace(/\\([\\*+#>![\]()_`{|}-])/g, '$1') }); } else words.push(line);
  }
  between();
  return blocks;
}

const isWritten = (alt) => !NUMBERED.test(alt);
const escapeAlt = (s) => s.replace(/[\\[\]]/g, '\\$&');
// Pictures without a description are numbered again each time, so the numbers fit after moving one.
function toText(blocks) {
  let n = 0;
  return blocks.filter((b) => b.src !== undefined || b.text.trim()).map((b) => {
    if (b.src === undefined) return b.text.trimEnd();
    n++;
    return `![${escapeAlt(b.alt && isWritten(b.alt) ? b.alt : numbered(n))}](${b.src})`;
  }).join('\n\n');
}

// For people, in History: each picture by the name of its file, then its words.
const readable = (text) => toBlocks(text).map((b) => (b.src === undefined ? b.text : [`[${b.src.replace(/^.*\/|\.\w+$/g, '')}]`, wordsOf(b.alt)].filter(Boolean).join('\n'))).join('\n\n');

const linesOf = (s, at) => String(s || '').split(at).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
const altOf = (words) => linesOf(words, '\n').join(GAP);
const wordsOf = (alt) => (!isWritten(alt) || alt === NOTHING ? '' : linesOf(alt, GAP).join('\n'));

// "Pim: Sorry!" is said by Pim. A line without a name is a sound, a caption, or what the picture shows.
const SAID = /^([^:：.!?…“”"]{1,40}?)\s*(?::\s+|：\s*)(\S.*)$/;
function transcriptOf(alt) {
  if (!isWritten(alt)) return undefined;
  if (alt === NOTHING) return [];
  return linesOf(alt, GAP).slice(0, 100).map((line) => {
    const m = SAID.exec(line);
    return m ? { who: m[1].trim(), text: m[2].slice(0, 2000) } : { text: line.slice(0, 2000) };
  });
}

// ---------- cutting ----------

const MAX_SIDE = 4096; // text 5.4: more than this, and some phones show nothing
const MAX_WIDTH = 1600; // enough for the sharpest phone held sideways; wider only makes readers wait
const SLICE = 2400;
// Where slices end, from the top: [2400, 4800, …, height]. Slices touch, so readers never see a cut. It still looks
// for a calm row nearby (calm(y) -> how much happens in it, 0 is nothing), so a speech bubble stays in one piece.
function cutsFor(height, calm = () => 0) {
  const cuts = [];
  let at = 0;
  while (height - at > SLICE * 1.5) {
    let best = at + SLICE;
    let least = calm(best);
    for (let d = 8; d <= SLICE / 3 && least > 0; d += 8) {
      for (const y of [at + SLICE - d, at + SLICE + d]) { const c = calm(y); if (c < least * 0.8 || c === 0) { best = y; least = c; if (c === 0) break; } }
    }
    cuts.push((at = best));
  }
  return [...cuts, height];
}

// ---------- pages ----------

const isComic = (novel) => novel.layout === 'strip' || novel.layout === 'pages';
const RTL = /^(ar|arc|ckb|dv|fa|he|ps|sd|ug|ur|yi)(-|$)/i;
const pageDirection = (novel) => [novel.page_direction, novel.direction].find((d) => d === 'ltr' || d === 'rtl') || (RTL.test(novel.language || '') ? 'rtl' : 'ltr');
// 'alone' and 'start' (of a pair) are kept with the chapter, so they still fit when the direction changes.
const pageOf = (side, direction) => (side === 'alone' ? 'center' : side === 'start' ? (direction === 'rtl' ? 'right' : 'left') : undefined);
const PAGE_SIDE = 2800; // a page that is too big gets this long on its longer side: sharp when zoomed in

// items: { width, height, page } for a picture, null for a text. Answers lists of item numbers.
function sheetsOf(items, direction = 'ltr') {
  const [starts, ends] = direction === 'rtl' ? ['right', 'left'] : ['left', 'right'];
  const first = items.findIndex(Boolean); // the cover, unless its `page` says otherwise
  const alone = (i) => { const p = items[i]; return !p.width || !p.height || p.width > p.height || p.page === 'center' || (i === first && !p.page); };
  const out = [];
  for (let i = 0; i < items.length; i++) {
    if (!items[i]) { const text = [i]; while (i + 1 < items.length && !items[i + 1]) text.push(++i); out.push(text); continue; }
    const next = items[i + 1];
    out.push(next && !alone(i) && !alone(i + 1) && items[i].page !== ends && next.page !== starts ? [i, ++i] : [i]);
  }
  return out;
}

const names = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => names.compare(a, b);

// EXIF "orientation". The desk removes hidden details from pictures, and this is one of them, so such a picture has to
// be turned for real first. bytes: a Uint8Array.
function isTurned(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  for (let p = 2; p + 4 < b.length && b[p] === 0xff && b[p + 1] !== 0xda; p += 2 + (b[p + 2] << 8 | b[p + 3])) {
    const t = p + 10; // past the marker, the length and "Exif\0\0"
    if (b[p + 1] !== 0xe1 || String.fromCharCode(...b.subarray(p + 4, p + 8)) !== 'Exif') continue;
    const le = b[t] === 0x49;
    const u16 = (o) => (le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1]);
    const ifd = t + (le ? u16(t + 4) : u16(t + 6));
    for (let i = 0; i < u16(ifd); i++) if (u16(ifd + 2 + i * 12) === 0x0112) return u16(ifd + 2 + i * 12 + 8) > 1;
    return false;
  }
  return false;
}

module.exports = { NOTHING, MAX_SIDE, MAX_WIDTH, SLICE, PAGE_SIDE, isComic, pageDirection, pageOf, sheetsOf, toBlocks, toText, readable, isWritten, altOf, wordsOf, transcriptOf, cutsFor, byName, isTurned };
