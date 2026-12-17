'use strict';
// "Readers & money" on a novel: the author's own Open Serial host (the reference host is host/ in the
// standard's repo). With its address set, publishing points sales, sign-in and comments at it and lays
// out locked chapters in a private folder for it (lib/build.js).
/* global h, fill, field, text, isWeb */

const siteOf = (address) => { try { return new URL(address).origin; } catch { return null; } };
// The host runs the novel's own site; a test copy on this computer is reached at /sites/<site>/.
function hostFits(address, novelAddress) {
  let u;
  try { u = new URL(String(address).trim()); } catch { return false; }
  let site;
  try { site = new URL(novelAddress); } catch { return true; }
  if (u.origin === site.origin) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.origin) && `${u.pathname}/`.startsWith(`/sites/${site.host}/`);
}

function hostSettings(proj) {
  proj.host = proj.host || {};
  const nv = proj.novel;
  const site = siteOf(nv.address);
  const what = h('div', { class: 'host-what' });
  const box = text(proj.host, 'address', { type: 'url', placeholder: site ? `${site}/` : 'https://my-novel.example/', onchange: () => draw() });
  const mono = (s) => h('span', { class: 'mono' }, s);
  function draw() {
    const address = (proj.host.address || '').trim();
    if (!address) return fill(what, h('p', { class: 'hint' }, 'Leave this empty if you don’t run a host: publishing then works exactly as before.'));
    if (!site) return fill(what, h('p', { class: 'notice warn' }, 'Give your novel its web address first (About the story › More options).'));
    const comments = new URL('api/comments', new URL('novel.json', nv.address)).href;
    fill(what,
      hostFits(address, nv.address) ? null : h('p', { class: 'notice warn' }, `This isn’t your novel’s site (${site}). Readers reach sales and comments on your novel’s own site, so your host has to run it.`),
      h('p', {}, h('strong', {}, 'Each time you publish:')),
      h('ul', { class: 'host-steps' },
        h('li', {}, 'Readers buy, sign in and support you at ', mono(`${site}/unlock`), '.'),
        h('li', {}, 'Reader apps show and send comments on every chapter through ', mono(comments), '.'),
        h('li', {}, 'Your locked chapters go into ', isWeb() ? 'a second ZIP file' : mono(`private/${new URL(site).host}`), ' for your host, with hidden details removed from their pictures. ', h('strong', {}, 'Never upload it with your public files'), ': your host reads it from its own private folder.')));
  }
  draw();
  return h('section', { class: 'panel' },
    h('h2', {}, 'Your host'),
    h('p', {}, 'An Open Serial host runs your novel’s website for you: it sells your locked chapters and memberships, gives each paying reader a private copy, and runs the comments. Reader apps talk to it directly; no store takes a cut.'),
    field('Your host’s address', h('div', { class: 'row' }, box,
      site ? h('button', { type: 'button', class: 'plain shrink', onclick: () => { box.value = `${site}/`; box.dispatchEvent(new Event('input')); } }, 'Use my novel’s site') : null),
    'Usually your novel’s own site. To try a host on this computer first, use its test address, like http://127.0.0.1:7400/sites/my-novel.example/'),
    what);
}

function novelReaders(proj) {
  return h('div', {}, hostSettings(proj));
}
