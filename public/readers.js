'use strict';
// "Readers & money" on a novel: the author's own Open Serial host (the reference host is host/ in the
// standard's repo). With its address set, publishing points sales, sign-in and comments at it and lays
// out locked chapters in a private folder for it (lib/build.js).
/* global h, fill, field, text, isWeb, api, fail, toast, flush, modal, plural, localDay, dayChart, whenText, Money */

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

function hostSettings(proj, onAddress) {
  proj.host = proj.host || {};
  const nv = proj.novel;
  const site = siteOf(nv.address);
  const what = h('div', { class: 'host-what' });
  let wait = null;
  const changed = () => { draw(); clearTimeout(wait); wait = setTimeout(() => onAddress && onAddress(), 1200); };
  const box = text(proj.host, 'address', { type: 'url', placeholder: site ? `${site}/` : 'https://my-novel.example/', onchange: changed });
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

// ---------- the dashboard: numbers, comments and links from the host's author API ----------

const money = (currency, amount) => (currency ? Money.label({ currency, amount }) : String(amount));
// Axis labels: whole units, shortened past a thousand ("$1.2K").
function moneyAxis(currency) {
  return (n) => {
    const d = Money.decimals(currency);
    const v = n / 10 ** d;
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, notation: v >= 1000 ? 'compact' : 'standard', maximumFractionDigits: v >= 1000 ? 1 : v % 1 ? d : 0 }).format(v); } catch { return String(v); }
  };
}
const SALE_WORDS = { paid: 'Paid', refunded: 'Refunded', pending: 'Not finished', failed: 'Failed', cancelled: 'Cancelled' };

function hostDashboard(proj, slug) {
  const root = h('div', { class: 'host-dashboard', 'aria-live': 'polite' });
  const titles = new Map(proj.entries.map((e) => [e.id, e.title]));
  let info = null;
  let data = null;
  let filter = 'all';
  let replyTo = null;

  const load = async (quiet) => {
    try {
      info = await api('GET', `api/novels/${slug}/host`);
      if (!info.base) return fill(root);
      if (!info.hasKey) return drawKeyForm();
      if (!quiet) fill(root, h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Asking your host…')));
      data = await api('POST', `api/novels/${slug}/host/dashboard`, { day: localDay(), offset: new Date().getTimezoneOffset() });
      data.at = new Date().toISOString();
      draw();
    } catch (err) {
      fill(root, h('section', { class: 'panel' }, h('h2', {}, 'Your readers & money'),
        h('div', { class: 'notice bad' }, err.message),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'plain shrink', onclick: () => load() }, 'Try again'),
          info && info.hasKey ? h('button', { type: 'button', class: 'plain shrink', onclick: () => saveKey('') }, 'Change the admin key') : null)));
    }
  };
  async function saveKey(key) {
    try {
      await api('PUT', `api/novels/${slug}/host/key`, { key });
      toast(key ? 'Admin key saved.' : 'Admin key forgotten.');
      load();
    } catch (err) { fail(err); }
  }

  function drawKeyForm() {
    const box = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste the admin key' });
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') saveKey(box.value); });
    fill(root, h('section', { class: 'panel' },
      h('h2', {}, 'See your readers and money here'),
      h('p', {}, 'With your host’s admin key, this page shows your sales, supporters and comments, and lets you answer readers and stop a shared link.'),
      field('Admin key', h('div', { class: 'row' }, box, h('button', { type: 'button', class: 'shrink', onclick: () => saveKey(box.value) }, 'Connect')),
        'The key your host was set up with (OPEN_SERIAL_ADMIN_TOKEN, or the one “node host/server.mjs --new-admin-token” printed).'),
      isWeb()
        ? h('p', { class: 'notice warn' }, h('strong', {}, 'Kept in this browser. '), 'Anyone who can use this browser can read the key and act as you on your host. Only add it on your own device, and forget it here when you’re done.')
        : h('p', { class: 'hint' }, `Kept on this computer next to your seal (${info.keyWhere}), never in your work folder or your published files. It is only ever sent to your host.`)));
  }

  // ---- tiles: money in, and supporters ----
  function moneyTile(label, totals) {
    const [main, ...more] = totals;
    return h('div', { class: 'tile' },
      h('span', { class: 'tile-label' }, label),
      h('strong', { class: 'tile-value' }, main ? money(main.currency, main.net) : money(data.currency, 0)),
      h('span', { class: 'tile-note' }, main ? `${plural(main.count, 'sale')} · ${money(main.currency, main.fee)} in fees` : 'No sales'),
      more.map((t) => h('span', { class: 'tile-note' }, `+ ${money(t.currency, t.net)} (${plural(t.count, 'sale')})`)));
  }

  function commentCard(c) {
    const by = c.author.is_author ? 'You' : c.author.name || 'A reader';
    const reported = (c.reports || []).length && !c.deleted;
    const act = async (what, extra = {}) => {
      try {
        await api('POST', `api/novels/${slug}/host/act`, { do: what, id: what === 'block' || what === 'unblock' ? c.author.reader : c.id, ...extra });
        toast({ hide: 'Hidden from readers.', unhide: 'Shown again.', pin: 'Pinned to the top.', unpin: 'Unpinned.', delete: 'Deleted.', block: `${by} can’t comment any more.`, unblock: `${by} can comment again.` }[what]);
        load(true);
      } catch (err) { fail(err); }
    };
    const reply = h('div', {});
    if (replyTo === c.id) {
      const area = h('textarea', { rows: 3, maxlength: 10000, 'aria-label': `Answer ${by}` });
      setTimeout(() => area.focus());
      fill(reply, h('div', { class: 'reply-box' }, area, h('div', { class: 'row' },
        h('button', { type: 'button', class: 'shrink', onclick: async () => {
          try {
            await api('POST', `api/novels/${slug}/host/act`, { do: 'reply', entry: c.entry, parent: c.parent || c.id, paragraph: c.paragraph || undefined, text: area.value });
            replyTo = null;
            toast('Answer posted.');
            load(true);
          } catch (err) { fail(err); }
        } }, 'Post answer'),
        h('button', { type: 'button', class: 'plain shrink', onclick: () => { replyTo = null; draw(); } }, 'Cancel'))));
    }
    return h('li', { class: `comment${c.hidden ? ' is-hidden' : ''}${reported ? ' is-reported' : ''}` },
      h('div', { class: 'comment-head' },
        h('strong', {}, by), c.author.blocked ? h('span', { class: 'chip warn' }, 'Blocked') : null,
        c.pinned ? h('span', { class: 'chip accent' }, 'Pinned') : null, c.hidden ? h('span', { class: 'chip' }, 'Hidden') : null,
        h('span', { class: 'small muted' }, `${titles.get(c.entry) || c.entry}${c.paragraph ? `, paragraph ${c.paragraph}` : ''} · ${whenText(c.published)}`)),
      c.parent ? h('div', { class: 'small muted' }, 'An answer in a thread') : null,
      c.deleted ? h('p', { class: 'muted' }, 'Deleted') : h('p', { class: 'comment-text' }, c.spoiler ? h('span', { class: 'chip' }, 'Spoiler') : null, ' ', c.text || ''),
      h('div', { class: 'small muted' }, c.likes ? `${plural(c.likes, 'like')}` : null, reported ? h('span', { class: 'bad-text' }, ` Reported ${plural(c.reports.length, 'time')}${c.reports[0] && c.reports[0].reason ? `: “${c.reports.map((x) => x.reason).filter(Boolean).slice(0, 3).join('”, “')}”` : ''}`) : null),
      c.deleted ? null : h('div', { class: 'comment-actions' },
        h('button', { type: 'button', class: 'link-button', onclick: () => { replyTo = c.id; draw(); } }, 'Answer'),
        c.parent ? null : h('button', { type: 'button', class: 'link-button', onclick: () => act(c.pinned ? 'unpin' : 'pin') }, c.pinned ? 'Unpin' : 'Pin'),
        h('button', { type: 'button', class: 'link-button', onclick: () => act(c.hidden ? 'unhide' : 'hide') }, c.hidden ? 'Show again' : 'Hide'),
        h('button', { type: 'button', class: 'link-button danger-text', onclick: () => {
          const dlg = modal('Delete this comment?', h('p', {}, 'Readers will see “[removed]” where it was if others answered it. This can’t be undone.'), [
            h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
            h('button', { type: 'button', class: 'danger', onclick: () => { dlg.close(); act('delete'); } }, 'Delete')]);
        } }, 'Delete'),
        c.author.reader ? h('button', { type: 'button', class: 'link-button', onclick: () => act(c.author.blocked ? 'unblock' : 'block') }, c.author.blocked ? `Let ${by} comment again` : `Block ${by}`) : null),
      reply);
  }

  function stopLink(l) {
    const reason = h('input', { type: 'text', maxlength: 500, placeholder: 'For example: shared on a forum' });
    const again = h('input', { type: 'checkbox', checked: true });
    const dlg = modal('Stop this personal link?', h('div', {},
      h('p', {}, 'The link stops working at once, for everyone who has it.'),
      field('Why (only you see this)', reason),
      h('label', { class: 'check' }, again, 'Let the reader get a new link (with Restore in their reader app). Untick this only if you think the reader shared it on purpose.')), [
      h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { type: 'button', class: 'danger', onclick: async () => {
        dlg.close();
        try {
          await api('POST', `api/novels/${slug}/host/act`, { do: 'revoke', id: l.id, reason: reason.value, restorable: again.checked });
          toast('The link is stopped.');
          load(true);
        } catch (err) { fail(err); }
      } }, 'Stop the link')]);
  }

  async function useNumbers() {
    try {
      await flush();
      const r = await api('POST', `api/novels/${slug}/host/use-numbers`, {});
      proj.novel.reported = r.reported; // keep the page's copy in step, so its next save doesn't undo it
      toast('These numbers go into your story file the next time you publish.');
      draw();
    } catch (err) { fail(err); }
  }

  function draw() {
    if (!data) return;
    if (data.missing) {
      return fill(root, h('section', { class: 'panel' }, h('h2', {}, 'Your readers & money'),
        h('div', { class: 'notice warn' }, `Your host at ${data.site} doesn’t have this novel yet. Publish, give your host the new files, and come back.`),
        h('button', { type: 'button', class: 'plain shrink', onclick: () => load() }, 'Check again')));
    }
    const d = data;
    const shown = d.comments.filter((c) => filter === 'all' || (filter === 'reported' ? (c.reports || []).length && !c.deleted : c.hidden));
    const saved = proj.novel.reported;
    const numbers = [['views', 'Chapter views'], ['downloads', 'Downloads by reader apps'], ['supporters', 'Supporters'], ['unlocks', 'Unlocks'], ['comments', 'Comments'], ['likes', 'Likes']];
    fill(root,
      h('section', { class: 'panel' },
        h('div', { class: 'writing-head' }, h('h2', {}, 'Your readers & money'),
          h('div', { class: 'goal-control' }, h('span', { class: 'small muted' }, `Updated ${whenText(d.at)}`),
            h('button', { type: 'button', class: 'link-button', onclick: () => load() }, 'Refresh'),
            h('button', { type: 'button', class: 'link-button', onclick: () => saveKey('') }, 'Forget the admin key'))),
        d.payments && !d.payments.live ? h('p', { class: 'notice warn' }, h('strong', {}, 'Test mode. '), 'Your host takes pretend payments only, so these sales aren’t real money.') : null,
        h('div', { class: 'writing-stats money-stats' },
          moneyTile('Today', d.periods.today), moneyTile('Last 7 days', d.periods.week), moneyTile('Last 30 days', d.periods.month),
          h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, 'Supporters'), h('strong', { class: 'tile-value' }, d.supporters.total.toLocaleString()),
            d.supporters.levels.length ? d.supporters.levels.map((l) => h('span', { class: 'tile-note' }, `${l.label}: ${l.count.toLocaleString()}`)) : h('span', { class: 'tile-note' }, 'No one yet'))),
        h('p', { class: 'small muted' }, 'After fees: what readers paid, less your host’s and the payment service’s fees.', d.refunds ? ` ${plural(d.refunds, 'refund')} in the last 30 days.` : ''),
        d.periods.month.length
          ? dayChart(d.days.map((x) => ({ day: x.day, value: x.net })), { caption: `What you earned each day, last 30 days (${d.currency}, after fees)`, column: 'Earned', full: (n) => money(d.currency, n), axis: moneyAxis(d.currency), least: 10 ** Money.decimals(d.currency) })
          : h('p', { class: 'muted small' }, 'No sales in the last 30 days yet.')),
      h('section', { class: 'panel' }, h('h2', {}, 'Recent sales'),
        d.sales.length ? h('ul', { class: 'sale-list' }, d.sales.map((x) => h('li', {},
          h('div', {}, h('strong', {}, x.title || (x.what.entry ? titles.get(x.what.entry) || x.what.entry : x.what.offer)), h('div', { class: 'small muted' }, `${whenText(x.paid_at || x.created)}${x.action === 'gift' ? ' · a gift' : ''}`)),
          h('div', { class: 'sale-amount' }, h('strong', {}, money(x.currency, x.net)), h('span', { class: 'small muted' }, `${money(x.currency, x.gross)} paid · ${money(x.currency, x.fee)} fees`)),
          h('span', { class: `chip ${x.status === 'paid' ? 'ok' : x.status === 'refunded' ? 'warn' : ''}` }, SALE_WORDS[x.status] || x.status)))) : h('p', { class: 'muted' }, 'No sales yet.'),
        d.salesTotal > d.sales.length ? h('p', { class: 'small muted' }, `The newest ${d.sales.length} of ${d.salesTotal.toLocaleString()}.`) : null),
      h('section', { class: 'panel' }, h('h2', {}, 'Comments'),
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Which comments' },
          [['all', `All (${d.commentCounts.all})`], ['reported', `Reported (${d.commentCounts.reported})`], ['hidden', `Hidden (${d.commentCounts.hidden})`]].map(([k, l]) =>
            h('button', { type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; draw(); } }, l))),
        shown.length ? h('ul', { class: 'comment-list' }, shown.map(commentCard)) : h('p', { class: 'muted' }, filter === 'all' ? 'No comments yet.' : filter === 'reported' ? 'Nothing reported. 🎉' : 'Nothing hidden.')),
      h('section', { class: 'panel' }, h('h2', {}, 'Personal links'),
        h('p', { class: 'hint' }, 'Each paying reader gets a private link to their copy. If one is passed around, stop it here.'),
        d.links.length ? h('ul', { class: 'link-list' }, d.links.map((l) => h('li', { class: l.suspected_leak && l.status === 'active' ? 'is-reported' : '' },
          h('div', {}, h('strong', { class: 'mono' }, l.id), h('div', { class: 'small muted' }, `Made ${whenText(l.created)} · opens ${plural(l.grants, 'thing')}`),
            l.suspected_leak && l.status === 'active' ? h('div', { class: 'small bad-text' }, 'Used from many places at once: it may have been shared.') : null),
          l.status === 'active' ? h('button', { type: 'button', class: 'plain shrink', onclick: () => stopLink(l) }, 'Stop') : h('span', { class: 'chip' }, l.status === 'revoked' ? 'Stopped' : l.status)))) : h('p', { class: 'muted' }, 'No personal links yet.')),
      h('section', { class: 'panel' }, h('h2', {}, 'Numbers for your story file'),
        h('p', { class: 'hint' }, 'Reader apps can show these, marked as reported by you. They’re counted by your host; no reader is tracked.'),
        h('dl', { class: 'numbers' }, numbers.filter(([k]) => d.reported[k] !== undefined).map(([k, l]) => h('div', {}, h('dt', {}, l), h('dd', {}, d.reported[k].toLocaleString())))),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'shrink', onclick: useNumbers }, 'Use these numbers'),
          h('span', { class: 'small muted' }, saved ? `In your story file now: the numbers from ${whenText(saved.updated)}.` : 'Your story file has no numbers yet.'))));
  }

  load();
  return { root, reload: () => load() };
}

function novelReaders(proj, slug) {
  const dash = hostDashboard(proj, slug);
  return h('div', {}, hostSettings(proj, async () => { await flush(); dash.reload(); }), dash.root);
}
