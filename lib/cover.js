'use strict';
// The cover maker: a novel's cover drawn as SVG from its title, author and a few choices (a style, a
// palette, colours). A page lib (window.Covers, no requires): the page shows the designs as it draws
// them, and the same input always gives the same file, in both versions.
//
// Covers use the fonts already on the reader's device (system font stacks, no downloads), so text is
// fitted with an estimate of each character's width that errs wide, and kept well inside the edges:
// a different font on another device can be a little wider without touching the edge.
//
// render({ title, subtitle, author, style, palette, colors: { bg, ink, accent, accent2 }, seed }) -> SVG text
// describe(same) -> a sentence for cover_alt.

const W = 1600;
const H = 2400; // 2:3, the usual shape for web-novel and e-book covers

const FONTS = {
  serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', 'Times New Roman', serif",
  sans: "'Helvetica Neue', Helvetica, Arial, 'Segoe UI', Roboto, 'Noto Sans', sans-serif",
  rounded: "'Avenir Next', Avenir, 'Segoe UI', Ubuntu, 'Trebuchet MS', 'Noto Sans', sans-serif",
};

// Palettes: background, text, accent, second accent. Text on background is 7:1 or more in each.
const PALETTES = [
  { id: 'midnight', name: 'Midnight', words: 'cream on midnight blue, with gold', bg: '#0f1b2d', ink: '#f4efe6', accent: '#e0b04b', accent2: '#3a6ea5' },
  { id: 'paper', name: 'Ink and paper', words: 'black on warm paper, with red', bg: '#f5f0e6', ink: '#1d1a16', accent: '#b23a2a', accent2: '#c9bfae' },
  { id: 'ember', name: 'Ember', words: 'pale peach on dark red-brown, with flame orange', bg: '#2a0f0a', ink: '#fbe9d7', accent: '#e4572e', accent2: '#f3a712' },
  { id: 'sea', name: 'Sea glass', words: 'deep teal on pale sea green, with coral', bg: '#e3f1ee', ink: '#0f3036', accent: '#1f7f8b', accent2: '#f2a65a' },
  { id: 'forest', name: 'Forest', words: 'pale green on deep forest green, with moss and ochre', bg: '#13261d', ink: '#eef3e2', accent: '#8fbf5a', accent2: '#d9a441' },
  { id: 'rose', name: 'Rose', words: 'plum on pale rose, with raspberry', bg: '#f9e4e7', ink: '#3b1f2b', accent: '#c2456b', accent2: '#6a4c93' },
  { id: 'dusk', name: 'Dusk', words: 'pale lilac on dark violet, with sunset orange', bg: '#2b1e3f', ink: '#f7ecf9', accent: '#f08a5d', accent2: '#b83b5e' },
  { id: 'steel', name: 'Steel', words: 'navy on pale steel grey, with blue and orange', bg: '#e9edf2', ink: '#1b2430', accent: '#3d5a80', accent2: '#ee6c4d' },
];

const STYLES = [
  { id: 'typographic', name: 'Typographic', words: 'large serif lettering' },
  { id: 'geometric', name: 'Geometric', words: 'bold lettering on a band over shapes' },
  { id: 'gradient', name: 'Gradient', words: 'bold lettering over a soft gradient' },
  { id: 'minimal', name: 'Minimal', words: 'small spaced capitals inside a thin frame' },
];

// ---------- text ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001F\u007F\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Scripts. Letter spacing and capitals only suit Latin, Greek and Cyrillic: joined scripts (Arabic,
// Devanagari...) fall apart with spacing, and CJK has no capitals. Right-to-left titles start on the right.
const OTHER_LETTER = /[^\P{L}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const trackable = (t) => !OTHER_LETTER.test(t);
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const isRtl = (t) => { const m = /\p{L}/u.exec(t); return Boolean(m && RTL.test(m[0])); };
// Characters a line may break between, without a space (Chinese, Japanese, Korean), and the
// punctuation that must not start or end a line.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\u30FC\uFF00-\uFF60\uFFE0-\uFFE6]/u;
const NO_START = /[、。，．・：；！？」』）】〕〉》〗ー〜…‥ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々!?,.:;)\]}»”’]/u;
const NO_END = /[「『（【〔〈《〖([{«“‘]/u;

// The width of one character, in ems, for a typical book font, erring wide.
function advance(ch, family) {
  const serif = family === 'serif';
  if (ch === ' ') return 0.28;
  if (/\p{M}/u.test(ch)) return 0; // marks sit on the letter before
  if (CJK.test(ch)) return 1.0;
  if (/[iljI.,:;'’‘!|`]/.test(ch)) return 0.32;
  if (/[ftr()[\]"“”\-]/.test(ch)) return 0.42;
  if (/[mw]/.test(ch)) return serif ? 0.86 : 0.88;
  if (/[MW]/.test(ch)) return serif ? 1.0 : 0.98;
  if (/[—]/.test(ch)) return 1.0;
  if (/[A-Z]/.test(ch)) return serif ? 0.76 : 0.75;
  if (/[0-9]/.test(ch)) return 0.62;
  if (/[a-z]/.test(ch)) return serif ? 0.57 : 0.56;
  if (/\p{Lu}/u.test(ch)) return 0.8;
  if (/\p{L}/u.test(ch)) return 0.64;
  return 0.6;
}
// How wide a line is at `size` px, with letter spacing in ems and bold a little wider.
function widthOf(text, { size, family = 'sans', tracking = 0, bold = false }) {
  let em = 0;
  for (const ch of text) em += advance(ch, family) + (/\p{M}/u.test(ch) ? 0 : tracking);
  return em * size * (bold ? 1.1 : 1);
}

// Where a line may break: at spaces, and between CJK characters (not before 、。」 or after 「).
function tokenize(text) {
  const out = [];
  let cur = '';
  let space = false;
  const push = () => { if (cur) out.push({ t: cur, space }); cur = ''; space = false; };
  for (const ch of text) {
    if (ch === ' ') { push(); space = out.length > 0; continue; }
    const last = cur ? [...cur].pop() : '';
    if (cur && (CJK.test(ch) || CJK.test(last)) && !NO_START.test(ch) && !NO_END.test(last)) push();
    cur += ch;
  }
  push();
  return out;
}

// Break `text` into lines no wider than `max` and no taller than `maxHeight`, as large as possible:
// first between `maxSize` and `min` in at most `lines` lines, then smaller and in more lines if it
// must. Text is never dropped. Lines are balanced (similar widths). A word too long even then is
// broken, with a hyphen in Latin, Greek and Cyrillic.
function fit(text, { max, lines: maxLines = 99, min, maxSize, maxHeight = Infinity, lead = 1.1, ...font }) {
  const tokens = tokenize(text);
  if (!tokens.length) return { size: maxSize, lines: [] };
  const width = (t, size) => widthOf(t, { ...font, size });
  const tall = (n, size) => size * (1 + (n - 1) * lead);
  // Lines at one size. A word wider than the line is broken only if `breakWords`; `pieces` is the
  // most pieces any word was broken into (1 = none had to be).
  const wrap = (size, limit, breakWords) => {
    const out = [];
    let line = '';
    let split = false;
    let pieces = 1;
    for (const tk of tokens) {
      const next = line ? `${line}${tk.space ? ' ' : ''}${tk.t}` : tk.t;
      if (width(next, size) <= limit) { line = next; continue; }
      if (line) out.push(line);
      line = tk.t;
      let n0 = 1;
      while (width(line, size) > max) {
        split = true;
        if (!breakWords) break;
        const chars = [...line];
        // A hyphen where a Latin, Greek or Cyrillic word is broken.
        const hyphen = (k) => (trackable(chars[k - 1] + chars[k]) && /\p{L}/u.test(chars[k - 1]) && /\p{L}/u.test(chars[k]) ? '-' : '');
        let n = chars.length - 1;
        while (n > 1 && width(chars.slice(0, n).join('') + hyphen(n), size) > max) n--;
        out.push(chars.slice(0, n).join('') + hyphen(n));
        line = chars.slice(n).join('');
        pieces = Math.max(pieces, ++n0);
      }
    }
    if (line) out.push(line);
    return { lines: out, split, pieces };
  };
  const balance = (size, lines) => {
    // The narrowest width that still gives the same number of lines.
    const widest = Math.max(...lines.map((l) => width(l, size)));
    let best = lines;
    for (let limit = widest; limit > widest * 0.5; limit -= widest * 0.04) {
      const t = wrap(size, limit, false);
      if (t.lines.length !== lines.length || t.split) break;
      best = t.lines;
    }
    return { size, lines: best };
  };
  const sizes = (from, to) => { const out = []; for (let x = from; x > to; x = Math.floor(x * 0.95)) out.push(x); out.push(Math.max(1, Math.floor(to))); return out; };
  const fits = (r, size, lines = maxLines) => r.lines.length <= lines && tall(r.lines.length, size) <= maxHeight;
  // 1. As large as possible in the usual number of lines, no word broken.
  for (const size of sizes(maxSize, min)) {
    const r = wrap(size, max, false);
    if (!r.split && fits(r, size)) return balance(size, r.lines);
  }
  // 2. Too many words for the lines: a little smaller, in more lines.
  if (!wrap(min, max, false).split) {
    for (const size of sizes(min, min * 0.6)) {
      const r = wrap(size, max, false);
      if (!r.split && fits(r, size, Infinity)) return balance(size, r.lines);
    }
  }
  // 3. A word longer than a line: break it once, with a hyphen, rather than make everything tiny.
  const floor = Math.max(16, Math.floor(min * 0.4));
  for (const size of sizes(maxSize, floor)) {
    const r = wrap(size, max, true);
    if (r.pieces <= 2 && fits(r, size, size >= min ? maxLines : Infinity)) return { size, lines: r.lines };
  }
  // 4. Whatever it takes, smaller and smaller; never dropping text.
  for (const size of sizes(min, floor)) {
    const r = wrap(size, max, true);
    if (fits(r, size, Infinity)) return { size, lines: r.lines };
  }
  return { size: floor, lines: wrap(floor, max, true).lines };
}

// ---------- colour ----------

const HEX = /^#[0-9a-f]{6}$/i;
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
// WCAG contrast ratio between two colours (1 to 21).
function contrast(a, b) {
  if (!HEX.test(a) || !HEX.test(b)) return 1;
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
}

// A small seeded random generator, so the same seed draws the same shapes.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s) => { let x = 2166136261; for (const ch of s) x = Math.imul(x ^ ch.codePointAt(0), 16777619); return x >>> 0; };

// ---------- the designs ----------

function settle(spec = {}) {
  const palette = PALETTES.find((p) => p.id === spec.palette) || PALETTES[0];
  const colors = { bg: palette.bg, ink: palette.ink, accent: palette.accent, accent2: palette.accent2 };
  for (const k of Object.keys(colors)) if (spec.colors && HEX.test(spec.colors[k] || '')) colors[k] = spec.colors[k].toLowerCase();
  const style = STYLES.find((s) => s.id === spec.style) ? spec.style : 'typographic';
  return {
    title: clean(spec.title, 200) || 'Untitled',
    subtitle: clean(spec.subtitle, 120),
    author: clean(spec.author, 100),
    style, palette, colors,
    seed: Number.isInteger(spec.seed) ? spec.seed : 0,
  };
}

// What every design draws text with. `rtl` covers (the title reads right to left) start on the right:
// left-aligned blocks and bars are mirrored. Every line drawn is recorded in `trace` (for tests).
function tools(s) {
  const rtl = isRtl(s.title);
  const trace = [];
  // A block of text, fitted: capitals and letter spacing only where the script allows them.
  const block = (text, { upper = false, tracking = 0, weight = 400, ...opts }) => {
    if (!text) return null;
    const safe = trackable(text);
    const t = upper && safe ? text.toUpperCase() : text;
    const font = { family: opts.family, tracking: safe ? tracking : 0, bold: weight >= 600 };
    return { ...fit(t, { ...opts, ...font }), ...font, weight, max: opts.max, rtl: isRtl(text), lead: opts.lead || 1.1 };
  };
  // Draw a block. side: 'left' (mirrored on right-to-left covers) or 'middle'; x is the left edge or the centre.
  const draw = (b, { x, y, side = 'left', fill, italic = false }) => {
    if (!b) return '';
    const right = side === 'left' && rtl;
    const X = right ? W - x : x;
    const where = side === 'middle' ? 'middle' : right ? 'right' : 'left';
    // For right-to-left text "start" is its right end; for left-to-right text on the right, "end".
    const anchor = where === 'middle' ? 'middle' : where === 'right' ? (b.rtl ? 'start' : 'end') : (b.rtl ? 'end' : 'start');
    return b.lines.map((l, i) => {
      const Y = Math.round(y + i * b.size * b.lead);
      trace.push({ text: l, size: b.size, family: b.family, tracking: b.tracking, bold: b.bold, max: b.max, x: X, y: Y, where });
      return `<text x="${X}" y="${Y}" font-family="${esc(FONTS[b.family])}" font-size="${b.size}" font-weight="${b.weight}"${italic ? ' font-style="italic"' : ''}${b.tracking ? ` letter-spacing="${(b.tracking * b.size).toFixed(1)}"` : ''}${b.rtl ? ' direction="rtl"' : ''} text-anchor="${anchor}" fill="${fill}">${esc(l)}</text>`;
    }).join('');
  };
  const rx = (x, w) => (rtl ? W - x - w : x); // a shape's left edge, mirrored on right-to-left covers
  const height = (b, lead = b ? b.lead : 1) => (b ? (b.lines.length - 1) * b.size * lead : 0);
  return { block, draw, rx, height, trace };
}

function typographic(s, { block, draw, rx, height }) {
  const c = s.colors;
  const t = block(s.title, { max: 1240, lines: 6, min: 96, maxSize: 300, maxHeight: 1250, lead: 1.06, family: 'serif' });
  const sub = block(s.subtitle, { max: 1240, lines: 3, min: 44, maxSize: 76, maxHeight: 260, lead: 1.25, family: 'serif' });
  const by = block(s.author, { max: 1240, lines: 2, min: 36, maxSize: 64, maxHeight: 150, lead: 1.3, family: 'sans', upper: true, tracking: 0.16, weight: 700 });
  // The title and subtitle sit together a little above the middle, under a short accent bar.
  const subH = sub ? 90 + sub.size + height(sub) : 0;
  const blockH = t.size * 0.75 + height(t) + subH;
  const top = Math.max(300, Math.round(1060 - blockH / 2));
  const first = Math.round(top + t.size * 0.75);
  const after = first + height(t);
  return [
    `<rect width="${W}" height="${H}" fill="${c.bg}"/>`,
    `<rect x="${rx(180, 200)}" y="${top - 110}" width="200" height="22" fill="${c.accent}"/>`,
    draw(t, { x: 180, y: first, fill: c.ink }),
    sub ? draw(sub, { x: 180, y: after + sub.size + 90, fill: c.accent, italic: true }) : '',
    `<rect x="180" y="1990" width="1240" height="4" fill="${c.ink}" opacity="0.35"/>`,
    draw(by, { x: 180, y: 2110, fill: c.ink }),
  ].join('');
}

function shapes(c, seed, title) {
  const rnd = random(hash(title) ^ Math.imul(seed + 1, 2654435761));
  const kind = (hash(title) + seed) % 3;
  const fills = [c.accent, c.accent2, c.ink];
  const out = [];
  if (kind === 0) { // circles
    for (let i = 0; i < 7; i++) {
      const r = 180 + rnd() * 520;
      out.push(`<circle cx="${Math.round(rnd() * W)}" cy="${Math.round(rnd() * 1500)}" r="${Math.round(r)}" fill="${fills[i % 3]}" opacity="${(0.55 + rnd() * 0.4).toFixed(2)}"/>`);
    }
  } else if (kind === 1) { // diagonal bands
    for (let i = 0; i < 9; i++) {
      const x = Math.round(-1200 + i * 360 + rnd() * 120);
      const w = Math.round(80 + rnd() * 220);
      out.push(`<polygon points="${x},0 ${x + w},0 ${x + w + 1500},1600 ${x + 1500},1600" fill="${fills[i % 3]}" opacity="${(0.6 + rnd() * 0.4).toFixed(2)}"/>`);
    }
  } else { // a grid of quarter circles and triangles
    const cell = 400;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const f = fills[Math.floor(rnd() * 3)];
        const X = x * cell;
        const Y = y * cell;
        const turn = Math.floor(rnd() * 4) * 90;
        const shape = rnd() < 0.5
          ? `<path d="M0,0 L${cell},0 A${cell},${cell} 0 0 1 0,${cell} Z" fill="${f}"/>`
          : `<polygon points="0,0 ${cell},0 0,${cell}" fill="${f}"/>`;
        if (rnd() < 0.85) out.push(`<g transform="translate(${X + cell / 2},${Y + cell / 2}) rotate(${turn}) translate(${-cell / 2},${-cell / 2})">${shape}</g>`);
      }
    }
  }
  return out.join('');
}

function geometric(s, { block, draw, height }) {
  const c = s.colors;
  const t = block(s.title, { max: 1220, lines: 4, min: 84, maxSize: 200, maxHeight: 900, lead: 1.02, family: 'sans', upper: true, tracking: 0.03, weight: 800 });
  const sub = block(s.subtitle, { max: 1220, lines: 2, min: 40, maxSize: 64, maxHeight: 200, lead: 1.2, family: 'sans' });
  const by = block(s.author, { max: 1220, lines: 1, min: 36, maxSize: 68, maxHeight: 150, lead: 1.2, family: 'sans', weight: 700 });
  // From the bottom up: the name, the subtitle, the title; the band starts above the title.
  const nameLast = 2230;
  const nameFirst = by ? Math.round(nameLast - height(by)) : nameLast;
  const subLast = by ? nameFirst - by.size - 60 : nameLast;
  const subFirst = sub ? Math.round(subLast - height(sub)) : subLast;
  const titleLast = sub ? subFirst - sub.size - 50 : subLast;
  const titleFirst = Math.round(titleLast - height(t));
  const bandTop = Math.round(titleFirst - t.size * 0.78 - 110);
  return [
    `<rect width="${W}" height="${H}" fill="${c.bg}"/>`,
    `<g>${shapes(c, s.seed, s.title)}</g>`,
    `<rect y="${bandTop}" width="${W}" height="${H - bandTop}" fill="${c.bg}"/>`,
    `<rect x="190" y="${bandTop - 14}" width="1220" height="28" fill="${c.accent}"/>`,
    draw(t, { x: 190, y: titleFirst, fill: c.ink }),
    sub ? draw(sub, { x: 190, y: subFirst, fill: c.ink }) : '',
    draw(by, { x: 190, y: nameFirst, fill: c.accent }),
  ].join('');
}

function gradient(s, { block, draw, height }) {
  const c = s.colors;
  const t = block(s.title, { max: 1200, lines: 5, min: 90, maxSize: 230, maxHeight: 1000, lead: 1.04, family: 'rounded', weight: 700 });
  const sub = block(s.subtitle, { max: 1200, lines: 2, min: 42, maxSize: 66, maxHeight: 200, lead: 1.2, family: 'rounded' });
  const by = block(s.author, { max: 1200, lines: 1, min: 36, maxSize: 60, maxHeight: 130, lead: 1.2, family: 'rounded', upper: true, tracking: 0.2 });
  const total = height(t) + (sub ? sub.size + 70 + height(sub) : 0);
  const titleY = Math.round(1560 - total / 2);
  const rnd = random(hash(s.title) + s.seed);
  const gx = Math.round(300 + rnd() * 1000);
  const gy = Math.round(400 + rnd() * 500);
  return [
    `<defs><linearGradient id="g" x1="0" y1="0" x2="${(0.2 + rnd() * 0.6).toFixed(2)}" y2="1"><stop offset="0" stop-color="${c.accent2}"/><stop offset="0.62" stop-color="${c.bg}"/></linearGradient>`,
    `<radialGradient id="r" cx="${gx}" cy="${gy}" r="900" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.accent}" stop-opacity="0.75"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></radialGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#g)"/>`,
    `<rect width="${W}" height="${H}" fill="url(#r)"/>`,
    draw(t, { x: 800, y: titleY, side: 'middle', fill: c.ink }),
    sub ? draw(sub, { x: 800, y: titleY + height(t) + sub.size + 70, side: 'middle', fill: c.ink }) : '',
    draw(by, { x: 800, y: Math.round(2200 - height(by)), side: 'middle', fill: c.ink }),
  ].join('');
}

function minimal(s, { block, draw, height }) {
  const c = s.colors;
  const t = block(s.title, { max: 1060, lines: 5, min: 60, maxSize: 120, maxHeight: 900, lead: 1.35, family: 'serif', upper: true, tracking: 0.14 });
  const sub = block(s.subtitle, { max: 1000, lines: 2, min: 36, maxSize: 54, maxHeight: 160, lead: 1.3, family: 'serif' });
  const by = block(s.author, { max: 1000, lines: 1, min: 30, maxSize: 54, maxHeight: 120, lead: 1.3, family: 'serif', upper: true, tracking: 0.22 });
  const titleY = Math.round(1130 - height(t) / 2);
  const end = titleY + height(t);
  return [
    `<rect width="${W}" height="${H}" fill="${c.bg}"/>`,
    `<rect x="110" y="110" width="${W - 220}" height="${H - 220}" fill="none" stroke="${c.accent}" stroke-width="6"/>`,
    draw(t, { x: 800, y: titleY, side: 'middle', fill: c.ink }),
    `<rect x="740" y="${Math.round(end + 90)}" width="120" height="6" fill="${c.accent}"/>`,
    sub ? draw(sub, { x: 800, y: end + 90 + sub.size + 80, side: 'middle', fill: c.ink, italic: true }) : '',
    draw(by, { x: 800, y: Math.round(2080 - height(by)), side: 'middle', fill: c.ink }),
  ].join('');
}

const DRAW = { typographic, geometric, gradient, minimal };

function draw(spec) {
  const s = settle(spec);
  const t = tools(s);
  return { s, body: DRAW[s.style](s, t), trace: t.trace };
}
function render(spec) {
  const { s, body } = draw(spec);
  const label = `${s.title}${s.author ? ` by ${s.author}` : ''}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">${body}</svg>\n`;
}
// Where every line of text went, with what the fitting estimated (for tests).
const layout = (spec) => draw(spec).trace;

// A description for people who can't see the cover (the novel's cover_alt).
function describe(spec) {
  const s = settle(spec);
  const style = STYLES.find((x) => x.id === s.style);
  const changed = Object.keys(s.colors).some((k) => s.colors[k] !== s.palette[k]);
  const colours = changed ? '' : `, ${s.palette.words}`;
  return `The title “${s.title}”${s.subtitle ? ` and “${s.subtitle}”` : ''}${s.author ? ` with the name ${s.author}` : ''}, in ${style.words}${colours}.`;
}

// Is the title easy to read on this background? (Below 4.5:1 the page warns; it never refuses.)
const readable = (spec) => { const s = settle(spec); return contrast(s.colors.ink, s.colors.bg); };

module.exports = { W, H, FONTS, PALETTES, STYLES, render, layout, describe, readable, contrast, fit, widthOf, tokenize };
