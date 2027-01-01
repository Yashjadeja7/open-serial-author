// "Follow it from Mastodon" on the Publish page, per novel. The asking is in lib/bridge.js.
/* global h, fill, api, ws, Bridge, modal, icon, toast, fail, plural, liveLink, copyText, isOnline, loadWs, route */

async function saveBridge(n, bridge) {
  for (const x of [n, ws.novels.find((y) => y.slug === n.slug)]) if (x) x.bridge = bridge; // the page may still hold the novel from before the desk was loaded again
  await api('PUT', `api/novels/${n.slug}`, { bridge });
}
// After the author's own tap. A novel that is online at their address now has something to publish: the page shows "Update".
async function afterSwitch(n) {
  if (!isOnline(n.slug)) return;
  await loadWs();
  route();
}

// Has the bridge look again: at every novel after a publish (all), else only where it's time.
async function tellBridges({ all = false } = {}) {
  let changed = false;
  for (const { slug } of ws.novels) {
    const find = () => ws.novels.find((x) => x.slug === slug); // the desk may be loaded again while the bridge thinks
    const n = find();
    const live = n && n.bridge && liveLink(n.slug, n.address);
    if (!live || !(all || Bridge.due(n.bridge))) continue;
    const asked = n.bridge;
    const answer = await Bridge.ask(asked, live);
    const now = find();
    if (!now || !Bridge.same(now.bridge, asked)) continue; // the author switched it off or chose another name meanwhile: that counts
    await saveBridge(now, answer);
    changed = true;
  }
  return changed;
}

// The switch for one novel, or null: without a bridge in the settings there is nothing to switch.
function bridgeSwitch(n) {
  if (!ws.bridge && !n.bridge) return null;
  const el = h('div', {});
  const latest = () => { n = ws.novels.find((x) => x.slug === n.slug) || n; };
  const live = liveLink(n.slug, n.address);
  const off = () => {
    latest();
    if (!n.bridge || n.bridge.off) return draw();
    if (n.bridge.state !== 'on') return saveBridge(n, null).then(draw).then(() => afterSwitch(n)).catch(fail);
    const sure = async () => {
      dlg.close();
      try { await saveBridge(n, { ...n.bridge, off: true, state: 'waiting', words: 'Publish once more to switch it off.' }); draw(); await afterSwitch(n); } catch (e) { fail(e); draw(); }
    };
    const dlg = modal('Stop following from Mastodon?', h('div', {}, h('p', {}, `${n.bridge.handle} is deleted${n.bridge.followers ? `, and ${plural(n.bridge.followers, 'follower')} with it` : ''}. If you switch it on again later, it starts with nobody.`), h('p', {}, 'Every server that has its posts is asked to delete them. Most do.')),
      [h('button', { class: 'danger', onclick: sure }, 'Switch it off'), h('button', { class: 'plain', onclick: () => dlg.close() }, 'Keep it')], { onclose: draw });
  };
  const on = () => {
    latest();
    if (!n.rating || n.unlisted) return draw();
    const shown = h('strong', {});
    const wrong = h('p', { class: 'small problem', role: 'alert' });
    const box = h('input', { type: 'text', value: Bridge.nameFrom(n.title), maxlength: '30', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' });
    const show = () => { fill(shown, Bridge.handle(ws.bridge, box.value.trim() || 'your-novel')); fill(wrong, ''); };
    box.addEventListener('input', show);
    show();
    const go = async (e) => {
      e.preventDefault();
      const name = box.value.trim().toLowerCase();
      if (!Bridge.nameOk(name)) return fill(wrong, 'Use small letters, numbers and dashes, at least two.');
      try {
        await saveBridge(n, { service: ws.bridge, name, state: 'waiting', words: Bridge.PUBLISH });
        dlg.close();
        await afterSwitch(n);
      } catch (err) { fail(err); }
    };
    const form = h('form', { id: `bridge-${n.slug}`, onsubmit: go },
      h('p', {}, 'Your novel gets an account of its own. Its followers see a short post when a chapter comes out: the title, the teaser, the cover and a link. Chapters that are already out aren’t posted.'),
      h('label', {}, h('strong', {}, 'Its name there'), box), h('p', { class: 'small muted' }, 'People follow ', shown, '. The name can’t be changed later without losing them.'), wrong,
      h('div', { class: 'notice' }, h('p', {}, h('strong', {}, 'Posts can’t always be taken back. '), 'They are copied to other people’s servers. If you delete a chapter or switch this off, those servers are asked to delete them too, but nobody can make them.')));
    const dlg = modal('Let people follow it from Mastodon', form, [h('button', { form: form.id }, 'Switch it on'), h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Not now')], { onclose: draw });
  };
  const line = () => {
    const b = n.bridge;
    if (b && b.state === 'on') return h('span', { class: 'small' }, b.handle, b.followers ? ` · ${plural(b.followers, 'follower')}` : '');
    if (b && b.words) return h('span', { class: `small ${b.state === 'problem' ? 'problem' : 'muted'}` }, b.words);
    if (!n.rating) return h('span', { class: 'small muted' }, 'Say first who the novel is for. ', h('a', { href: `#/novel/${n.slug}/details` }, 'Choose'));
    if (n.unlisted) return h('span', { class: 'small muted' }, 'Not while you keep the novel out of clubs and Discover.');
    return h('span', { class: 'small muted' }, 'They get a short post when a chapter comes out.');
  };
  const draw = () => {
    latest();
    const b = n.bridge;
    const isOn = Boolean(b && !b.off);
    fill(el,
      h('label', { class: 'switch-row' }, h('input', { type: 'checkbox', role: 'switch', checked: isOn, disabled: (!isOn && (!live || !ws.bridge || !n.rating || n.unlisted || Boolean(b))) || null, onchange: (e) => (e.target.checked ? on() : off()) }),
        h('span', {}, h('strong', {}, 'Let people follow it from Mastodon'), line())),
      b && b.state === 'on' ? h('p', { class: 'bridge-links' }, h('button', { type: 'button', class: 'plain', onclick: () => copyText(b.handle) }, 'Copy the address'), b.page ? h('a', { href: b.page, target: '_blank', rel: 'noopener' }, 'See its page', icon('external')) : null) : null,
      b && b.state === 'problem' && !b.off && ['name-taken', 'bad-name'].includes(b.error) ? h('p', {}, h('button', { type: 'button', class: 'plain', onclick: () => saveBridge(n, null).then(() => { draw(); on(); }).catch(fail) }, 'Choose another name')) : null);
  };
  draw();
  return { el, draw };
}
