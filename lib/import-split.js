'use strict';
// Splitting an imported manuscript into chapters (lib/import.js reads the file into blocks first).
// A page lib (window.ImportSplit, no requires): the import screen shows the parts live as the author
// changes the rule, joins parts or leaves some out; the engine uses the same code to check what it saves.
//
// doc: { blocks: [string], fileStarts: [block index], fileTitles: [string] }
// A "cut" is the index of the block that starts a chapter. Text before the first cut is the opening
// (a title page, a dedication, a prologue without a heading...), shown as its own part.

const HEADING = /^(#{1,3}) (.*)$/;
// "Chapter 12", "CHAPTER TWELVE", "Ch. 3 - The Fox", "Prologue", "Part II", "12.", "XII", "第三章", "Глава 5"…
const WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred';
const WORD_NUM = `(?:${WORDS})(?:[ -](?:${WORDS}))*`;
const ROMAN = '(?=[ivxlcdm])m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})';
const NUM = `(?:\\d{1,4}|${ROMAN}|${WORD_NUM})`;
const CHAPTER_WORD = '(?:chapter|ch\\.?|chapitre|cap[ií]tulo|kapitel|hoofdstuk|rozdział|глава)';
const SEP = '\\s*[.:\\-–—]';
const CHAPTER_LINE = new RegExp('^(?:'
  + `(?:${CHAPTER_WORD}|part|book|episode|volume|vol\\.|act|часть)\\s+${NUM}(?:(?:${SEP}|\\s)\\s*\\S.{0,90})?[.:]?` // Chapter 3, Part II: The Hills
  + '|(?:prologue|epilogue|interlude|afterword|foreword|preface|introduction|prólogo|epílogo|prolog|epilog|пролог|эпилог)(?:\\W.{0,90})?' // Prologue
  + `|\\d{1,4}[.:]?(?:\\s+[-–—:]?\\s*\\S.{0,80})?` // 12, 12. The Fox
  + `|(?:${ROMAN}|${WORD_NUM})(?:[.:]|${SEP}\\s*\\S.{0,80})?` // XII, IV: Iron, Twenty-One (never "I walked home.")
  + '|第[0-9０-９一二三四五六七八九十百千零〇]+[章話话回節节].{0,60})$', 'iu');

// Apps show the chapter number from the novel file, so "Chapter 3: The Fox" becomes "The Fox", and a
// title that is only "Chapter 3" or "12." is left empty (the desk then names it by its own number).
const CHAPTER_PREFIX = new RegExp(`^(?:${CHAPTER_WORD}\\s+${NUM}(?:(?:${SEP}|\\s)\\s*(.*)|[.:])?|${NUM}(?:${SEP}\\s*(.*)|[.:])?)$`, 'iu');
const cleanTitle = (t) => {
  const m = CHAPTER_PREFIX.exec(t.trim());
  return m ? (m[1] || m[2] || '').trim() : t.trim();
};

const defaultCount = (s) => (String(s).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || []).length;
const plain = (s) => String(s).replace(/\\([\\*+#>![\]()\-_`])/g, '$1').replace(/\*{1,3}|\+\+/g, '').replace(/\\\n/g, ' ').trim();

function headingOf(block) {
  const m = HEADING.exec(block);
  return m ? { level: m[1].length, text: plain(m[2]) } : null;
}
// A short line of its own that names a chapter. Bare numbers count only as the whole line ("12", "XII.").
function chapterLine(block) {
  const h = headingOf(block);
  const t = h ? h.text : plain(block);
  if (t.length > 100 || /\n/.test(t)) return false;
  if (!CHAPTER_LINE.test(t)) return false;
  // A sentence that happens to start with a number ("12 men came.") isn't a chapter line.
  if (/^\d{1,4}\s+\p{Ll}/u.test(t) && /[.!?…]$/.test(t)) return false;
  return true;
}

// All the ways this manuscript could be split, each with how many chapters it makes, and a suggestion.
function rules(doc) {
  const blocks = doc.blocks || [];
  const byLevel = { 1: [], 2: [], 3: [] };
  const pattern = [];
  blocks.forEach((b, i) => {
    const h = headingOf(b);
    if (h) byLevel[h.level].push(i);
    if (chapterLine(b)) pattern.push(i);
  });
  const out = [];
  const label = { 1: 'At each main heading', 2: 'At each second-level heading', 3: 'At each third-level heading' };
  for (const level of [1, 2, 3]) {
    const cuts = level === 1 ? byLevel[1] : [...byLevel[1], ...byLevel[level]].sort((x, y) => x - y);
    if (byLevel[level].length >= 1 && !(level > 1 && byLevel[level].length < 2)) out.push({ id: `h${level}`, label: label[level], cuts: dedupe(cuts) });
  }
  if (pattern.length) out.push({ id: 'pattern', label: 'At lines like “Chapter 12” or “Prologue”', cuts: pattern });
  if ((doc.fileStarts || []).length > 1) out.push({ id: 'files', label: 'At each section of the e-book', cuts: doc.fileStarts.slice() });
  const breaks = blocks.map((b, i) => (b === '* * *' ? i : -1)).filter((i) => i >= 0);
  if (breaks.length) out.push({ id: 'breaks', label: 'At each scene break (* * *)', cuts: [0, ...breaks] });
  out.push({ id: 'none', label: 'Keep it as one chapter', cuts: [] });
  // (an opening and parts that are only a heading aren't counted: they're shown but not chapters)
  for (const r of out) r.count = split(doc, r.cuts).filter((p) => !p.front && !p.empty).length || 1;
  const useful = out.filter((r) => r.id === 'none' || r.count >= 2); // one chapter is what "Keep it as one" does
  return { rules: useful, suggested: suggest(useful, doc) };
}
const dedupe = (a) => [...new Set(a)].sort((x, y) => x - y);

function suggest(list, doc) {
  const get = (id) => list.find((r) => r.id === id);
  // E-books: a section per chapter is the usual shape, unless the sections are far fewer than the headings.
  const files = get('files');
  const best = ['h1', 'h2', 'pattern'].map(get).filter((r) => r && r.count >= 2);
  const pattern = get('pattern');
  if (files && files.count >= 2 && !best.some((r) => r.count > files.count * 1.5)) return 'files';
  // A heading level that holds "Chapter N" lines is the one to use; otherwise the main heading if it
  // makes at least two chapters, else the pattern.
  const blocks = doc.blocks || [];
  for (const id of ['h1', 'h2', 'h3']) {
    const r = get(id);
    if (r && r.count >= 2 && r.cuts.filter((i) => chapterLine(blocks[i])).length >= Math.min(2, r.cuts.length) && r.count >= (pattern ? pattern.count * 0.6 : 0)) return id;
  }
  if (pattern && pattern.count >= 2) return 'pattern';
  if (best.length) return best[0].id;
  return 'none';
}

const cutsFor = (doc, id) => { const r = rules(doc).rules.find((x) => x.id === id); return r ? r.cuts.slice() : []; };

// The parts a set of cuts makes: [{ start, title, text, words, first, front, empty, volume }].
// A heading that starts a part becomes its title (the text doesn't repeat it, spec text 2.3); a
// "Chapter 3" line followed by a heading becomes "Chapter 3: <heading>".
function split(doc, cuts, { count = defaultCount } = {}) {
  const blocks = doc.blocks || [];
  const fileStarts = doc.fileStarts || [];
  const starts = dedupe((cuts || []).filter((i) => Number.isInteger(i) && i > 0 && i < blocks.length));
  const atStart = (cuts || []).includes(0);
  const bounds = [0, ...starts, blocks.length];
  const parts = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    let from = bounds[k];
    const to = bounds[k + 1];
    if (from === to) continue;
    const front = k === 0 && !atStart && starts.length > 0;
    let title = '';
    if (!front) {
      const h = headingOf(blocks[from]);
      if (h || chapterLine(blocks[from])) {
        title = h ? h.text : plain(blocks[from]);
        from++;
        const next = from < to ? headingOf(blocks[from]) : null;
        if (next && /^\S+\s+\S+[.:]?$/.test(title) && chapterLine(blocks[from - 1]) && !chapterLine(blocks[from])) { title = `${title.replace(/[.:]$/, '')}: ${next.text}`; from++; }
      } else {
        const f = fileStarts.indexOf(bounds[k]);
        if (f >= 0 && doc.fileTitles && doc.fileTitles[f]) title = doc.fileTitles[f];
      }
    }
    while (from < to && blocks[from] === '* * *') from++;
    let end = to;
    while (end > from && blocks[end - 1] === '* * *') end--;
    const body = blocks.slice(from, end);
    const text = body.length ? `${body.join('\n\n')}\n` : '';
    const words = count(text);
    const firstBlock = body.find((b) => !headingOf(b)) || body[0] || '';
    // A part that is only a heading ("Book One", "Part II") can start a volume instead.
    const empty = words === 0;
    title = cleanTitle(title);
    parts.push({ start: bounds[k], title: title.slice(0, 200), text, words, first: plain(firstBlock).slice(0, 160), front, empty, volume: empty && !!title });
  }
  return parts;
}

// Titles for parts that have none: "Chapter N" from where the novel's numbering will carry on.
function namesFor(parts, { firstNumber = 1 } = {}) {
  let n = firstNumber;
  return parts.map((p) => {
    const name = p.title || (p.front ? 'Opening' : `Chapter ${n}`);
    n++;
    return name;
  });
}

module.exports = { rules, cutsFor, split, namesFor, chapterLine, headingOf, cleanTitle };
