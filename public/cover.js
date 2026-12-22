'use strict';
// "Make a cover" on a novel's About the story tab: pick a style and a palette from a grid of designs
// drawn from the novel's own title and the author's name, change the colours, and save it as the
// novel's cover (an SVG file, through the same path as an uploaded picture, which cleans it).
// The designs are drawn by window.Covers (lib/cover.js), the same in both versions.
/* global h, api, fill, flush, toast, fail, modal, route, ws, Covers */

const COLOR_FIELDS = [['bg', 'Background'], ['ink', 'Lettering'], ['accent', 'Accent']];
const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function downloadBlob(blob, name) {
  const href = URL.createObjectURL(blob);
  h('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

// The cover as a JPEG, drawn by this browser with its own fonts (for sites that don't take SVG).
function coverJpeg(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Covers.W;
      canvas.height = Covers.H;
      canvas.getContext('2d').drawImage(img, 0, 0, Covers.W, Covers.H);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This browser couldn’t make a picture.'))), 'image/jpeg', 0.9);
    };
    img.onerror = () => reject(new Error('This browser couldn’t draw the cover.'));
    img.src = svgUrl(svg);
  });
}

async function openCoverMaker(proj, slug) {
  const nv = proj.novel;
  const saved = await api('GET', `api/novels/${slug}/cover-design`).catch(() => ({}));
  const spec = {
    title: nv.title || '',
    subtitle: saved.subtitle || '',
    author: (ws.author && ws.author.name) || '',
    style: saved.style || 'typographic',
    palette: saved.palette || Covers.PALETTES[0].id,
    colors: { ...(saved.colors || {}) },
    seed: saved.seed || 0,
  };
  const paletteOf = () => Covers.PALETTES.find((p) => p.id === spec.palette) || Covers.PALETTES[0];
  const colorOf = (k) => spec.colors[k] || paletteOf()[k];

  const preview = h('img', { class: 'cover-big', width: 320, height: 480, alt: '' });
  const grid = h('div', { class: 'cover-grid', role: 'group', 'aria-label': 'Styles' });
  const swatches = h('div', { class: 'cover-swatches', role: 'group', 'aria-label': 'Palettes' });
  const colorBox = h('div', { class: 'cover-colors' });
  const warning = h('p', { class: 'cover-warning', role: 'status' });
  const shuffle = h('button', { type: 'button', class: 'plain small', onclick: () => { spec.seed += 1; draw(); } }, 'Try another pattern');

  const input = (key, label, placeholder) => h('label', { class: 'cover-field' }, h('span', {}, label),
    h('input', { type: 'text', value: spec[key], placeholder, maxlength: key === 'title' ? 200 : 120, oninput: (e) => { spec[key] = e.target.value; draw(); } }));

  function draw() {
    const svg = Covers.render(spec);
    preview.src = svgUrl(svg);
    preview.alt = Covers.describe(spec);
    fill(grid, Covers.STYLES.map((s) => h('button', { type: 'button', class: `cover-thumb ${s.id === spec.style ? 'on' : ''}`, 'aria-pressed': String(s.id === spec.style), onclick: () => { spec.style = s.id; draw(); } },
      h('img', { src: svgUrl(Covers.render({ ...spec, style: s.id })), alt: '', width: 120, height: 180, loading: 'lazy' }),
      h('span', {}, s.name))));
    fill(swatches, Covers.PALETTES.map((p) => h('button', { type: 'button', class: `swatch ${p.id === spec.palette ? 'on' : ''}`, title: p.name, 'aria-label': `${p.name} palette`, 'aria-pressed': String(p.id === spec.palette),
      style: `--a:${p.bg};--b:${p.ink};--c:${p.accent}`, onclick: () => { spec.palette = p.id; spec.colors = {}; draw(); } }, h('span', { 'aria-hidden': 'true' }))));
    fill(colorBox, COLOR_FIELDS.map(([k, label]) => h('label', { class: 'cover-color' },
      h('input', { type: 'color', value: colorOf(k), oninput: (e) => { spec.colors[k] = e.target.value; draw(); } }), h('span', {}, label))),
    Object.keys(spec.colors).length ? h('button', { type: 'button', class: 'link-button small', onclick: () => { spec.colors = {}; draw(); } }, `Back to ${paletteOf().name}’s colours`) : null);
    const ratio = Covers.readable(spec);
    warning.textContent = ratio < 4.5 ? `The title may be hard to read on this background (contrast ${ratio.toFixed(1)}:1; aim for 4.5:1 or more).` : '';
    shuffle.hidden = !['geometric', 'gradient'].includes(spec.style);
  }

  const save = async () => {
    try {
      await flush();
      const svg = Covers.render(spec);
      const alt = Covers.describe(spec);
      const r = await api('POST', `api/novels/${slug}/files`, { kind: 'cover', name: 'cover.svg', data: btoa(unescape(encodeURIComponent(svg))) });
      // Describe it for people who can't see it, unless the author wrote their own description.
      const keepTheirs = nv.cover_alt && nv.cover_alt !== saved.alt;
      nv.cover = r.name;
      if (!keepTheirs) nv.cover_alt = alt;
      await api('PUT', `api/novels/${slug}`, proj);
      await api('PUT', `api/novels/${slug}/cover-design`, { style: spec.style, palette: spec.palette, colors: spec.colors, seed: spec.seed, subtitle: spec.subtitle, alt: keepTheirs ? saved.alt : alt });
      dlg.close();
      toast(keepTheirs ? 'Cover saved. Check that your description still fits it.' : 'Cover saved, with a description for people who can’t see it.');
      route();
    } catch (err) { fail(err); }
  };
  const download = async () => {
    try {
      const blob = await coverJpeg(Covers.render(spec));
      downloadBlob(blob, `${slug}-cover.jpg`);
    } catch (err) { fail(err); }
  };

  const dlg = modal('Make a cover', h('div', { class: 'cover-maker' },
    h('div', { class: 'cover-stage' }, preview, warning),
    h('div', { class: 'cover-controls' },
      h('h3', {}, 'Style'), grid,
      h('h3', {}, 'Colours'), swatches, colorBox, shuffle,
      h('h3', {}, 'Words'),
      input('title', 'Title'), input('subtitle', 'Line under the title (optional)', 'e.g. Book One'), input('author', 'Your name'),
      h('p', { class: 'hint' }, 'Covers use the fonts already on each reader’s device, so letters can look a little different from here. The file is a crisp SVG; download a JPEG for sites that want one.'))), [
    h('button', { type: 'button', class: 'plain', onclick: download }, 'Download JPEG'),
    h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
    h('button', { type: 'button', onclick: save }, 'Use this cover'),
  ], { wide: true });
  draw();
}

const coverMakerButton = (proj, slug) => h('button', { type: 'button', class: 'plain', onclick: () => openCoverMaker(proj, slug).catch(fail) }, 'Make a cover');
