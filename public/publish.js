'use strict';
// The Publish page. Signed in, one button puts everything online at the author's own address, with every
// planned chapter sent ahead (lib/releases.js). Someone with their own website gets the files instead.
/* global h, fill, api, fail, toast, flush, loadWs, route, icon, plural, kb, fmtDate, field, ws, isWeb, coverOf, emptyState, ReaderLink, readerApp, readerButton, openInReader, foundPanel, tellBridges,
   desk, account, signedIn, signInButtons, wordsSheet, unlockSheet, lostSheet, lastResult:writable, previewInReader, isOnline */

function fixLink(p) {
  if (p.where === 'Profile') return '#/profile';
  if (!p.slug) return null;
  if (p.entry) return `#/novel/${p.slug}/entry/${p.entry}`;
  if (/connect|offer|price|locked|for sale/i.test(p.message)) return `#/novel/${p.slug}/money`;
  if (/seal/i.test(p.message)) return '#/profile';
  return `#/novel/${p.slug}/details`;
}
const problemList = (list) => h('ul', { class: 'problems' }, list.map((p) => {
  const link = fixLink(p);
  return h('li', { class: p.level }, p.where && !p.where.includes('/') ? h('span', { class: 'where' }, `${p.where}: `) : null, p.message, link ? h('span', {}, ' ', h('a', { href: link }, 'Fix this')) : null);
}));
function findings(r, { publishing = false } = {}) {
  const of = (level) => r.problems.filter((p) => p.level === level);
  const [errors, warnings, notes] = [of('error'), of('warning'), of('note')];
  return [
    errors.length ? h('section', { class: 'panel' }, h('h2', {}, errors.length === 1 ? 'One thing to fix first' : `${errors.length} things to fix first`), problemList(errors)) : null,
    warnings.length ? h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, `${plural(warnings.length, 'thing')} worth a look`), h('span', { class: 'hint' }, publishing ? 'It’s online anyway' : 'You can still publish')), problemList(warnings)) : null,
    notes.length ? h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'Good to know')), problemList(notes)) : null,
  ];
}

// Published files, grouped by web address: { "novel.example": [{ name, size }] }
function groupFiles(files) {
  const groups = new Map();
  for (const f of files || []) {
    const i = f.path.indexOf('/');
    const host = f.path.slice(0, i);
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push({ name: f.path.slice(i + 1), size: f.size });
  }
  return groups;
}

async function copyText(text, said = 'Copied') { try { await navigator.clipboard.writeText(text); toast(said); } catch { toast('Copying didn’t work here. Select it and copy it yourself.'); } }
const withoutScheme = (url) => String(url || '').replace(/^https?:\/\//, '').replace(/\/$/, '');

// ---------- online, at the author's address ----------

// Puts everything online now. Answers what lib/browser/account.js goLive() says, or null when it couldn't.
async function goOnline() {
  await flush();
  await loadWs();
  await drawMissingCovers();
  const r = await desk().goLive();
  if (r.ok) { await loadWs(); tellBridges({ all: true }).catch(() => {}); } // the bridge posts the new chapter now, not at its next look
  return r;
}
// From anywhere on the desk: publish, and say how it went without leaving the page.
async function publishFromHere(button) {
  if (!signedIn() || !ws.online.address) { location.hash = '#/publish'; return false; }
  if (button) button.disabled = true;
  try {
    toast('Publishing…');
    const r = await goOnline();
    if (!r.ok) { toast('Something needs fixing first.'); location.hash = '#/publish'; return false; }
    if ((r.held || []).length) toast(`Online, except “${r.held[0].title}”: it still has something to fix.`, { label: 'Show me', go: '#/publish' });
    else toast(r.planned.length ? `Done. The next one comes out ${fmtDate(r.planned[0])}, by itself.` : 'Online. Readers can see it now.');
    route();
    return true;
  } catch (e) { fail(e); return false; } finally { if (button) button.disabled = false; }
}

// Can a reading app open it? Asks the way one does, from another website.
async function readable(address) {
  try { const r = await fetch(address, { credentials: 'omit', cache: 'no-store' }); return r.ok && (await r.json()).kind === 'novel'; } catch { return false; }
}

function onlinePart(out) {
  const box = h('div', { class: 'go-online' });
  const a = account();
  let site = null;
  const announce = (html) => fill(out, html);

  const publish = async (button) => {
    button.disabled = true;
    const was = button.textContent;
    button.textContent = 'Publishing…';
    try {
      const r = await goOnline();
      if (!r.ok) { announce(findings(r)); out.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
      announce(findings(r, { publishing: true }));
      site = await desk().site();
      draw(r);
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      for (const n of r.novels) readable(n.self).then((good) => { const el = box.querySelector(`[data-check="${n.slug}"]`); if (el) fill(el, good ? [icon('check'), 'Checked: reading apps can open it.'] : 'Reading apps can’t open it yet. Try again in a minute.'); });
      if (!ws.key.backedUp && ws.key.present && !ws.key.example) box.append(sealReminder());
    } catch (e) { fail(e); } finally { button.disabled = false; button.textContent = was; }
  };
  const go = (label) => h('button', { class: 'big', onclick: (e) => publish(e.currentTarget) }, label);
  const sealReminder = () => h('section', { class: 'notice one-more' }, h('div', {}, h('strong', {}, 'One thing to keep safe'), h('p', {}, 'Six words that prove later chapters come from you, on any device.')), h('button', { class: 'plain', onclick: () => wordsSheet() }, 'Show my six words'));

  // The first time: a name readers see, and the address.
  function chooseAddress() {
    const pen = h('input', { type: 'text', maxlength: 200, autocomplete: 'off', value: (ws.author || {}).name || a.name || '', placeholder: 'Your name or pen name' });
    const name = h('input', { type: 'text', maxlength: 30, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: site.name || site.suggested || '' });
    const says = h('p', { class: 'hint', role: 'status' });
    const button = h('button', { class: 'big' }, 'Publish');
    let asked = 0;
    const look = async () => {
      const v = name.value = name.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      const mine = ++asked;
      if (!v) return fill(says, 'Small letters, numbers and dashes.');
      if (v === site.name) return fill(says, 'This one is yours.');
      try { const r = await desk().nameFree(v); if (mine === asked) { fill(says, r.free ? [h('span', { class: 'ok-text' }, 'It’s free.'), ' Readers follow this address, so it stays the same once you’ve published.'] : r.why || 'That one is taken.'); says.classList.toggle('bad-text', !r.free); } } catch { fill(says, ''); }
    };
    let timer = null;
    name.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 350); });
    look();
    return h('form', { class: 'choose-address', onsubmit: async (e) => {
      e.preventDefault();
      if (!pen.value.trim()) { pen.focus(); return toast('Readers need a name. A pen name is fine.'); }
      button.disabled = true;
      try {
        const author = { ...(ws.author || {}), name: pen.value.trim() };
        if ((ws.author || {}).name !== author.name) await api('PUT', 'api/author', author);
        if (name.value !== site.name) site = { ...site, ...(await desk().takeName(name.value)) };
        await publish(button);
      } catch (err) { fail(err); } finally { button.disabled = false; }
    } }, field('Name readers see', pen, 'A pen name is fine.'),
    field('Your address', h('div', { class: 'address-box' }, h('span', {}, `${a.service}/@`), name)), says, button);
  }

  function liveNovel(n) {
    const page = `${ws.online.address}${n.slug}/`;
    const link = ReaderLink.liveNovelLink(page);
    return h('li', {}, coverOf(n), h('div', {},
      h('strong', {}, n.title),
      h('a', { href: page, target: '_blank', rel: 'noopener', class: 'mono' }, withoutScheme(page)),
      h('p', { class: 'small', 'data-check': n.slug }, n.next ? `Next chapter ${fmtDate(n.next)}, by itself.` : null),
      h('div', { class: 'row' },
        h('button', { class: 'plain small shrink', onclick: () => copyText(page, 'Link copied. Send it to someone!') }, icon('link'), 'Copy the link'),
        link ? h('a', { class: 'button plain small shrink', href: ReaderLink.openUrl(readerApp(), link), target: '_blank', rel: 'noopener' }, 'Read it', icon('external')) : null)));
  }

  function draw(r) {
    const o = ws.online;
    if (site && site.stopped) return fill(box, h('div', { class: 'notice bad' }, h('p', {}, h('strong', {}, 'Your address has been stopped. '), site.stopped), h('p', {}, `Your desk and your drafts are untouched. To answer, write to the people who run ${a.service}.`)));
    if (ws.key.has && !ws.key.example && !ws.key.present) return fill(box, h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, 'Unlock your seal to publish from this device.'), ' It’s how readers’ apps know a chapter comes from you.'), h('div', { class: 'row' }, ws.key.locked ? h('button', { class: 'shrink', onclick: () => unlockSheet() }, 'Type my six words') : null, h('button', { class: 'plain shrink', onclick: lostSheet }, 'I can’t'))));
    if (!site || !site.name) return fill(box, site ? [h('h2', {}, 'Put it online'), chooseAddress()] : h('p', { class: 'muted' }, 'Asking about your address…'));
    if (!o.online) return fill(box, [h('p', {}, 'Your novels will be at ', h('strong', {}, withoutScheme(site.address)), '.'), h('div', { class: 'publish-go' }, go('Publish'))]);
    const live = ws.novels.filter((n) => (o.novels || []).includes(n.slug));
    const planned = r ? r.planned : [];
    fill(box,
      o.changed && !r ? h('section', { class: 'notice changes' }, h('div', {}, h('strong', {}, 'You have changes readers can’t see yet.'), h('p', {}, 'Your readers still have the version from ', fmtDate(o.at), '.')), go('Update')) : null,
      h('section', { class: 'success' },
        h('h2', {}, r ? 'You’re online!' : 'Online'),
        h('p', {}, r && planned.length ? `${planned.length === 1 ? `The next chapter comes out by itself, ${fmtDate(planned[0])}` : `${planned.length} more releases come out by themselves, starting ${fmtDate(planned[0])}`}. You don’t have to be here.` : `Your page, with everything you’ve published: `, planned.length && r ? null : h('a', { href: site.address, target: '_blank', rel: 'noopener' }, withoutScheme(site.address))),
        h('ul', { class: 'live-list' }, live.map(liveNovel))),
      r && (r.held || []).length ? r.held.map((x) => h('div', { class: 'notice warn' }, h('p', {}, `“${x.title}” still has something to fix, so it stayed here:`), problemList(x.problems))) : null,
      r && r.notPlanned.length ? h('div', { class: 'notice warn' }, h('p', {}, `The chapter for ${fmtDate(r.notPlanned[0].from)} can’t go out yet:`), problemList(r.notPlanned[0].problems), h('p', {}, 'Fix it and publish again. Later chapters wait for it.')) : null,
      ws.key.present && !ws.key.backedUp && !ws.key.example && !r ? sealReminder() : null,
      h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'Take it all offline')),
        h('p', {}, 'Your page and your novels disappear from the web. They stay on your desk, and you can publish again later at the same address. Copies readers already saved stay with them.'),
        h('button', { class: 'plain shrink', onclick: async () => { if (!confirm('Take all your novels offline?')) return; try { await desk().takeDown(); toast('Taken offline.'); route(); } catch (e) { fail(e); } } }, 'Take it offline')));
  }

  draw();
  desk().site().then((s) => { site = s; draw(); }).catch((e) => fill(box, h('div', { class: 'notice warn' }, `${e.message} Your work is safe on this desk.`)));
  return box;
}

// ---------- files for the author's own website ----------

function ownWebsitePart(out, drawShelf, afterwards = () => {}) {
  const download = async (which = 'export', name = 'my-published-files.zip') => {
    if (!window.osaLocal) return h('a', { href: `api/${which}.zip`, download: name }).click();
    const r = await window.osaLocal.request('GET', `api/${which}.zip`);
    if (!r.file) return toast((r.json && r.json.error) || 'Publish first.');
    const url = URL.createObjectURL(new Blob([r.file.bytes], { type: 'application/zip' }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  // Locked chapters for the author's own host: shown apart, with a plain warning.
  const forHost = (r) => {
    const sites = [...groupFiles(r.private.files)];
    const texts = r.private.files.filter((f) => /\/texts\/[^/]+\.md$/.test(f.path)).length;
    return h('section', { class: 'panel host-files' },
      h('h2', {}, icon('lock'), 'For your host only'),
      h('p', {}, `${texts === 1 ? 'Your locked chapter is' : `Your ${texts} locked chapters are`} ready for your host, with hidden details removed from their pictures. `,
        h('strong', {}, 'Don’t upload these with your public files.'), isWeb() ? ' Give the ZIP file’s folder for each site to your host as its private folder.' : ' Give your host the folder for each site as its private folder.'),
      h('ul', { class: 'plain-list' }, sites.map(([site, list]) => h('li', {}, h('span', { class: 'mono' }, isWeb() ? `${site}/` : `${r.private.dir}/${site}`), h('span', { class: 'muted' }, ` — ${list.length} file${list.length === 1 ? '' : 's'}`)))),
      isWeb()
        ? h('button', { class: 'plain shrink', onclick: () => download('private', 'for-my-host-only.zip') }, 'Download locked chapters (ZIP)')
        : h('button', { class: 'plain shrink', onclick: () => api('POST', 'api/open-export', { which: 'private' }).catch(fail) }, 'Show locked chapters'));
  };
  // The web version previews from memory; the local version from its pretend web host.
  const previewLink = (rep) => window.osaLocal
    ? h('button', { class: 'plain shrink', onclick: async () => { const u = await window.osaLocal.preview(rep.folder); if (u) window.open(u, '_blank', 'noopener'); } }, `Preview “${rep.title}”`)
    : h('a', { class: 'button plain shrink', href: `sites/${rep.folder}`, target: '_blank', rel: 'noopener' }, `Preview “${rep.title}”`);
  const ready = (r) => {
    const groups = groupFiles(r.files);
    const total = (r.files || []).reduce((n, f) => n + f.size, 0);
    const sites = r.reports.filter((rep) => rep.folder);
    const due = r.reports.map((rep) => rep.nextChange).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return [
      h('section', { class: 'success' },
        h('h2', {}, 'Your files are ready'),
        h('p', {}, `${plural(r.reports.reduce((n, rep) => n + rep.released, 0), 'chapter')} in ${plural((r.files || []).length, 'file')}, ${kb(total)}${r.reports.every((x) => x.signed) ? ', sealed by you' : ', without a seal'}. Nothing is online yet.`),
        h('div', { class: 'row' },
          isWeb()
            ? h('button', { class: 'big shrink', onclick: () => download() }, icon('download'), 'Download my files (ZIP)')
            : h('button', { class: 'big shrink', onclick: () => api('POST', 'api/open-export', {}).catch(fail) }, 'Show my files'),
          sites.map((rep) => readerButton(rep.slug, sites.length > 1 ? `Preview “${rep.title}”` : 'Preview in Serial Reader')))),
      r.private ? forHost(r) : null,
      h('section', { class: 'panel' }, h('h2', {}, 'Put it online'),
        h('ol', { class: 'steps-list' },
          h('li', {}, `${isWeb() ? 'Unzip the file. ' : ''}There is one folder for each web address. Upload what’s in it to that address, on your web host’s upload page.`),
          h('li', {}, 'Upload ', h('span', { class: 'mono' }, 'novel.json'), ' and ', h('span', { class: 'mono' }, 'novel.json.sig'), ' last, so nobody finds a chapter that isn’t there yet.'),
          h('li', {}, 'If your host asks, allow other sites to read the files (“CORS”, value “*”). Reading apps in a browser need it.')),
        r.reports.map((rep) => openInReader(rep.self)),
        due ? h('p', { class: 'notice' }, h('strong', {}, `Next one: ${fmtDate(due)}. `), `Publish and upload again after that${isWeb() ? '' : ', or let your computer do it for you (see “Publishing on time” in the README)'}.`) : null),
      groups.size ? h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'What’s inside'), h('span', { class: 'hint' }, plural(groups.size, 'web address', 'web addresses'))),
        [...groups].map(([host, list]) => h('div', { class: 'file-group' }, h('h3', {}, host),
          h('ul', {}, list.map((f) => h('li', {}, h('span', { class: 'mono' }, f.name), h('span', { class: 'muted' }, kb(f.size))))))),
        h('div', { class: 'row' }, sites.map((rep) => previewLink(rep)))) : null,
    ];
  };
  // Checked as soon as the page opens, and again when Publish is pressed; only the newest answer counts.
  let turn = 0;
  const run = async (kind) => {
    const mine = ++turn;
    await flush();
    if (kind === 'export') fill(out, h('p', { class: 'muted' }, 'Getting your files ready…'));
    try {
      if (kind === 'export') await drawMissingCovers();
      const r = await api('POST', `api/${kind}`, {});
      if (mine !== turn || !out.isConnected) return;
      lastResult = r;
      drawShelf(r);
      fill(out, kind === 'export' && r.written ? ready(r) : null, findings(r));
      if (kind === 'export') { await loadWs(); afterwards(); out.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    } catch (e) { if (mine === turn) fill(out, h('div', { class: 'notice bad' }, e.message)); }
  };
  return { run, button: (label) => h('button', { class: 'big', onclick: () => run('export') }, label) };
}

// ---------- the page ----------

function viewPublish() {
  if (!ws.novels.length) return fill($app, h('div', { class: 'narrow' }, h('h1', {}, 'Publish'), emptyState('book', 'Nothing to publish yet', 'Start a novel first.', h('a', { class: 'button', href: '#/new' }, 'Start a novel'))));
  const out = h('div', { 'aria-live': 'polite' });
  const filesOut = h('div', { 'aria-live': 'polite' });
  // One line per novel: what goes out and what stays private, from the check of what is on the desk now.
  const lineOf = (n, r) => {
    const rep = r && r.reports.find((x) => x.slug === n.slug);
    const c = { out: rep ? rep.released : n.counts.released + n.counts.ready, soon: rep ? rep.scheduled.length : n.counts.scheduled, drafts: rep ? rep.drafts : n.counts.draft };
    return [c.out ? `${plural(c.out, 'chapter')} ${isOnline(n.slug) ? 'online' : 'ready to go'}` : 'No chapter ready yet', c.soon ? `${c.soon} on the way` : null, c.drafts ? `${plural(c.drafts, 'draft')} ${c.drafts === 1 ? 'stays' : 'stay'} private` : null].filter(Boolean).join(' · ');
  };
  const shelf = h('ul', { class: 'going' });
  const drawShelf = (r) => fill(shelf, ws.novels.map((n) => h('li', {}, h('a', { href: `#/novel/${n.slug}` }, coverOf(n), h('span', {}, h('strong', {}, n.title), h('span', { class: 'small muted' }, lineOf(n, r)))))));
  drawShelf();
  const nothingOut = !ws.novels.some((n) => n.counts.released + n.counts.scheduled + n.counts.ready);
  const pick = nothingOut ? h('div', { class: 'notice' }, h('p', {}, h('strong', {}, 'Every chapter is still a draft. '), 'Open the one readers should start with, press ', h('strong', {}, 'Publish'), ', and say now or which day.'), h('a', { class: 'button', href: ws.novels[0].first ? `#/novel/${ws.novels[0].slug}/entry/${ws.novels[0].first}` : `#/novel/${ws.novels[0].slug}` }, ws.novels[0].first ? 'Open chapter 1' : 'Write chapter 1')) : null;

  const a = account();
  const example = ws.key.example;
  if (!a.available || example) {
    const found = h('div', {});
    const files = ownWebsitePart(filesOut, drawShelf, () => fill(found, foundPanel())); // there from the first publish on
    fill(found, foundPanel());
    fill($app, h('div', { class: 'narrow' }, h('h1', {}, 'Publish'), shelf, pick,
      example ? h('div', { class: 'notice' }, 'This is an example desk, so nothing here goes online. You can still look at the files.') : null,
      h('div', { class: 'publish-go' }, files.button(a.available ? 'Make the files' : 'Publish'), h('p', { class: 'muted' }, isWeb() ? 'You get one ZIP file to upload to your website.' : 'You get a folder to upload to your website.')),
      filesOut, found));
    return files.run('check');
  }
  const files = ownWebsitePart(filesOut, () => {});
  const own = h('details', { class: 'panel' }, h('summary', {}, h('strong', {}, 'I have my own website'), h('span', { class: 'hint' }, 'Get the files and upload them yourself')),
    h('p', { class: 'muted' }, 'Give each novel its web address under About the story, More options. Then make the files, and upload them there after every change.'), files.button('Make the files'), filesOut);
  fill($app, h('div', { class: 'narrow' }, h('h1', {}, 'Publish'),
    a.signedIn && ws.online.online ? null : shelf, pick,
    nothingOut && !ws.online.online ? null : a.signedIn ? onlinePart(out) : h('section', { class: 'go-online' }, h('h2', {}, 'Sign in and put it online'),
      h('p', {}, 'Your novels get an address of their own, and reading apps open them from there. One button, no website needed. Drafts stay private.'), signInButtons('#/publish')),
    out, a.signedIn && ws.online.online ? foundPanel() : null, own));
}
