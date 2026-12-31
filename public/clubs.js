// "Get it found" on the Publish page: Discover and clubs, per novel. The asking is in lib/clubs.js.
/* global h, fill, api, ws, Clubs, ReaderLink, icon, toast, fail, plural, readerApp, liveLink, canGoOnline, isOnline, bridgeSwitch, tellBridges */

const clubsService = () => Clubs.clubsUrl(ws && ws.clubs);

// Asks again for every novel that isn't everywhere its author wants it yet. Runs when the desk opens
// on Home or Publish, so a novel goes in soon after its files are online, without another tap.
async function announceNovels({ slug, all = false } = {}) {
  const changed = [];
  for (const n of ws.novels) {
    if (slug && n.slug !== slug) continue;
    if (!(n.clubs || []).length) continue;
    const next = await Clubs.announce(n.clubs, liveLink(n.slug, n.address), { service: clubsService(), all });
    if (!next) continue;
    await saveClubs(n, next);
    changed.push(n.slug);
  }
  return changed;
}
async function saveClubs(n, clubs) {
  n.clubs = clubs;
  await api('PUT', `api/novels/${n.slug}`, { clubs });
}

function foundPanel() {
  const box = h('section', { class: 'panel found' });
  const parts = ws.novels.filter((n) => n.counts.released).map((n) => foundFor(n));
  if (!parts.length) return null;
  fill(box, h('h2', {}, 'Get it found'), parts.map((p) => p.el), h('p', { class: 'small' }, h('a', { href: `${readerApp()}#/clubs`, target: '_blank', rel: 'noopener' }, 'Start a club of your own', icon('external'))));
  announceNovels().then((changed) => parts.forEach((p) => changed.includes(p.slug) && p.draw())).catch(() => {});
  tellBridges().then((changed) => changed && parts.forEach((p) => p.mastodon && p.mastodon.draw())).catch(() => {});
  return box;
}

function foundFor(n) {
  const el = h('div', { class: 'found-novel' });
  const mastodon = bridgeSwitch(n); // null without a bridge
  const live = liveLink(n.slug, n.address);
  const inDiscover = () => (n.clubs || []).find((c) => c.address === Clubs.DISCOVER);
  const line = (c) => h('span', { class: `small ${c.state === 'problem' ? 'problem' : 'muted'}` }, c.words, c.error === 'no-rating' ? [' ', h('a', { href: `#/novel/${n.slug}/details` }, 'Choose one')] : c.error === 'not-signed' ? [' ', h('a', { href: '#/profile' }, 'Make your seal')] : null);
  const set = async (clubs) => {
    await saveClubs(n, clubs);
    draw();
    const next = await Clubs.announce(n.clubs, live, { service: clubsService() });
    if (next) { await saveClubs(n, next); draw(); }
  };
  const draw = () => {
    const d = inDiscover();
    const others = (n.clubs || []).filter((c) => c !== d);
    const input = h('input', { type: 'text', placeholder: '000 000', 'aria-label': `Club code or link for ${n.title}`, autocomplete: 'off' });
    const status = h('p', { class: 'small problem', role: 'alert' });
    fill(el,
      ws.novels.length > 1 ? h('h3', {}, n.title) : null,
      live ? null : canGoOnline() ? h('p', { class: 'small muted' }, isOnline(n.slug) ? 'This is a test address on this computer, so no list can open it.' : 'You can do this once your novel is online.') : h('p', { class: 'notice' }, 'This novel has a pretend address, so nobody can find it yet. ', h('a', { href: `#/novel/${n.slug}/details` }, 'Give it a real one')),
      h('label', { class: 'switch-row' },
        h('input', { type: 'checkbox', role: 'switch', checked: Boolean(d), disabled: !live || null, onchange: (e) => set(e.target.checked ? [{ address: Clubs.DISCOVER, name: 'Discover' }, ...others] : others).catch(fail) }),
        h('span', {}, h('strong', {}, 'Show it in Discover'), d && d.words ? line(d) : h('span', { class: 'small muted' }, 'So people who don’t know you yet can find it.'))),
      others.length ? h('ul', { class: 'plain-list club-rows' }, others.map((c) => h('li', {}, h('span', {}, h('strong', {}, c.name), c.words ? line(c) : null), h('button', { type: 'button', class: 'plain icon-only', 'aria-label': `Forget ${c.name}`, title: 'Forget', onclick: () => set((n.clubs || []).filter((x) => x !== c)).catch(fail) }, icon('x'))))) : null,
      h('form', { class: 'club-code', onsubmit: async (e) => {
        e.preventDefault();
        fill(status, '');
        const r = await Clubs.find(input.value, { service: clubsService() });
        if (r.error) return fill(status, r.error);
        if ((n.clubs || []).some((c) => c.address === r.club.address)) return fill(status, `It’s already in ${r.club.name}.`);
        set([...(n.clubs || []), r.club]).catch(fail);
      } }, h('label', {}, h('strong', {}, 'Put it in a club'), input), h('button', { class: 'plain', disabled: !live || null }, 'Add')),
      status, mastodon ? mastodon.el : null);
  };
  draw();
  return { slug: n.slug, el, draw, mastodon };
}
