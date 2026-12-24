'use strict';
// Covers and the colour they lend. Each novel tints its own screens with the main colour of its cover,
// paired with a text colour that reads well on it (at least 4.5:1). The same sums as Serial Reader
// (app/js/art.js there), so a novel looks the same on both sides. A novel without a cover gets one drawn
// from its title by the cover maker (lib/cover.js) until the author picks their own.
/* global h, picture, Covers, ws */

const INK = '#111111';
const PAPER = '#ffffff';
const hashOf = (text) => {
  let n = 2166136261;
  for (const ch of String(text)) n = Math.imul(n ^ ch.codePointAt(0), 16777619) >>> 0;
  return n;
};

// ---------- colour sums ----------

function hslToRgb([hue, s, l]) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + hue / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)].map((x) => Math.round(x * 255));
}
function rgbToHsl([r, g, b]) {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hue * 60 + 360) % 360, Math.min(1, s), l];
}
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

// A background from any colour, and the ink that reads on it. The colour moves lighter or darker
// only as far as it must for 4.5:1.
function toneFrom([hue, s, l]) {
  const light = luminance(hslToRgb([hue, s, l])) > 0.24;
  const ink = luminance(light ? [17, 17, 17] : [255, 255, 255]);
  let level = Math.min(0.86, Math.max(0.12, l));
  for (let i = 0; i < 60 && contrast(luminance(hslToRgb([hue, s, level])), ink) < 4.6; i++) level += light ? 0.01 : -0.01;
  return { back: `rgb(${hslToRgb([hue, s, level]).join(' ')})`, ink: light ? INK : PAPER };
}

// The colour a picture is mostly about: pixels vote for their hue, vivid ones count for more, and
// near-black, near-white and grey count for little.
function mainColour(pixels) {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, h: [0, 0], s: 0, l: 0 }));
  let greyWeight = 0;
  let greyL = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [hue, s, l] = rgbToHsl([pixels[i], pixels[i + 1], pixels[i + 2]]);
    const chroma = s * (1 - Math.abs(2 * l - 1));
    if (chroma < 0.08) {
      greyWeight += 1;
      greyL += l;
      continue;
    }
    const w = 0.15 + chroma;
    const bin = bins[Math.floor(hue / 15) % 24];
    const rad = (hue * Math.PI) / 180;
    bin.weight += w;
    bin.h[0] += Math.cos(rad) * w;
    bin.h[1] += Math.sin(rad) * w;
    bin.s += s * w;
    bin.l += l * w;
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (best.weight < greyWeight * 0.06 || !best.weight) return greyWeight ? [0, 0, greyL / greyWeight] : null;
  return [((Math.atan2(best.h[1], best.h[0]) * 180) / Math.PI + 360) % 360, best.s / best.weight, best.l / best.weight];
}

// The cover as a picture: the author's own, or one drawn from the title. n: { slug, title, cover }.
function drawnCoverUrl(title) {
  const n = hashOf(title);
  const style = ['geometric', 'gradient'][n % 2]; // the two with the most colour
  const palette = Covers.PALETTES[(n >>> 4) % Covers.PALETTES.length].id;
  const svgText = Covers.render({ title: title || 'Untitled', subtitle: '', author: (ws && ws.author && ws.author.name) || '', style, palette, colors: {}, seed: n % 7 });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}
// Before publishing: a novel without a picture of its own gets the drawn one as a real picture, so readers see
// what the author sees here. Drawn again when the title or the author's name changes.
async function drawMissingCovers() {
  for (const n of ws.novels.filter((x) => !x.cover)) {
    const of = `${n.title}\n${(ws.author && ws.author.name) || ''}`;
    if ((await api('GET', `api/novels/${n.slug}/drawn-cover`)).of === of) continue;
    const blob = await coverJpeg(drawnCoverUrl(n.title));
    await api('POST', `api/novels/${n.slug}/files`, { kind: 'drawn-cover', name: 'cover.jpg', data: await blobBase64(blob), of });
  }
}
function coverOf(n, cls = 'cover') {
  const attrs = { class: cls, alt: '', width: 300, height: 450 };
  return n.cover ? picture(`api/novels/${n.slug}/files/${n.cover}`, attrs) : h('img', { ...attrs, src: drawnCoverUrl(n.title) });
}

// Gives an element (class "tone") the colour of the cover picture shown in it, once that has loaded.
const toneCache = new Map();
function applyTone(el, img, key) {
  const paint = (t) => { el.style.setProperty('--tone', t.back); el.style.setProperty('--tone-ink', t.ink); };
  if (toneCache.has(key)) paint(toneCache.get(key));
  const look = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 28;
      c.height = 42;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 28, 42);
      const colour = mainColour(g.getImageData(0, 0, 28, 42).data);
      if (!colour) return;
      // A nearly grey cover would make a dull page: ink instead.
      toneCache.set(key, colour[1] < 0.12 ? { back: '#1d1d22', ink: PAPER } : toneFrom(colour));
      paint(toneCache.get(key));
    } catch { /* the plain colour stays */ }
  };
  if (img.complete && img.naturalWidth) look(); else img.addEventListener('load', look, { once: true });
  return el;
}
