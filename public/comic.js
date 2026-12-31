'use strict';
// A chapter of a comic (window.Strip, lib/strip.js): many pictures at once instead of a page to type on.
// "Pictures" shows them all to put in order; "What’s said" shows each one large, with room for its words.
// The chapter's text stays the only thing that is saved: this board reads it and writes it (editor.js).
// Long pictures are cut into slices here, in the browser, before they are sent.
/* global Strip, Unzip, h, fill, api, toast, fail, icon, onPage, picture, plural, field, readPicture, canvasBlob, blobBase64, MAX_PICTURE */

// ---------- one file from the author -> one or more pictures the format allows ----------

// How much happens in a row of the picture: 0 is one colour, or a soft change of colour. For finding a good place to cut.
function rowsOf(pic, scale) {
  const [W, H] = [400, 1024];
  const canvas = h('canvas', { width: W, height: H });
  const g = canvas.getContext('2d', { willReadFrequently: true });
  let band = -1;
  let data = null;
  return (y) => {
    const n = Math.floor(y / H);
    if (n !== band) {
      band = n;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, W, H);
      g.drawImage(pic.img, 0, -n * H, W, pic.height * scale);
      data = g.getImageData(0, 0, W, H).data;
    }
    let busy = 0;
    for (let p = (y - n * H) * W * 4, end = p + (W - 1) * 4; p < end; p += 4) if (Math.abs(data[p] - data[p + 4]) + Math.abs(data[p + 1] - data[p + 5]) + Math.abs(data[p + 2] - data[p + 6]) > 40) busy++;
    return busy;
  };
}
// The pictures inside a comic book archive (CBZ, or any ZIP), in the order of their names. Each is opened when it's its turn.
// Answers { files: [{ name, open() -> File }], manga }: manga is true when it says that its pages go from right to left.
const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' };
const isArchive = (f) => /\.(cbz|zip)$/i.test(f.name) || /^application\/(zip|x-zip-compressed|x-cbz|vnd\.comicbook\+zip)$/.test(f.type);
async function openArchive(file) {
  if (file.size > 1024 ** 3) throw new Error('it’s over 1 GB. Open it on your computer and drop in one chapter at a time');
  const zip = Unzip.openZip(new Uint8Array(await file.arrayBuffer()), { maxEntry: 128 * 1024 * 1024, maxTotal: 2 * 1024 ** 3 });
  const kind = (n) => PICTURE_TYPES[(/\.(\w+)$/.exec(n) || [])[1]?.toLowerCase()];
  const names = zip.names().filter((n) => kind(n) && !/(^|\/)(\.|__MACOSX\/)/.test(n)).sort(Strip.byName);
  if (!names.length) throw new Error('there are no pictures in it');
  const info = zip.names().find((n) => /(^|\/)ComicInfo\.xml$/i.test(n));
  const manga = Boolean(info) && /<Manga>\s*YesAndRightToLeft\s*<\/Manga>/i.test(new TextDecoder().decode(zip.get(info)));
  return { manga, files: names.map((n) => ({ name: n.split('/').pop(), open: () => new File([zip.get(n)], n.split('/').pop(), { type: kind(n) }) })) };
}

async function slice(pic, scale, from, to) {
  const canvas = h('canvas', { width: Math.max(1, Math.round(pic.width * scale)), height: to - from });
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; // see-through pictures get a white background
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(pic.img, 0, -from, canvas.width, pic.height * scale); // the whole picture, moved up: so slices fit each other exactly
  for (let quality = 0.92; quality > 0.45; quality -= 0.08) {
    let blob = await canvasBlob(canvas, 'image/webp', quality);
    if (blob.type !== 'image/webp') blob = await canvasBlob(canvas, 'image/jpeg', quality); // Safari can't make WebP
    if (blob.size <= MAX_PICTURE) return blob;
  }
  throw new Error('it’s over 2 MB, even after making it smaller');
}
// A picture within the limits goes as it is, untouched. Answers [{ blob, name }].
// pages: this is a page to turn, so it's never cut. One that is too big is made smaller.
async function slicesOf(file, pages) {
  const pic = await readPicture(file);
  try {
    const base = (file.name || 'picture').replace(/\.[^.]*$/, '');
    const vector = file.type === 'image/svg+xml';
    const fits = file.size <= MAX_PICTURE && Math.max(pic.width, pic.height) <= Strip.MAX_SIDE;
    if (file.type === 'image/gif' && !fits) throw new Error('it moves, so the desk can’t change it. Make it smaller than 2 MB and 4096 pixels');
    if (fits && /^image\/(png|jpeg|webp|gif)$/.test(file.type) && !Strip.isTurned(new Uint8Array(await file.slice(0, 262144).arrayBuffer()))) return [{ blob: file, name: file.name }];
    const whole = Strip.PAGE_SIDE / Math.max(pic.width, pic.height);
    const scale = pages ? (vector ? whole : Math.min(1, whole)) : vector ? Strip.MAX_WIDTH / pic.width : Math.min(1, Strip.MAX_WIDTH / pic.width);
    const tall = Math.max(1, Math.round(pic.height * scale));
    const cuts = pages ? [tall] : Strip.cutsFor(tall, rowsOf(pic, scale));
    const out = [];
    for (const [i, to] of cuts.entries()) {
      const blob = await slice(pic, scale, i ? cuts[i - 1] : 0, to);
      out.push({ blob, name: `${base}${cuts.length > 1 ? `-${i + 1}` : ''}.${blob.type.slice(6).replace('jpeg', 'jpg')}` });
    }
    return out;
  } finally { URL.revokeObjectURL(pic.url); }
}

// ---------- the board ----------

// text(): the chapter as it is now; write(text, { typed }): keep it. tools: buttons for its top row.
// novel: how the comic is read (layout, page_direction); entry.sides: { 'images/…': 'alone' | 'start' }, for pages.
// changed(): keep those. fresh: no chapter has pictures yet, so this is the moment to ask how it's read.
// Answers { el, load(text), count }.
function comicBoard({ slug, id, text, write, novel, entry, changed, fresh = false, tools = [] }) {
  const isPages = () => novel.layout === 'pages';
  const direction = () => (isPages() ? Strip.pageDirection(novel) : 'ltr');
  const reads = (layout, turn) => { novel.layout = layout; if (layout === 'pages') novel.page_direction = turn || Strip.pageDirection(novel); else delete novel.page_direction; changed(); draw(); };
  let blocks = Strip.toBlocks(text());
  let mode = 'pictures';
  let busy = null; // { done, total } while pictures are being added
  let chosen = null; // the picture whose buttons show
  const el = h('div', { class: 'comic-board' });
  const body = h('div', {});
  const status = h('p', { class: 'small muted comic-status', role: 'status' });
  const isPic = (b) => b.src !== undefined;
  const pics = () => blocks.filter(isPic);
  const src = (b) => `api/novels/${slug}/files/${b.src}`;
  const save = (typed = false) => { write(Strip.toText(blocks), { typed }); drawStatus(); };
  const nameOf = (b) => (isPic(b) ? `Picture ${pics().indexOf(b) + 1}` : 'Text');

  const drawStatus = () => {
    const all = pics();
    const left = all.filter((b) => !b.alt || !Strip.isWritten(b.alt)).length;
    status.textContent = busy ? `Adding ${busy.done + 1} of ${busy.total}…` : !all.length ? '' : `${plural(all.length, 'picture')}${left ? ` · ${left === all.length ? 'no words yet' : `${left} without words`}` : ' · all have words'}`;
  };

  // ----- adding -----
  const input = h('input', { type: 'file', accept: 'image/*,.cbz,.zip', multiple: true, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', onchange: () => { const files = [...input.files]; input.value = ''; add(files); } });
  async function add(files, at = blocks.length) {
    if (busy) return toast('Still adding the last ones. One moment.');
    const failed = [];
    const asked = [...files].sort((a, b) => Strip.byName(a.name, b.name));
    files = [];
    let manga = false;
    for (const f of asked) {
      if (/\.(cbr|rar|cb7|7z|pdf)$/i.test(f.name)) { failed.push([f.name, 'the desk can’t open this kind of file. Save it as a CBZ or ZIP, or drop in the pictures']); continue; }
      if (!isArchive(f)) { files.push({ name: f.name, open: () => f }); continue; }
      try { const a = await openArchive(f); files.push(...a.files); manga = manga || a.manga; } catch (e) { failed.push([f.name, e.message.replace(/\.$/, '')]); }
    }
    if (manga && fresh && !blocks.length && !(isPages() && direction() === 'rtl')) { reads('pages', 'rtl'); toast('This one says that it’s a manga, so its pages turn from right to left.'); }
    if (!files.length) return draw(), showProblems(failed);
    const added = [];
    busy = { done: 0, total: files.length };
    draw();
    try {
      for (const f of files) {
        if (!el.isConnected) return toast(`You left the page, so only ${busy.done} of ${files.length} were added.`);
        drawStatus();
        try {
          const file = f.open();
          const slices = await slicesOf(file, isPages());
          const next = [];
          for (const s of slices) {
            const r = await api('POST', `api/novels/${slug}/files`, { kind: 'image', name: `${id.slice(0, 20)}-${s.name}`, data: await blobBase64(s.blob) });
            next.push({ src: r.name, alt: '' });
          }
          at = Math.min(at, blocks.length);
          blocks.splice(at, 0, ...next);
          at += next.length;
          added.push(...next);
          if (el.isConnected) { save(); draw(); }
        } catch (e) { failed.push([f.name, e.message]); }
        busy.done++;
      }
    } finally { busy = null; draw(); }
    showProblems(failed);
    if (added.length) toast(added.length > files.length - failed.length ? `Added ${plural(files.length - failed.length, 'file')}, cut into ${plural(added.length, 'picture')}. Readers won’t see the cuts.` : `Added ${plural(added.length, 'picture')}.`, { label: 'Undo', run: () => { blocks = blocks.filter((b) => !added.includes(b)); save(); draw(); } });
  }
  const problems = h('div', {});
  function showProblems(failed) {
    if (failed.length) fill(problems, h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, failed.length === 1 ? 'One file wasn’t added.' : `${failed.length} files weren’t added.`)), h('ul', {}, failed.slice(0, 8).map(([n, why]) => h('li', {}, `${n}: ${why}`)), failed.length > 8 ? h('li', {}, `…and ${failed.length - 8} more`) : null))); else fill(problems);
  }

  // ----- order -----
  function move(b, to, open = true) {
    const from = blocks.indexOf(b);
    blocks.splice(from, 1);
    blocks.splice(Math.max(0, Math.min(to > from ? to - 1 : to, blocks.length)), 0, b);
    if (blocks.indexOf(b) !== from) save();
    chosen = open ? b : null;
    draw();
    focusOn(b);
  }
  function remove(b) {
    const at = blocks.indexOf(b);
    blocks.splice(at, 1);
    chosen = null;
    save(); draw();
    focusOn(blocks[Math.min(at, blocks.length - 1)]);
    toast(isPic(b) ? 'Taken out.' : 'Text taken out.', { label: 'Undo', run: () => { blocks.splice(Math.min(at, blocks.length), 0, b); save(); draw(); } });
  }
  const tiles = () => [...body.querySelectorAll('.tile')];
  const focusOn = (b) => { const t = tiles()[blocks.indexOf(b)]; if (t) t.querySelector('button').focus({ preventScroll: false }); };

  // Which gap between tiles a point is nearest to: 0 is before the first one.
  function gapAt(x, y) {
    const all = tiles();
    const rtl = getComputedStyle(body).direction === 'rtl';
    const i = all.findIndex((t) => { const r = t.getBoundingClientRect(); const mid = r.left + r.width / 2; return y < r.bottom && (y < r.top || (rtl ? x > mid : x < mid)); });
    return i < 0 ? all.length : i;
  }
  const showGap = (n) => tiles().forEach((t, i, all) => { t.classList.toggle('gap-before', i === n); t.classList.toggle('gap-after', n === all.length && i === n - 1); });

  // Dragging: with a mouse at once, with a finger after holding it still for a moment (so the page still scrolls).
  let drag = null;
  let justDragged = false;
  function hold(ev, b, tile) {
    if (busy || drag || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    drag = { b, tile, x: ev.clientX, y: ev.clientY, at: [ev.clientX, ev.clientY], pointer: ev.pointerId, on: false };
    if (ev.pointerType !== 'mouse') drag.timer = setTimeout(lift, 350);
  }
  function lift() {
    const r = drag.tile.getBoundingClientRect();
    drag.on = true;
    drag.off = [drag.x - r.left, drag.y - r.top];
    drag.ghost = drag.tile.cloneNode(true);
    drag.ghost.className = 'tile ghost';
    drag.ghost.setAttribute('aria-hidden', 'true');
    drag.ghost.style.width = `${r.width}px`;
    document.body.append(drag.ghost);
    drag.tile.classList.add('lifted');
    const step = () => {
      if (!drag || !drag.on) return;
      const [x, y] = drag.at;
      const edge = 90;
      if (y < edge) scrollBy({ top: -(edge - y) / 5, behavior: 'instant' }); else if (y > innerHeight - edge) scrollBy({ top: (y - innerHeight + edge) / 5, behavior: 'instant' });
      drag.ghost.style.translate = `${x - drag.off[0]}px ${y - drag.off[1]}px`;
      showGap((drag.gap = gapAt(x, y)));
      requestAnimationFrame(step);
    };
    step();
  }
  function drop(keep) {
    if (!drag) return;
    const d = drag;
    drag = null;
    clearTimeout(d.timer);
    if (!d.on) return;
    justDragged = true; // the click that follows isn't one
    setTimeout(() => { justDragged = false; });
    d.ghost.remove();
    d.tile.classList.remove('lifted');
    showGap(-1);
    if (keep && blocks.includes(d.b)) move(d.b, d.gap, false);
  }
  onPage(document, 'pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.pointer) return;
    drag.at = [ev.clientX, ev.clientY];
    if (drag.on || Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 7) return;
    if (drag.timer) drop(false); else lift(); // a finger that moves early is scrolling
  });
  onPage(document, 'pointerup', () => drop(true));
  onPage(document, 'pointercancel', () => drop(false));
  // A finger on a page that is still rolling only stops it: the browser keeps that touch for scrolling.
  onPage(document, 'touchstart', (ev) => { if (drag && !ev.cancelable) drop(false); }, { passive: false });
  onPage(document, 'touchmove', (ev) => { if (drag && drag.on) ev.preventDefault(); }, { passive: false });
  onPage(document, 'keydown', (ev) => { if (ev.key === 'Escape' && drag && drag.on) { ev.preventDefault(); ev.stopImmediatePropagation(); drop(false); } }, { capture: true });
  onPage(window, 'hashchange', () => drop(false));

  // Files from the computer land where they are dropped.
  const hasFiles = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
  let over = 0;
  onPage(document, 'dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    el.classList.add('over');
    if (mode === 'pictures') showGap(gapAt(ev.clientX, ev.clientY));
    clearTimeout(over);
    over = setTimeout(() => { el.classList.remove('over'); showGap(-1); }, 250);
  });
  onPage(document, 'drop', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (document.querySelector('dialog[open]')) return;
    add([...ev.dataTransfer.files], mode === 'pictures' && blocks.length ? gapAt(ev.clientX, ev.clientY) : blocks.length);
  });
  onPage(document, 'paste', (ev) => {
    const files = [...((ev.clipboardData && ev.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type));
    if (!files.length || document.querySelector('dialog[open]') || /^(TEXTAREA|INPUT)$/.test(ev.target.tagName)) return;
    ev.preventDefault();
    add(files);
  });

  // ----- drawing -----
  const button = (name, label, run, off = false) => h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, disabled: off, onclick: run }, icon(name));
  // Which pages readers with a wide screen see side by side. Known once the pictures here have loaded.
  let marking = 0;
  function markPairs() {
    cancelAnimationFrame(marking);
    if (!isPages() || mode !== 'pictures') return;
    marking = requestAnimationFrame(() => {
      const all = tiles();
      if (all.length !== blocks.length) return;
      const items = blocks.map((b, i) => {
        if (!isPic(b)) return null;
        const img = all[i].querySelector('img');
        const [width, height] = img && img.naturalWidth ? [img.naturalWidth, img.naturalHeight] : [2, 3];
        return { width, height, page: Strip.pageOf((entry.sides || {})[b.src], direction()) };
      });
      all.forEach((t, i) => t.classList.toggle('wide', Boolean(items[i] && items[i].width > items[i].height)));
      for (const s of Strip.sheetsOf(items, direction())) s.forEach((n, i) => { all[n].classList.toggle('pair-start', Boolean(items[n]) && s.length === 2 && i === 0); all[n].classList.toggle('pair-end', Boolean(items[n]) && s.length === 2 && i === 1); });
    });
  }
  const sideOf = (b) => h('select', { class: 'tile-side', 'aria-label': `${nameOf(b)}, where two pages are shown`, onchange: (ev) => {
    const sides = { ...entry.sides };
    if (ev.target.value) sides[b.src] = ev.target.value; else delete sides[b.src];
    if (Object.keys(sides).length) entry.sides = sides; else delete entry.sides;
    changed(); markPairs();
  } }, [['', 'Automatic'], ['alone', 'Alone'], ['start', 'Starts pair']].map(([v, l]) => h('option', { value: v, selected: ((entry.sides || {})[b.src] || '') === v ? 'selected' : null }, l)));
  const thumb = (b, alt = '') => picture(src(b), { alt, loading: 'lazy', decoding: 'async', draggable: 'false' });
  function tile(b, i) {
    const name = nameOf(b);
    const words = isPic(b) ? Strip.wordsOf(b.alt || Strip.NOTHING) : b.text;
    const li = h('li', { class: `tile${isPic(b) ? '' : ' is-text'}${b === chosen ? ' chosen' : ''}` },
      h('button', { type: 'button', class: 'tile-pic', 'aria-label': `${name} of ${pics().length}${words ? `: ${words.replace(/\n/g, ' ').slice(0, 80)}` : ''}`, 'aria-expanded': String(b === chosen), onpointerdown: (ev) => hold(ev, b, li), oncontextmenu: (ev) => { if (drag) ev.preventDefault(); }, onclick: () => {
        if (justDragged) return;
        chosen = chosen === b ? null : b;
        draw(); focusOn(b);
      } }, isPic(b) ? thumb(b) : h('span', { class: 'tile-text' }, b.text || 'Empty text')),
      h('span', { class: 'tile-n', 'aria-hidden': 'true' }, isPic(b) ? String(pics().indexOf(b) + 1) : 'Text'),
      b === chosen ? h('span', { class: 'tile-tools' },
        button(direction() === 'rtl' ? 'right' : 'left', `Move ${name.toLowerCase()} earlier`, () => move(b, i - 1), i === 0),
        button(direction() === 'rtl' ? 'left' : 'right', `Move ${name.toLowerCase()} later`, () => move(b, i + 2), i === blocks.length - 1),
        button('pen', isPic(b) ? 'Write what’s said' : 'Change the text', () => { setMode('words'); const box = body.children[0].children[blocks.indexOf(b)]; box.scrollIntoView({ block: 'center' }); box.querySelector('textarea').focus({ preventScroll: true }); }),
        button('trash', `Take out ${name.toLowerCase()}`, () => remove(b)),
        isPages() && isPic(b) ? sideOf(b) : null) : null);
    return li;
  }
  function wordsRow(b) {
    if (!isPic(b)) return h('li', { class: 'said is-text' }, field('Text between the pictures', h('textarea', { rows: 3, value: b.text, oninput: (ev) => { b.text = ev.target.value; save(true); } })));
    const box = h('textarea', { rows: 4, value: Strip.wordsOf(b.alt || Strip.NOTHING), placeholder: 'Pim: What’s down there?\nA star slips from its thread.', oninput: () => { b.alt = Strip.altOf(box.value); quiet.checked = false; save(true); } });
    const quiet = h('input', { type: 'checkbox', checked: b.alt === Strip.NOTHING, onchange: () => { if (quiet.checked) box.value = ''; b.alt = quiet.checked ? Strip.NOTHING : ''; save(true); } });
    return h('li', { class: 'said' }, thumb(b),
      h('div', {}, field(nameOf(b), box),
        h('label', { class: 'check' }, quiet, 'Nothing to say here')));
  }
  const pick = (label, options, now, run) => h('div', { class: 'segmented', role: 'group', 'aria-label': label }, options.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(v === now), onclick: () => run(v) }, l)));
  const howItReads = () => h('div', { class: 'comic-reads' },
    pick('How do people read it?', [['strip', 'Scroll down'], ['pages', 'Turn pages']], novel.layout, (v) => reads(v)),
    isPages() ? pick('Which way do pages turn?', [['ltr', 'Left to right'], ['rtl', 'Right to left']], direction(), (v) => reads('pages', v)) : null,
    h('p', { class: 'hint' }, isPages() ? (direction() === 'rtl' ? 'Like a manga.' : 'Like a comic book.') : 'Like a webtoon: one long drawing. The desk cuts it into slices, and readers never see the cuts.'));
  const dropZone = () => h('button', { type: 'button', class: 'drop comic-drop', onclick: () => input.click() }, icon('picture'), h('strong', {}, 'Choose the pictures'), h('span', { class: 'hint' }, `${matchMedia('(pointer: coarse)').matches ? 'All of them at once' : 'Or drop all of them here'}, or one CBZ or ZIP file. They’re put in order by file name${isPages() ? '.' : ', and long ones are cut into slices for you.'}`));
  function draw() {
    drawStatus();
    const some = blocks.length > 0;
    fill(head,
      some ? h('div', { class: 'segmented', role: 'group', 'aria-label': 'Show' }, [['pictures', 'Pictures'], ['words', 'What’s said']].map(([m, t]) => h('button', { type: 'button', 'aria-pressed': String(mode === m), onclick: () => setMode(m) }, t))) : null,
      h('span', { class: 'grow' }), tools,
      some ? h('button', { type: 'button', class: 'plain small-button', disabled: Boolean(busy), onclick: () => input.click() }, icon('plus'), h('span', {}, 'Add', h('span', { class: 'wide-only' }, ' pictures'))) : null);
    body.inert = Boolean(busy);
    fill(body,
      !some ? (busy ? null : [fresh ? howItReads() : null, dropZone()])
        : mode === 'pictures' ? [h('ol', { class: `tiles${isPages() ? ' as-pages' : ''}`, dir: isPages() ? direction() : null }, blocks.map(tile))]
          : [h('ol', { class: 'said-list' }, blocks.map(wordsRow))]);
    hint.textContent = !some ? '' : mode === 'pictures' ? (isPages() ? 'Pages that are joined face each other on a wide screen. Drag one to move it. Press it for more.' : 'Drag a picture to move it. Press one for more.') : 'One line for each thing, with a name if someone says it. Readers who can’t see the picture hear it, and it makes the chapter searchable.';
    hint.hidden = !some;
    addText.hidden = !some || Boolean(busy);
    for (const img of body.querySelectorAll('.tile img')) if (!img.complete) img.addEventListener('load', markPairs, { once: true });
    markPairs();
  }
  function setMode(m) { mode = m; chosen = null; draw(); }
  const head = h('div', { class: 'comic-head' });
  const hint = h('p', { class: 'hint' });
  const addText = h('button', { type: 'button', class: 'link-button', onclick: () => { const b = { text: '' }; blocks.push(b); setMode('words'); body.querySelector('li:last-child textarea').focus(); } }, 'Add text after the last picture');
  fill(el, head, status, problems, hint, body, addText, input);
  draw();

  return {
    el,
    get count() { return pics().length; },
    // The text came from somewhere else: History, another tab or another device.
    load(now) {
      if (now.trim() === Strip.toText(blocks).trim()) return;
      const next = Strip.toBlocks(now);
      if (Strip.toText(next).trim() === Strip.toText(blocks).trim()) return;
      const typing = body.contains(document.activeElement) ? [...body.querySelectorAll('textarea')].indexOf(document.activeElement) : -1;
      const caret = typing >= 0 ? document.activeElement.selectionStart : 0;
      blocks = next;
      chosen = null;
      draw();
      const box = typing >= 0 && body.querySelectorAll('textarea')[typing];
      if (box) { box.focus({ preventScroll: true }); box.setSelectionRange(caret, caret); }
    },
  };
}
