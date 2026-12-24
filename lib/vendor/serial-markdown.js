'use strict';
// Reference parser for Serial Markdown (spec/2-text.md).
// parse(text) -> list of blocks. render(blocks) -> HTML. lint(text) -> problems for writers.

const ESCAPABLE = new Set(['\\', '*', '+', '#', '>', '!', '[', ']', '(', ')', '-', '_', '`', '{', '|', '}']);
// Chinese and Japanese characters (text 1.1): written without spaces, so lines join without one and each counts as a word.
const WIDE = '\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u{20000}-\\u{3FFFF}';
const HAS_WIDE = new RegExp(`[${WIDE}]`, 'u');
const ENDS_WIDE = new RegExp(`[${WIDE}]$`, 'u');
const STARTS_WIDE = new RegExp(`^[${WIDE}]`, 'u');
// {漢字|かんじ}: a reading above the characters (text 6.5)
const RUBY = /\{([^{}|\\\n]+)\|([^{}|\\\n]+)\}/y;
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const IMAGE = /^ {0,3}!\[((?:\\.|[^\]\\])*)\]\(([^()\s]*)\)[ \t]*$/;

function normalize(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text.replace(/\r\n?/g, '\n');
}

const isBlank = (line) => /^[ \t]*$/.test(line);

function isSceneBreak(line) {
  const t = line.trim();
  if (t[0] !== '*' && t[0] !== '-') return false;
  return /^(\*[ \t]*){3,}$/.test(t) || /^(-[ \t]*){3,}$/.test(t);
}

// A picture link must stay on the chapter's own host: no scheme (https:, data:), no // and no backslashes
// (browsers treat \ like /, so "/\evil.example" would leave the host).
function isRelativeLink(url) {
  return url.length > 0 && !url.includes('\\') && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) && !url.startsWith('//');
}

// Apps also check after resolving: the picture must have the same origin as the chapter file.
function sameOrigin(link, chapterUrl) {
  try { return isRelativeLink(link) && new URL(link, chapterUrl).origin === new URL(chapterUrl).origin; } catch { return false; }
}

function unescapeText(s) {
  return s.replace(/\\(.)/g, (m, c) => (ESCAPABLE.has(c) ? c : m));
}

// ---------- inline ----------

const LINK = /^\[((?:\\.|[^\]\\])+)\]\((https:\/\/[^()\s]+)\)/;

// Only the first 1,000 style markers in one paragraph count; later ones are plain text.
// Real chapters never come close; this keeps hostile input fast in every app.
const MAX_MARKERS = 1000;
const NEXT = /[[{\\\n*+]/g;

function tokenize(s, opts, ctx) {
  const toks = [];
  let buf = '';
  let markers = 0;
  const pushText = () => {
    if (buf) toks.push({ t: 'text', v: buf });
    buf = '';
  };
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '[' && opts.allowLinks) {
      const m = LINK.exec(s.slice(i));
      if (m) {
        pushText();
        toks.push({ t: 'node', node: { type: 'link', href: m[2], children: parseInline(m[1], ctx, { allowLinks: false }) } });
        i += m[0].length;
        continue;
      }
    }
    if (c === '{') {
      RUBY.lastIndex = i;
      const m = RUBY.exec(s);
      if (m && HAS_WIDE.test(m[0])) {
        pushText();
        toks.push({ t: 'node', node: { type: 'ruby', value: m[1], reading: m[2] } });
        i += m[0].length;
        continue;
      }
    }
    if (c === '\\' && i + 1 < s.length && ESCAPABLE.has(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (c === '\n') {
      pushText();
      toks.push({ t: 'break' });
      i++;
      continue;
    }
    if (c === '*' || c === '+') {
      let j = i;
      while (j < s.length && s[j] === c) j++;
      const len = j - i;
      const valid = (c === '*' ? len <= 3 : len === 2) && markers < MAX_MARKERS;
      if (valid) markers++;
      if (!valid) {
        buf += s.slice(i, j);
        i = j;
        continue;
      }
      const before = i > 0 ? s[i - 1] : ' ';
      const after = j < s.length ? s[j] : ' ';
      pushText();
      toks.push({ t: 'delim', ch: c, len, raw: s.slice(i, j), canOpen: !/\s/.test(after), canClose: !/\s/.test(before) });
      i = j;
      continue;
    }
    // Everything up to the next character that could mean something, in one go: stories are mostly plain words.
    NEXT.lastIndex = i + 1;
    const next = NEXT.exec(s);
    const to = next ? next.index : s.length;
    buf += s.slice(i, to);
    i = to;
  }
  pushText();
  return toks;
}

// Styles may nest at most this deep (e.g. bold inside italic inside underline = 3).
// Deeper pairs are shown as plain text, so hostile input can't crash an app.
const MAX_NESTING = 5;
function depth(nodes) {
  let d = 0;
  for (const n of nodes) if (n.children) d = Math.max(d, n.depth || 1);
  return d;
}

function wrap(tok, children) {
  if (tok.ch === '+') return { type: 'underline', children };
  if (tok.len === 1) return { type: 'italic', children };
  if (tok.len === 2) return { type: 'bold', children };
  return { type: 'bold', children: [{ type: 'italic', children }] };
}

function literalize(nodes, ctx) {
  return nodes.map((n) => {
    if (n.type !== 'delim') return n;
    if (ctx) ctx.unmatched.push(n.raw);
    return { type: 'text', value: n.raw };
  });
}

function mergeText(nodes) {
  const out = [];
  for (const n of nodes) {
    if (n.children) n.children = mergeText(n.children);
    const last = out[out.length - 1];
    if (n.type === 'text' && last && last.type === 'text') last.value += n.value;
    else out.push(n);
  }
  return out;
}

// opts.allowLinks: only true for author notes (spec/2-text.md). Story text never has links.
function parseInline(s, ctx, opts = {}) {
  const out = [];
  const stack = [];
  // bottom[kind]: openers below this stack height are known not to match `kind`.
  // This keeps hostile input (thousands of unmatched markers) fast.
  const bottom = {};
  for (const tk of tokenize(s, opts, ctx)) {
    if (tk.t === 'node') { out.push(tk.node); continue; }
    if (tk.t === 'text') { out.push({ type: 'text', value: tk.v }); continue; }
    if (tk.t === 'break') { out.push({ type: 'break' }); continue; }
    if (tk.canClose) {
      const kind = tk.ch + tk.len;
      const floor = bottom[kind] || 0;
      let k = stack.length - 1;
      while (k >= floor && !(stack[k].tok.ch === tk.ch && stack[k].tok.len === tk.len)) k--;
      if (k < floor) { k = -1; bottom[kind] = stack.length; }
      if (k >= 0) {
        const opener = stack[k];
        stack.length = k;
        for (const key of Object.keys(bottom)) bottom[key] = Math.min(bottom[key], k);
        const children = out.splice(opener.pos);
        children.shift();
        const inner = literalize(children, ctx);
        const d = depth(inner) + (tk.len === 3 ? 2 : 1);
        if (d > MAX_NESTING) {
          if (ctx) ctx.unmatched.push(tk.raw);
          out.push({ type: 'text', value: opener.tok.raw }, ...inner, { type: 'text', value: tk.raw });
          continue;
        }
        const node = wrap(tk, inner);
        node.depth = d;
        out.push(node);
        continue;
      }
    }
    if (tk.canOpen) {
      stack.push({ tok: tk, pos: out.length });
      out.push({ type: 'delim', raw: tk.raw });
      continue;
    }
    if (ctx) ctx.unmatched.push(tk.raw);
    out.push({ type: 'text', value: tk.raw });
  }
  return mergeText(literalize(out, ctx));
}

function joinLines(lines) {
  // Lines of one paragraph join with a space, or with nothing next to a Chinese or Japanese character.
  // A trailing unescaped "\" makes a hard line break.
  let s = '';
  lines.forEach((raw, i) => {
    let line = raw.trim();
    const last = i === lines.length - 1;
    const trailing = (line.match(/\\+$/) || [''])[0].length;
    if (!last && trailing % 2 === 1) s += line.slice(0, -1) + '\n';
    else s += line + (last || ENDS_WIDE.test(line) || STARTS_WIDE.test(lines[i + 1].trim()) ? '' : ' ');
  });
  return s;
}

// ---------- blocks ----------

function parse(text, ctx) {
  const lines = normalize(text).split('\n');
  const blocks = [];
  let para = null;
  let quote = null;
  const flushPara = () => {
    if (para) blocks.push({ type: 'paragraph', children: parseInline(joinLines(para), ctx) });
    para = null;
  };
  const flushQuote = () => {
    if (!quote) return;
    const paras = [];
    let cur = [];
    for (const l of quote) {
      if (isBlank(l)) { if (cur.length) paras.push(cur); cur = []; } else cur.push(l);
    }
    if (cur.length) paras.push(cur);
    if (paras.length) blocks.push({ type: 'quote', children: paras.map((p) => ({ type: 'paragraph', children: parseInline(joinLines(p), ctx) })) });
    quote = null;
  };
  lines.forEach((line, n) => {
    let m;
    if ((m = QUOTE.exec(line))) { flushPara(); (quote = quote || []).push(m[1]); return; }
    flushQuote();
    if (isBlank(line)) { flushPara(); return; }
    if (isSceneBreak(line)) { flushPara(); blocks.push({ type: 'scene-break', line: n + 1, canonical: line === '* * *' }); return; }
    if ((m = HEADING.exec(line)) && m[2]) { flushPara(); blocks.push({ type: 'heading', level: m[1].length, children: parseInline(m[2], ctx) }); return; }
    if ((m = IMAGE.exec(line)) && m[1].trim() && isRelativeLink(m[2])) { flushPara(); blocks.push({ type: 'image', alt: unescapeText(m[1]), src: m[2] }); return; }
    (para = para || []).push(line);
  });
  flushPara();
  flushQuote();
  // Scene breaks at the very start or end, or right after another break, are ignored.
  const cleaned = [];
  for (const b of blocks) {
    if (b.type === 'scene-break' && (cleaned.length === 0 || cleaned[cleaned.length - 1].type === 'scene-break')) continue;
    cleaned.push(b);
  }
  while (cleaned.length && cleaned[cleaned.length - 1].type === 'scene-break') cleaned.pop();
  return cleaned;
}

// ---------- helpers ----------

// Words are whatever stands between spaces, and every Chinese or Japanese character by itself (text 1.1), counted
// in one pass. The spaces are the same ones /\s/ knows.
const isSpace = (c) => c === 32 || (c >= 9 && c <= 13) || (c >= 160 && (c === 160 || c === 0x3000 || c === 0xfeff || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x1680));
const isWide = (c) => c <= 0x9fff || (c >= 0xd840 && c <= 0xd8bf) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef); // (0xd840… start the characters above U+20000)
function countWords(s) {
  let words = 0;
  let inside = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (isSpace(c)) inside = false;
    else if (c >= 0x2e80 && isWide(c)) { words++; inside = false; if (c >= 0xd800 && c < 0xdc00) i++; }
    else if (!inside) { words++; inside = true; }
  }
  return words;
}

function stats(text) {
  const blocks = parse(text);
  const scenes = blocks.filter((b) => b.type === 'scene-break').length + 1;
  const paragraphs = blocks.filter((b) => b.type !== 'scene-break').length;
  const words = countWords(plainText(blocks));
  return { scenes, paragraphs, words };
}

function plainText(nodes) {
  return nodes
    .map((n) => {
      if (n.type === 'text' || n.type === 'ruby') return n.value;
      if (n.type === 'break') return '\n';
      if (n.type === 'image') return n.alt;
      if (n.type === 'scene-break') return '\n';
      return plainText(n.children || []) + (['paragraph', 'heading', 'quote'].includes(n.type) ? '\n' : '');
    })
    .join('');
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function render(nodes) {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text': return esc(n.value);
        case 'ruby': return `<ruby>${esc(n.value)}<rt>${esc(n.reading)}</rt></ruby>`;
        case 'break': return '<br>';
        case 'italic': return `<em>${render(n.children)}</em>`;
        case 'bold': return `<strong>${render(n.children)}</strong>`;
        case 'underline': return `<u>${render(n.children)}</u>`;
        case 'paragraph': return `<p>${render(n.children)}</p>`;
        case 'heading': return `<h${n.level}>${render(n.children)}</h${n.level}>`;
        case 'quote': return `<blockquote>${render(n.children)}</blockquote>`;
        case 'scene-break': return '<hr>';
        case 'image': return `<img src="${esc(n.src)}" alt="${esc(n.alt)}">`;
        case 'link': return `<a href="${esc(n.href)}" rel="nofollow noopener">${render(n.children)}</a>`;
        default: return '';
      }
    })
    .join('');
}

// Problems a writing tool should flag. level 'error' = breaks a MUST rule; 'warning' = probably a mistake.
function lint(text) {
  const problems = [];
  const add = (level, line, message) => problems.push({ level, line, message });
  const src = normalize(text);
  const lines = src.split('\n');
  if (lines[0] === '---' && lines.slice(1).includes('---')) add('error', 1, 'Chapter files must not start with a front-matter block');
  if (/[​-‍⁠﻿]/.test(src.replace(/^﻿/, ''))) add('warning', 0, 'Contains invisible characters');
  let prevBreak = null;
  lines.forEach((line, i) => {
    const n = i + 1;
    if (isSceneBreak(line) && !QUOTE.test(line)) {
      if (line !== '* * *') add('warning', n, `Scene breaks are best written "* * *" (found "${line.trim()}"). Apps accept both`);
    }
    if (/^ {0,3}#{4,}[ \t]/.test(line)) add('warning', n, 'Only headings # to ### are supported; this line will show as plain text');
    if (/<\/?[a-zA-Z][^>]*>/.test(line)) add('warning', n, 'HTML tags are not supported and will show as plain text');
    const img = /^ {0,3}!\[((?:\\.|[^\]\\])*)\]\(([^()\s]*)\)[ \t]*$/.exec(line);
    if (img && !img[1].trim()) add('error', n, 'Images need alt text describing them');
    if (img && img[2] && !isRelativeLink(img[2])) add('error', n, 'Images must use a relative link to a file on the same host');
    if (img && img[2] && isRelativeLink(img[2]) && !/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(img[2])) add('warning', n, 'Image should be PNG, JPEG, WebP, GIF, AVIF or SVG');
    if (!img && /(?<!!)\[[^\]]+\]\([^)]*\)/.test(line)) add('warning', n, 'Links are not supported and will show as plain text');
    if (/^ {0,3}([-+]|\d+\.)[ \t]+\S/.test(line) && !isSceneBreak(line)) add('warning', n, 'Lists are not supported and will show as plain text');
  });
  const raw = [];
  lines.forEach((line, i) => { if (isSceneBreak(line) && !QUOTE.test(line)) raw.push(i); });
  for (let k = 0; k < raw.length; k++) {
    const between = lines.slice((k ? raw[k - 1] : -1) + 1, raw[k]).some((l) => !isBlank(l));
    if (!between) add('warning', raw[k] + 1, 'Scene break with no text before it will be ignored');
  }
  if (raw.length && !lines.slice(raw[raw.length - 1] + 1).some((l) => !isBlank(l))) add('warning', raw[raw.length - 1] + 1, 'Scene break at the end of the chapter will be ignored');
  const ctx = { unmatched: [] };
  parse(src, ctx);
  for (const u of ctx.unmatched) add('warning', 0, `Unmatched formatting marker "${u}" will show as plain text (use \\${u[0]} to show it on purpose)`);
  return problems;
}

// Author notes: one or more paragraphs with inline styles and https links. No headings, images or scene breaks.
function parseNote(text, ctx) {
  return normalize(text)
    .split(/\n[ \t]*\n/)
    .filter((p) => p.trim())
    .map((p) => ({ type: 'paragraph', children: parseInline(joinLines(p.split('\n')), ctx, { allowLinks: true }) }));
}

const IMAGE_TYPES = /\.(png|jpe?g|webp|gif|avif|svg)$/i;

module.exports = { sameOrigin, countWords, parse, parseInline, parseNote, render, lint, stats, plainText, isRelativeLink, IMAGE_TYPES, MAX_NESTING, MAX_MARKERS };
