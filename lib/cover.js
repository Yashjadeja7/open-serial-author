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
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;
// The width of one character, in ems, for a typical book font, erring wide.
function advance(ch, family) {
  const serif = family === 'serif';
  if (ch === ' ') return 0.28;
  if (WIDE.test(ch)) return 1.02;
  if (/[iljI.,:;'’‘!|`]/.test(ch)) return 0.32;
  if (/[ftr()[\]"“”\-]/.test(ch)) return 0.42;
  if (/[mw]/.test(ch)) return serif ? 0.86 : 0.88;
  if (/[MW]/.test(ch)) return serif ? 1.0 : 0.98;
  if (/[—]/.test(ch)) return 1.0;
  if (/[A-Z]/.test(ch)) return serif ? 0.76 : 0.74;
  if (/[0-9]/.test(ch)) return 0.62;
  if (/[a-z]/.test(ch)) return serif ? 0.57 : 0.56;
  if (/\p{Lu}/u.test(ch)) return 0.78;
  if (/\p{L}/u.test(ch)) return 0.62;
  return 0.6;
}
// How wide a line is at `size` px, with letter spacing in ems and bold a little wider.
function widthOf(text, { size, family = 'sans', tracking = 0, bold = false }) {
  let em = 0;
  for (const ch of text) em += advance(ch, family) + tracking;
  return em * size * (bold ? 1.07 : 1);
}

// Break `text` into lines no wider than `max`, at most `lines` of them, as large as possible between
// `min` and `maxSize`. Lines are balanced (similar widths). A word too long for a line is split.
function fit(text, { max, lines: maxLines, min, maxSize, ...font }) {
  const words = text.split(' ').filter(Boolean);
  if (!words.length) return { size: maxSize, lines: [] };
  // Lines at one size; `split` says a word had to be broken (only allowed at the smallest size).
  const wrap = (size, limit) => {
    const out = [];
    let line = '';
    let split = false;
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (widthOf(next, { ...font, size }) <= limit) { line = next; continue; }
      if (line) out.push(line);
      line = word;
      while (widthOf(line, { ...font, size }) > max) {
        const chars = [...line];
        let n = chars.length - 1;
        while (n > 1 && widthOf(chars.slice(0, n).join(''), { ...font, size }) > max) n--;
        out.push(chars.slice(0, n).join(''));
        line = chars.slice(n).join('');
        split = true;
      }
    }
    if (line) out.push(line);
    return { lines: out, split };
  };
  for (let size = maxSize; size >= min; size = Math.floor(size * 0.96)) {
    const { lines, split } = wrap(size, max);
    if (lines.length > maxLines || split) continue;
    // Balance: the narrowest width that still gives the same number of lines.
    const widest = Math.max(...lines.map((l) => widthOf(l, { ...font, size })));
    let best = lines;
    for (let limit = widest; limit > widest * 0.5; limit -= widest * 0.04) {
      const t = wrap(size, limit);
      if (t.lines.length !== lines.length || t.split) break;
      best = t.lines;
    }
    return { size, lines: best };
  }
  const { lines } = wrap(min, max);
  return { size: min, lines: lines.length > maxLines ? [...lines.slice(0, maxLines - 1), `${lines.slice(maxLines - 1).join(' ').slice(0, 40)}…`] : lines };
}

function textBlock(lines, { x, y, size, lead = 1.08, anchor = 'start', family, weight = 400, tracking = 0, fill, italic = false }) {
  return lines.map((l, i) => `<text x="${x}" y="${Math.round(y + i * size * lead)}" font-family="${esc(FONTS[family])}" font-size="${size}" font-weight="${weight}"${italic ? ' font-style="italic"' : ''}${tracking ? ` letter-spacing="${(tracking * size).toFixed(1)}"` : ''} text-anchor="${anchor}" fill="${fill}">${esc(l)}</text>`).join('');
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

function typographic({ title, subtitle, author, colors: c }) {
  const t = fit(title, { max: 1240, lines: 6, min: 96, maxSize: 300, family: 'serif' });
  const sub = subtitle ? fit(subtitle, { max: 1240, lines: 3, min: 44, maxSize: 76, family: 'serif' }) : null;
  const by = author ? fit(author.toUpperCase(), { max: 1240, lines: 2, min: 36, maxSize: 64, family: 'sans', tracking: 0.16, bold: true }) : null;
  const lead = 1.06;
  // The title and subtitle sit together a little above the middle, under a short accent bar.
  const subH = sub ? 90 + sub.size + (sub.lines.length - 1) * sub.size * 1.25 : 0;
  const blockH = t.size * 0.75 + (t.lines.length - 1) * t.size * lead + subH;
  const top = Math.max(300, Math.round(1060 - blockH / 2));
  const first = Math.round(top + t.size * 0.75);
  const after = first + (t.lines.length - 1) * t.size * lead;
  return [
    `<rect width="${W}" height="${H}" fill="${c.bg}"/>`,
    `<rect x="180" y="${top - 110}" width="200" height="22" fill="${c.accent}"/>`,
    textBlock(t.lines, { x: 180, y: first, size: t.size, lead, family: 'serif', fill: c.ink }),
    sub ? textBlock(sub.lines, { x: 180, y: after + sub.size + 90, size: sub.size, lead: 1.25, family: 'serif', italic: true, fill: c.accent }) : '',
    `<rect x="180" y="1990" width="1240" height="4" fill="${c.ink}" opacity="0.35"/>`,
    by ? textBlock(by.lines, { x: 180, y: 2110, size: by.size, lead: 1.3, family: 'sans', weight: 700, tracking: 0.16, fill: c.ink }) : '',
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

function geometric({ title, subtitle, author, colors: c, seed }) {
  const t = fit(title.toUpperCase(), { max: 1220, lines: 4, min: 84, maxSize: 200, family: 'sans', tracking: 0.03, bold: true });
  const sub = subtitle ? fit(subtitle, { max: 1220, lines: 2, min: 40, maxSize: 64, family: 'sans' }) : null;
  const by = author ? fit(author, { max: 1220, lines: 1, min: 36, maxSize: 68, family: 'sans', bold: true }) : null;
  const lead = 1.02;
  // From the bottom up: the name, the subtitle, the title; the band starts above the title.
  const nameY = 2230;
  const subLast = by ? nameY - by.size - 60 : nameY;
  const subFirst = sub ? subLast - (sub.lines.length - 1) * sub.size * 1.2 : subLast;
  const titleLast = sub ? subFirst - sub.size - 50 : subLast;
  const titleFirst = Math.round(titleLast - (t.lines.length - 1) * t.size * lead);
  const bandTop = Math.round(titleFirst - t.size * 0.78 - 110);
  return [
    `<rect width="${W}" height="${H}" fill="${c.bg}"/>`,
    `<g>${shapes(c, seed, title)}</g>`,
    `<rect y="${bandTop}" width="${W}" height="${H - bandTop}" fill="${c.bg}"/>`,
    `<rect x="190" y="${bandTop - 14}" width="1220" height="28" fill="${c.accent}"/>`,
    textBlock(t.lines, { x: 190, y: titleFirst, size: t.size, lead, family: 'sans', weight: 800, tracking: 0.03, fill: c.ink }),
    sub ? textBlock(sub.lines, { x: 190, y: subFirst, size: sub.size, lead: 1.2, family: 'sans', fill: c.ink }) : '',
    by ? textBlock(by.lines, { x: 190, y: nameY, size: by.size, family: 'sans', weight: 700, fill: c.accent }) : '',
  ].join('');
}

function gradient({ title, subtitle, author, colors: c, seed }) {
  const t = fit(title, { max: 1200, lines: 5, min: 90, maxSize: 230, family: 'rounded', bold: true });
  const sub = subtitle ? fit(subtitle, { max: 1200, lines: 2, min: 42, maxSize: 66, family: 'rounded' }) : null;
  const by = author ? fit(author.toUpperCase(), { max: 1200, lines: 1, min: 36, maxSize: 60, family: 'rounded', tracking: 0.2 }) : null;
  const lead = 1.04;
  const block = (t.lines.length - 1) * t.size * lead + (sub ? sub.size * 2.2 : 0);
  const titleY = Math.round(1560 - block / 2);
  const rnd = random(hash(title) + seed);
  const gx = Math.round(300 + rnd() * 1000);
  const gy = Math.round(400 + rnd() * 500);
  return [
    `<defs><linearGradient id="g" x1="0" y1="0" x2="${(0.2 + rnd() * 0.6).toFixed(2)}" y2="1"><stop offset="0" stop-color="${c.accent2}"/><stop offset="0.62" stop-color="${c.bg}"/></linearGradient>`,
    `<radialGradient id="r" cx="${gx}" cy="${gy}" r="900" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c.accent}" stop-opacity="0.75"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></radialGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#g)"/>`,
    `<rect width="${W}" height="${H}" fill="url(#r)"/>`,
    textBlock(t.lines, { x: 800, y: titleY, size: t.size, lead, anchor: 'middle', family: 'rounded', weight: 700, fill: c.ink }),
    sub ? textBlock(sub.lines, { x: 800, y: titleY + (t.lines.length - 1) * t.size * lead + sub.size + 70, size: sub.size, lead: 1.2, anchor: 'middle', family: 'rounded', fill: c.ink }) : '',
    by ? textBlock(by.lines, { x: 800, y: 2200, size: by.size, anchor: 'middle', family: 'rounded', tracking: 0.2, fill: c.ink }) : '',
  ].join('');
}

function minimal({ title, subtitle, author, colors: c }) {
  const t = fit(title.toUpperCase(), { max: 1060, lines: 5, min: 60, maxSize: 120, family: 'serif', tracking: 0.14 });
  const sub = subtitle ? fit(subtitle, { max: 1000, lines: 2, min: 36, maxSize: 54, family: 'serif' }) : null;
  const by = author ? fit(author.toUpperCase(), { max: 1000, lines: 1, min: 30, maxSize: 54, family: 'serif', tracking: 0.22 }) : null;
  const lead = 1.35;
  const block = (t.lines.length - 1) * t.size * lead;
  const titleY = Math.round(1130 - block / 2);
  const end = titleY + block;
  return [
    `<rect width="${W}" height="${H}" fill="${c.bg}"/>`,
    `<rect x="110" y="110" width="${W - 220}" height="${H - 220}" fill="none" stroke="${c.accent}" stroke-width="6"/>`,
    textBlock(t.lines, { x: 800, y: titleY, size: t.size, lead, anchor: 'middle', family: 'serif', tracking: 0.14, fill: c.ink }),
    `<rect x="740" y="${Math.round(end + 90)}" width="120" height="6" fill="${c.accent}"/>`,
    sub ? textBlock(sub.lines, { x: 800, y: end + 90 + sub.size + 80, size: sub.size, lead: 1.3, anchor: 'middle', family: 'serif', italic: true, fill: c.ink }) : '',
    by ? textBlock(by.lines, { x: 800, y: 2080, size: by.size, anchor: 'middle', family: 'serif', tracking: 0.22, fill: c.ink }) : '',
  ].join('');
}

const DRAW = { typographic, geometric, gradient, minimal };

function render(spec) {
  const s = settle(spec);
  const label = `${s.title}${s.author ? ` by ${s.author}` : ''}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">${DRAW[s.style](s)}</svg>\n`;
}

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

module.exports = { W, H, FONTS, PALETTES, STYLES, render, describe, readable, contrast, fit, widthOf };
