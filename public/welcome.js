'use strict';
// What fills the front page (index.html): a cover that draws itself as you type a title, a page you can
// type on, and the example desks. Everything comes from the app itself (the cover maker, the text
// renderer) or the examples on disk, so there is nothing here to keep up to date by hand.
/* global account, h, fill, md, Covers, picture, api, toast, fail, route, readerApp, hashOf, startNovel, isWeb, ws */

const welcomePart = (name) => document.querySelector(`.welcome [data-part="${name}"]`);

// Three covers for a title, each in another style and palette.
function coverIdeas(title, author = '') {
  const n = hashOf(title);
  return ['geometric', 'typographic', 'gradient', 'minimal'].map((style, i) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(Covers.render({ title, subtitle: '', author, style, palette: Covers.PALETTES[(n + i * 3) % Covers.PALETTES.length].id, colors: {}, seed: (n >>> 3) % 9 }))}`);
}
// Draws them now, and again as the title changes. Shows `titles` in turn while the box is empty.
function liveCovers(row, input, titles) {
  let shown = null;
  const draw = () => {
    const title = input.value.trim() || titles[turn % titles.length] || 'Untitled';
    if (title === shown) return;
    shown = title;
    const urls = coverIdeas(title);
    if (row.children.length !== urls.length) fill(row, urls.map(() => h('img', { alt: '', width: 300, height: 450 })));
    urls.forEach((u, i) => { row.children[i].src = u; });
  };
  let turn = 0;
  const timer = setInterval(() => {
    if (!row.isConnected) return clearInterval(timer);
    if (input.value.trim() || document.activeElement === input || !row.offsetParent || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    turn++;
    draw();
  }, 3200);
  input.addEventListener('input', draw);
  draw();
}

function exampleRow(examples) {
  const open = (x) => async () => {
    try { await api('POST', 'api/example', { name: x.name }); location.hash = '#/'; toast(`This is ${x.title}’s desk. Try anything.`); route(); } catch (e) { fail(e); }
  };
  return h('div', { class: 'desks' }, examples.flatMap((x) => x.stories.map((s) => h('button', { type: 'button', class: 'desk', onclick: open(x) },
    s.cover ? picture(s.cover, { class: 'cover', alt: '', width: 300, height: 450 }) : h('img', { class: 'cover', alt: '', width: 300, height: 450, src: coverIdeas(s.title, x.title)[0] }),
    h('strong', {}, s.title), h('span', { class: 'small muted' }, x.title)))));
}

let welcomeDrawn = false;
async function drawWelcome() {
  if (welcomeDrawn) return;
  welcomeDrawn = true;
  const { examples } = await api('GET', 'api/examples');
  const stories = examples.flatMap((x) => x.stories);

  const form = welcomePart('title');
  form.addEventListener('submit', (e) => { e.preventDefault(); startNovel(form.elements.title); });
  welcomePart('comic').addEventListener('click', () => startNovel(form.elements.title, 'strip'));
  liveCovers(welcomePart('covers'), form.elements.title, stories.map((s) => s.title));

  // A page to try: another example's opening each day, shown as readers would get it.
  const openings = stories.filter((s) => s.opening && s.opening.text);
  const pick = openings[Math.floor(Date.now() / 864e5) % openings.length];
  const words = welcomePart('words');
  const page = welcomePart('page');
  const render = () => {
    page.innerHTML = md.render(md.parse(words.value)); // escapes everything the author types
    for (const img of page.querySelectorAll('img')) img.remove();
  };
  if (pick) {
    words.value = pick.opening.text;
    render();
    words.addEventListener('input', render);
  } else words.closest('section').remove();

  if (examples.length && !ws.exists) fill(welcomePart('examples'), exampleRow(examples)); else welcomePart('examples').closest('section').remove();
  if (account().available) {
    // Someone with an account gets one button: their desk is there, not in this browser.
    const signin = welcomePart('signin');
    signin.hidden = false;
    signin.onclick = () => signInSheet('#/');
    welcomePart('open').hidden = true;
    const { service } = account();
    welcomePart('where').textContent = `In this browser at first. Sign in and it’s also in your account at ${service}, saved as you type, and opens on any device. Drafts are yours alone: nothing is public until you press Publish.`;
    welcomePart('website').textContent = `No. With a free account your novel gets an address of its own, like ${service}/@your-name. If you have a website you can use that instead.`;
  } else if (isWeb()) welcomePart('where').textContent = 'In this browser, on this device. Nothing goes online until you upload it yourself. Clearing the browser’s data clears the desk too, so download a copy now and then.';
}
