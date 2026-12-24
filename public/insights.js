'use strict';
// "Numbers": what readers did with a novel that's online, from the author's account or their own host
// (spec community §7). Five plain questions, one answer each. Nothing here is about a single person, so
// there's nothing to look up and nobody to spy on. The sums are in lib/insights.js.
/* global h, fill, api, toast, icon, flush, markDirty, ws, plural, Insights, desk, isOnline, novelPageUrl, dayChart, copyText, goOnline, fail */

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hourName = (n) => new Date(2024, 0, 1, n).toLocaleTimeString(undefined, { hour: 'numeric' });
const count = (n) => (n === null || n === undefined ? '–' : n.toLocaleString());
const periodLabel = (p) => (p.kind === 'all' ? 'Since the start' : p.kind === 'week' ? ['This week', 'Last week'][p.ago] : p.ago ? new Date(p.start).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'This month');

function novelNumbers(proj, slug) {
  const root = h('div', { class: 'insights' });
  const top = h('div', { class: 'insights-top' });
  const body = h('div', { 'aria-live': 'polite' });
  const online = isOnline(slug);
  const page = novelPageUrl(slug) || proj.novel.address;
  const cache = new Map();
  const get = (name) => {
    if (!cache.has(name)) cache.set(name, (online ? desk().numbers(slug, name) : api('POST', `api/novels/${slug}/host/numbers`, { period: name })).catch((e) => { cache.delete(name); throw e; }));
    return cache.get(name);
  };
  let list = Insights.periods(new Date().toISOString());
  let turn = 0;
  const pick = h('select', { 'aria-label': 'Which time', onchange: () => show(pick.value).catch(problem) });
  const drawPick = (value) => { fill(pick, list.map((p) => h('option', { value: p.name }, periodLabel(p)))); pick.value = value; };
  const problem = (e) => { root.classList.remove('loading'); fill(body, h('div', { class: 'notice bad' }, h('p', {}, e.message), h('button', { type: 'button', class: 'plain shrink', onclick: () => show(pick.value).catch(problem) }, 'Try again'))); };

  async function show(name) {
    const mine = ++turn;
    root.classList.add('loading'); // the numbers on screen stay, faded, until the new ones are here
    const got = await get(name);
    if (mine !== turn || !root.isConnected) return;
    if (got.none) { root.classList.remove('loading'); top.remove(); return fill(body, h('p', { class: 'muted' }, 'The place that shows your novel doesn’t count anything yet, so there are no numbers.')); }
    if (got.since) { list = Insights.periods(got.since); if (!list.some((p) => p.name === name)) name = list[0].name; }
    drawPick(name);
    const p = list.find((x) => x.name === name);
    const before = p.before ? await get(p.before).catch(() => null) : null;
    if (mine !== turn || !root.isConnected) return;
    root.classList.remove('loading');
    draw(got.file, before && before.file, p);
  }

  function draw(file, before, p) {
    const per = file && Insights.perChapter(file, proj.entries);
    const opens = file ? (file.chapters || []).reduce((t, c) => t + (c.opens || 0), 0) : 0;
    const sums = (f) => ({ opens: (f.chapters || []).reduce((t, c) => t + (c.opens || 0), 0), visits: f.page_visits, readers: (f.readers || {}).active, fresh: (f.readers || {}).new });
    if (!file || (!opens && !file.page_visits)) {
      return fill(body,
        h('section', { class: 'panel' }, h('h2', {}, p.kind === 'all' || p.ago ? 'Nobody opened it in this time' : 'Nobody has opened it yet'),
          h('p', {}, 'Most stories start like this. Send the link to three people who like this kind of story, and put it where you already talk to readers.'),
          page ? h('button', { type: 'button', class: 'shrink', onclick: () => copyText(page, 'Link copied. Send it to someone!') }, icon('link'), 'Copy the link') : null),
        links(null));
    }
    const now = sums(file);
    const then = before ? sums(before) : null;
    const note = (k) => (then && Number.isInteger(then[k]) ? `${p.kind === 'week' ? (p.ago ? 'Week before' : 'Last week') : p.ago ? 'Month before' : 'Last month'}: ${count(then[k])}` : '');
    const tile = (label, value, says) => h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, label), h('strong', { class: 'tile-value' }, value), h('span', { class: 'tile-note' }, says));
    const stop = Insights.biggestStop(per, proj.entries);
    fill(body,
      h('section', { class: 'panel' },
        h('div', { class: 'writing-stats' },
          now.readers !== undefined ? tile('Readers', count(now.readers), note('readers') || 'who agreed to be counted') : null,
          tile('Chapters opened', count(now.opens), note('opens')),
          now.visits !== undefined ? tile('Visits to your page', count(now.visits), note('visits')) : null,
          now.fresh !== undefined && now.readers !== undefined ? tile('New readers', count(now.fresh), note('fresh')) : null)),
      per.list.length ? h('section', { class: 'panel' }, h('h2', {}, 'Where do they stop?'),
        stop ? h('p', { class: 'says' }, `Most leave after ${stop.from.label}${stop.from.title && stop.from.title !== stop.from.label ? `, “${stop.from.title}”` : ''}: ${count(stop.from.value)} opened it, ${count(stop.to.value)} went on to the next. Worth rereading how it ends.`)
          : h('p', { class: 'muted' }, per.list.length > 1 && !Insights.oldEnough(per, proj.entries) ? 'Too early to tell: a chapter needs about two weeks to find its readers.' : per.list.length > 1 ? 'No chapter loses an unusual number of readers. A slow slope is normal: every story keeps fewer readers as it goes on.' : 'With more chapters out you’ll see where readers go on and where they stop.'),
        chapters(per)) : null,
      hours(file),
      links(file),
      talked(file),
      h('details', { class: 'how-counted' }, h('summary', { class: 'small' }, 'How this is counted'),
        h('p', { class: 'small muted' }, per.readers ? 'Readers are people whose app asked them, and who said yes. The rest aren’t in these numbers.' : 'These are openings, not people: someone who opens a chapter twice counts twice, and a few openings are apps loading the next chapter early.'),
        h('p', { class: 'small muted' }, 'Nobody is followed, and nothing about a single reader is kept, so nobody can look it up: not you, not us. Numbers under ten that could point to a person are left out. Search robots aren’t counted.'),
        h('p', { class: 'small muted' }, `Counted by ${new URL(file.counted_by).host}. Weeks run Monday to Sunday, in world time.${file.period.final ? '' : ' This time isn’t over, so the numbers can still change.'}`)));
  }

  function chapters(per) {
    const what = per.readers ? 'Readers who started each chapter' : 'Times each chapter was opened';
    const unit = (n) => (per.readers ? plural(n, 'reader') : `opened ${plural(n, 'time')}`);
    const full = (c) => (c.title && c.title !== c.label ? `${c.label}: ${c.title}` : c.label);
    if (per.list.length > 12) {
      const every = Math.ceil(per.list.length / 8);
      return dayChart(per.list.map((c) => ({ ...c, value: c.value || 0, few: c.value === null })), { caption: what, column: per.readers ? 'Readers' : 'Opened', first: 'Chapter', full: unit, name: full, tick: (c, i) => (i % every ? null : String(c.number)), least: 10 });
    }
    const most = Math.max(1, ...per.list.map((c) => c.value || 0));
    return h('figure', { class: 'chart' }, h('figcaption', { class: 'small muted' }, what),
      h('ol', { class: 'chapter-bars' }, per.list.map((c) => h('li', {},
        h('span', {}, full(c)),
        h('span', { class: 'track', 'aria-hidden': 'true' }, h('i', { style: `width:${((c.value || 0) / most) * 100}%` })),
        h('strong', {}, c.value === null ? 'under 10' : count(c.value))))));
  }

  // When readers read, on the author's own clock.
  function hours(file) {
    const grid = Insights.localHours(file.opens_by_hour, new Date().getTimezoneOffset());
    if (!grid) return null;
    const best = Insights.busiest(grid);
    const most = Math.max(...grid.flat(), 1);
    const at = (d, n) => `${WEEKDAYS[d]}, ${hourName(n)} to ${hourName((n + 1) % 24)}`;
    const tip = h('div', { class: 'chart-tip', hidden: true, 'aria-hidden': 'true' });
    const figure = h('figure', { class: 'chart heat', onpointerleave: () => { tip.hidden = true; } },
      h('figcaption', { class: 'small muted' }, 'Chapters opened, by the hour, on your clock'),
      h('div', { class: 'heat-grid', role: 'img', 'aria-label': `Busiest: ${at(best.day, best.from)}. The table below has every hour.` },
        grid.map((row, d) => [h('span', { class: 'heat-day' }, WEEKDAYS[d].slice(0, 3)), row.map((n, i) => h('i', { style: `--n:${Math.round((n / most) * 100)}%`, onpointerenter: (e) => {
          fill(tip, h('strong', {}, plural(n, 'time')), h('span', {}, at(d, i)));
          tip.hidden = false;
          const [box, cell] = [figure.getBoundingClientRect(), e.target.getBoundingClientRect()];
          const half = tip.offsetWidth / 2;
          tip.style.left = `${Math.min(Math.max(cell.left - box.left + cell.width / 2, half), box.width - half)}px`;
          tip.style.top = `${cell.top - box.top - 6}px`;
        } }))]),
        h('span', {}), [0, 6, 12, 18].map((n) => h('span', { class: 'heat-hour' }, hourName(n)))),
      tip,
      h('details', { class: 'table-view' }, h('summary', { class: 'small' }, 'Show as a table'), h('div', { class: 'wide' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Hour'), WEEKDAYS.map((x) => h('th', { scope: 'col' }, x.slice(0, 3))))),
        h('tbody', {}, Array.from({ length: 24 }, (_, i) => h('tr', {}, h('th', { scope: 'row' }, hourName(i)), grid.map((row) => h('td', {}, count(row[i]))))))))));
    return h('section', { class: 'panel' }, h('h2', {}, 'When do they read?'),
      h('p', { class: 'says' }, best.times >= 1.4 ? `Mostly on ${WEEKDAYS[best.day]}s, ${hourName(best.from)} to ${hourName(best.to)}. A new chapter shortly before that finds the most people reading.` : 'All through the week, with no hour that stands out. Choose the release time that suits you.'),
      figure);
  }

  // One link per place the author shares it, so they can see which place brings readers.
  function links(file) {
    const mine = () => proj.novel.campaigns || [];
    const visits = new Map(((file && file.campaigns) || []).map((c) => [c.campaign, c]));
    const box = h('section', { class: 'panel' });
    const urlOf = (tag) => { const u = new URL(page); u.searchParams.set('from', tag); return u.href; };
    const name = h('input', { type: 'text', maxlength: 60, placeholder: 'e.g. My newsletter', 'aria-label': 'Where will you share it?' });
    const add = async (e) => {
      e.preventDefault();
      const tag = Insights.tagOf(name.value);
      if (!tag) return name.focus();
      if (mine().some((c) => c.tag === tag)) return copyText(urlOf(tag), 'You have that one already. Copied.');
      if (mine().length >= 50) return toast('That’s 50 links, the most a novel can have. Remove one first.');
      const button = e.submitter;
      if (button) button.disabled = true;
      try {
        proj.novel.campaigns = [...mine(), { tag, name: name.value.trim() }];
        markDirty();
        await flush();
        const sent = online && (await goOnline().catch(() => ({}))).ok; // the place that counts has to know the link
        name.value = '';
        redraw();
        await copyText(urlOf(tag), sent ? 'Link made and copied. Use it only there.' : 'Link made and copied. It counts once you’ve published again.');
      } catch (err) { fail(err); } finally { if (button) button.disabled = false; }
    };
    const remove = (tag) => { proj.novel.campaigns = mine().filter((c) => c.tag !== tag); if (!proj.novel.campaigns.length) delete proj.novel.campaigns; markDirty(); redraw(); toast('Removed. The link still opens your story; its visits just aren’t counted apart.'); };
    const redraw = () => fill(box,
      h('h2', {}, 'Where do they come from?'),
      mine().length ? h('ul', { class: 'place-links' }, mine().map((c) => { const v = visits.get(c.tag); return h('li', {}, h('div', {}, h('strong', {}, c.name || c.tag), h('span', { class: 'small muted' }, v ? [plural(v.visits || 0, 'visit'), v.new ? `${plural(v.new, 'new reader')}` : null, v.sales ? plural(v.sales, 'sale') : null].filter(Boolean).join(' · ') : 'No visits yet')),
        h('button', { type: 'button', class: 'plain small shrink', onclick: () => copyText(urlOf(c.tag), 'Link copied') }, icon('link'), 'Copy'),
        h('button', { type: 'button', class: 'link-button', 'aria-label': `Remove ${c.name || c.tag}`, onclick: () => remove(c.tag) }, 'Remove')); }))
        : h('p', { class: 'muted' }, 'Make one link for each place you share your story, like a newsletter or a post. Then you see which place brings people.'),
      page ? h('form', { class: 'link-new', onsubmit: add }, name, h('button', { type: 'submit', class: mine().length ? 'plain' : '' }, 'Make a link')) : null);
    redraw();
    return box;
  }

  function talked(file) {
    const list = (file.paragraphs || []).filter((x) => x.comments).slice(0, 5);
    if (!list.length) return null;
    const of = (id) => proj.entries.find((e) => e.id === id) || { title: id };
    return h('section', { class: 'panel' }, h('h2', {}, 'What do they talk about?'),
      h('ol', { class: 'talked' }, list.map((x) => h('li', {}, h('a', { href: `#/novel/${slug}/entry/${x.entry}` }, of(x.entry).title), `, paragraph ${x.paragraph}: `, plural(x.comments, 'comment')))));
  }

  fill(top, h('h2', { class: 'sr-only' }, 'Numbers'), pick);
  fill(root, top, body);
  if (!online && !(proj.host && proj.host.address)) { fill(root, h('p', { class: 'muted' }, 'Numbers show up here once your novel is online.')); return root; }
  drawPick(list[0].name);
  show(list[0].name).catch(problem);
  return root;
}
