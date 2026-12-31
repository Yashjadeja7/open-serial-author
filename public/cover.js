'use strict';
// A novel's cover: the author's own picture first (choose it, drop it, or paste it; then drag it into
// place), or one drawn from the title. Pictures are made the right shape and size here, so there is no
// "file too big" and nothing to prepare in another program.
// "Draw one" picks a style and a palette from a grid of designs drawn from the novel's own title and the
// author's name (window.Covers, lib/cover.js), and saves an SVG through the same path as a picture.
/* global Strip, h, api, fill, flush, toast, fail, modal, route, ws, icon, coverOf, Covers */

// ---------- pictures from the author's device ----------

const MAX_PICTURE = 1.9 * 1024 * 1024; // the format's limit is 2 MB (text 5.4)
async function readPicture(file) {
  if (!file) return null;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch {
    URL.revokeObjectURL(url);
    throw new Error(/hei[cf]/i.test(`${file.type} ${file.name}`) ? 'This browser can’t open iPhone (HEIC) photos. Take a screenshot of it, or save it as a JPEG first.' : 'That file isn’t a picture this browser can open. Try a JPEG or PNG.');
  }
  return { img, url, width: img.naturalWidth || 1200, height: img.naturalHeight || 1800 };
}
const canvasBlob = (canvas, type, quality) => new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('This browser couldn’t make a picture.'))), type, quality));
const blobBase64 = (blob) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });

// Part of a picture (sx, sy, sw, sh) as a JPEG at most `max` on its longer side, always under the limit.
async function pictureJpeg(pic, { sx = 0, sy = 0, sw = pic.width, sh = pic.height, max = 2400 } = {}) {
  let scale = Math.min(1, max / Math.max(sw, sh));
  for (let quality = 0.9; ; quality -= 0.08) {
    if (quality < 0.6) { quality = 0.86; scale *= 0.75; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; // see-through pictures get a white background
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(pic.img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, 'image/jpeg', quality);
    if (blob.size <= MAX_PICTURE) return blob;
  }
}
// A picture for a chapter, the glossary or the profile, ready to send: small files go as they are, big ones
// are made smaller. Answers { name, data }.
async function fitPicture(file, { max = 2000 } = {}) {
  const keep = /^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type);
  const pic = await readPicture(file);
  URL.revokeObjectURL(pic.url);
  const turned = file.type === 'image/jpeg' && Strip.isTurned(new Uint8Array(await file.slice(0, 262144).arrayBuffer())); // a phone photo on its side: turned for real
  if (keep && !turned && file.size <= MAX_PICTURE && Math.max(pic.width, pic.height) <= max * 1.5) return { name: file.name || 'picture.png', data: await blobBase64(file) };
  const blob = await pictureJpeg(pic, { max });
  return { name: `${(file.name || 'picture').replace(/\.[^.]*$/, '')}.jpg`, data: await blobBase64(blob) };
}

// A place to choose, drop or paste a picture. onpick(file)
function pictureDrop(onpick, { label = 'Choose a picture', hint = 'or drop one here, or paste it' } = {}) {
  const input = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', onchange: () => { if (input.files[0]) onpick(input.files[0]); input.value = ''; } });
  const el = h('label', { class: 'drop' }, input, icon('picture'), h('strong', {}, label), h('span', { class: 'hint' }, hint));
  const over = (on) => (e) => { e.preventDefault(); el.classList.toggle('over', on); };
  el.addEventListener('dragover', over(true));
  el.addEventListener('dragleave', over(false));
  el.addEventListener('drop', (e) => { over(false)(e); const f = [...e.dataTransfer.files].find((x) => /^image\//.test(x.type)) || e.dataTransfer.files[0]; if (f) onpick(f); });
  return el;
}

// The picture inside a cover-shaped frame: drag to move it, slide to zoom.
function coverCropper(pic) {
  const RATIO = 2 / 3;
  const fits = Math.min(pic.width / RATIO, pic.height); // the tallest cover-shaped piece of the picture
  let zoom = 1;
  let cx = pic.width / 2;
  let cy = pic.height / 2;
  const img = h('img', { src: pic.url, alt: '', draggable: 'false' });
  const frame = h('div', { class: 'crop', tabindex: '0', role: 'group', 'aria-label': 'Your cover. Drag, or use the arrow keys, to move the picture.' }, img);
  const piece = () => {
    const sh = fits / zoom;
    const sw = sh * RATIO;
    cx = Math.min(pic.width - sw / 2, Math.max(sw / 2, cx));
    cy = Math.min(pic.height - sh / 2, Math.max(sh / 2, cy));
    return { sx: cx - sw / 2, sy: cy - sh / 2, sw, sh };
  };
  const draw = () => {
    const { sx, sy, sw, sh } = piece();
    Object.assign(img.style, { width: `${(pic.width / sw) * 100}%`, height: `${(pic.height / sh) * 100}%`, left: `${(-sx / sw) * 100}%`, top: `${(-sy / sh) * 100}%` });
  };
  let from = null;
  frame.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY, cx, cy }; frame.setPointerCapture(e.pointerId); });
  frame.addEventListener('pointermove', (e) => { if (!from) return; const s = piece().sw / frame.clientWidth; cx = from.cx - (e.clientX - from.x) * s; cy = from.cy - (e.clientY - from.y) * s; draw(); });
  for (const t of ['pointerup', 'pointercancel']) frame.addEventListener(t, () => { from = null; });
  const slide = h('input', { type: 'range', min: '1', max: '4', step: '0.01', value: '1', 'aria-label': 'Zoom', oninput: () => { zoom = Number(slide.value); draw(); } });
  frame.addEventListener('wheel', (e) => { e.preventDefault(); slide.value = zoom = Math.min(4, Math.max(1, zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06))); draw(); }, { passive: false });
  frame.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    cx -= d[0] * piece().sw * 0.03; cy -= d[1] * piece().sh * 0.03; draw();
  });
  draw();
  return { el: h('div', { class: 'cropper' }, frame, h('label', { class: 'zoom' }, h('span', {}, 'Zoom'), slide)), jpeg: () => pictureJpeg(pic, piece()), small: fits < 750 };
}

// Everything about the cover in one place. Opens from the cover itself, wherever it shows.
function openCover(proj, slug) {
  const nv = proj.novel;
  const body = h('div', { class: 'cover-sheet' });
  const start = () => { body.classList.remove('placing'); fill(body,
    coverOf({ slug, title: nv.title, cover: nv.cover }),
    h('div', { class: 'cover-choices' },
      pictureDrop(place, { label: 'Use my own picture' }),
      h('button', { type: 'button', class: 'plain', onclick: () => { dlg.close(); openCoverMaker(proj, slug).catch(fail); } }, icon('feather'), nv.cover ? 'Draw a new one from the title' : 'Draw one from the title'),
      h('p', { class: 'hint' }, nv.cover ? null : 'This one was drawn for you so your novel never looks bare. ', 'Any picture works: we make it the right shape and size. Use one you made or may use.'))); };
  async function place(file) {
    try {
      const pic = await readPicture(file);
      const crop = coverCropper(pic);
      const alt = h('input', { type: 'text', maxlength: 1000, value: /^Cover of “/.test(nv.cover_alt || '') ? '' : nv.cover_alt || '', placeholder: 'e.g. A white lighthouse on a dark marsh' });
      const use = h('button', { type: 'button', onclick: async () => {
        use.disabled = true;
        try {
          await flush();
          await api('POST', `api/novels/${slug}/files`, { kind: 'cover', name: 'cover.jpg', data: await blobBase64(await crop.jpeg()) });
          await api('PUT', `api/novels/${slug}`, { novel: { ...(await api('GET', `api/novels/${slug}`)).project.novel, cover_alt: alt.value.trim() || `Cover of “${nv.title}”` } });
          dlg.close();
          URL.revokeObjectURL(pic.url);
          toast('That’s your cover now.');
          route();
        } catch (e) { fail(e); use.disabled = false; }
      } }, 'Use this cover');
      body.classList.add('placing');
      fill(body, crop.el, h('div', { class: 'cover-choices' },
        h('p', {}, 'Drag the picture until it looks right.'),
        crop.small ? h('p', { class: 'notice warn' }, 'This picture is small, so it may look blurry on big screens.') : null,
        h('label', {}, 'What’s on it? (optional)', alt), h('p', { class: 'hint' }, 'Read aloud to readers who can’t see it.'),
        h('div', { class: 'row' }, use, h('button', { type: 'button', class: 'plain', onclick: start }, 'Another one'))));
    } catch (e) { fail(e); }
  }
  const paste = (e) => { const f = [...(e.clipboardData || { files: [] }).files].find((x) => /^image\//.test(x.type)); if (f) { e.preventDefault(); place(f); } };
  const dlg = modal('Cover', body, [], { wide: true, onclose: () => document.removeEventListener('paste', paste) });
  document.addEventListener('paste', paste);
  start();
}

const COLOR_FIELDS = [['bg', 'Background'], ['ink', 'Lettering'], ['accent', 'Accent']];
const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function downloadBlob(blob, name) {
  const href = URL.createObjectURL(blob);
  h('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

// The cover as a JPEG, drawn by this browser with its own fonts (for sites that don't take SVG).
function coverJpeg(src) {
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
    img.src = src;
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
      const blob = await coverJpeg(svgUrl(Covers.render(spec)));
      downloadBlob(blob, `${slug}-cover.jpg`);
    } catch (err) { fail(err); }
  };

  const dlg = modal('Draw a cover', h('div', { class: 'cover-maker' },
    h('div', { class: 'cover-stage' }, preview, warning),
    h('div', { class: 'cover-controls' },
      h('h3', {}, 'Style'), grid,
      h('h3', {}, 'Colours'), swatches, colorBox, shuffle,
      h('h3', {}, 'Words'),
      input('title', 'Title'), input('subtitle', 'Line under the title (optional)', 'e.g. Book One'), input('author', 'Your name'),
      h('p', { class: 'hint' }, 'Need it for a social page or another site? ', h('button', { type: 'button', class: 'link-button', onclick: download }, 'Save it as a picture')))), [
    h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
    h('button', { type: 'button', onclick: save }, 'Use this cover'),
  ], { wide: true });
  draw();
}

