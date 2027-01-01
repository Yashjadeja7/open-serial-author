'use strict';
// A novel's Schedule tab: the next release and a countdown, chapters ready ahead (the buffer), how
// often chapters come out, words, and a month calendar to see and plan releases on.
// The sums are in lib/plan.js (window.Plan); days are this device's calendar, like the writing journal.
/* global Plan, h, fill, toast, fail, localDay, toLocalInput, fromLocalInput, markDirty, flush, plural, signedIn, goOnline, ws, checkbox */

// The first day of the week where the author lives (Monday unless the language says otherwise).
function weekStart() {
  try {
    const loc = new Intl.Locale(navigator.language);
    const info = (loc.getWeekInfo && loc.getWeekInfo()) || loc.weekInfo;
    if (info && info.firstDay) return info.firstDay % 7;
  } catch { /* older browsers */ }
  return /^en-(US|CA)|^(ja|ko|zh-TW|he|pt-BR)/.test(navigator.language || '') ? 0 : 1;
}
const planDay = (iso) => localDay(new Date(iso));
const dayAt = (day) => new Date(`${day}T12:00:00`);
const dayName = (day, style = 'long') => dayAt(day).toLocaleDateString(undefined, style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
const clock = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const shortLabel = (label) => label.replace(/^Chapter /, 'Ch ');

// "in 3 days", "in 5 hours", "in 12 minutes", "now".
function countdown(iso, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (ms <= 60e3) return 'any minute now';
  if (ms < 3600e3) return rtf.format(Math.ceil(ms / 60e3), 'minute');
  if (ms < 48 * 3600e3) {
    const hrs = Math.floor(ms / 3600e3);
    const mins = Math.floor((ms % 3600e3) / 60e3);
    return hrs < 6 && mins ? `${rtf.format(hrs, 'hour')}, ${mins} min` : rtf.format(Math.round(ms / 3600e3), 'hour');
  }
  // Calendar days, so a release tomorrow evening reads "tomorrow" whatever the hour.
  const days = Plan.dayNumber(planDay(iso)) - Plan.dayNumber(localDay(new Date(now)));
  return rtf.format(days, 'day');
}

function paceText(pace) {
  if (!pace) return { value: 'Not yet', note: 'After two release days, your usual pace shows here.' };
  const weekday = pace.weekday === null ? '' : dayAt(Plan.addDays('2026-01-04', pace.weekday)).toLocaleDateString(undefined, { weekday: 'long' });
  const d = pace.days;
  let value;
  const weeks = Math.max(1, Math.round(d / 7));
  if (weekday || (d >= 6 && d <= 8)) value = weeks === 1 ? 'Weekly' : `Every ${weeks} weeks`;
  else if (d >= 27 && d <= 32) value = 'Monthly';
  else if (d <= 1) value = pace.perWeek >= 7.5 ? `${pace.perWeek} a week` : 'Daily';
  else value = `Every ${Math.round(d)} days`;
  const note = [weekday ? `Usually ${weekday}s` : '', pace.basis === 'released' ? 'from your last releases' : 'from your plan so far'].filter(Boolean).join(' · ');
  return { value, note };
}

function novelSchedule(proj, data, slug) {
  const root = h('div', { class: 'schedule' });
  const first = weekStart();
  let ym = localDay().slice(0, 7);
  let picked = null; // a day chosen on the calendar
  const byId = (id) => proj.entries.find((e) => e.id === id);
  // The usual time of day for releases: the last one's, or 6 pm.
  const usualTime = () => {
    const out = proj.entries.filter((e) => e.published && e.type !== 'notice').sort((a, b) => Date.parse(b.published) - Date.parse(a.published))[0];
    return out ? toLocalInput(out.published).slice(11) : '18:00';
  };

  const schedule = async (id, local) => {
    const e = byId(id);
    const at = fromLocalInput(local);
    if (!e || !at) return;
    if (Date.parse(at) <= Date.now()) { fail(new Error('That time has passed. Choose a later one.')); return; }
    e.published = at;
    markDirty();
    try {
      await flush();
      const says = `${e.title || shortLabel(Plan.label(e))} comes out ${dayName(planDay(at))}, ${clock(at)}.`;
      // The account brings it out by itself, so it has to know the day.
      if (signedIn() && ws.online.online) { const r = await goOnline(); toast(r.ok ? says : 'Something needs fixing first.', r.ok ? undefined : { label: 'Show me', go: '#/publish' }); } else toast(says);
      picked = planDay(at);
      ym = picked.slice(0, 7);
      draw();
    } catch (err) { fail(err); }
  };

  function tiles(s) {
    const tile = (label, value, note, extra = {}) => h('div', { class: `tile ${extra.tone || ''}` }, h('span', { class: 'tile-label' }, label), h('strong', { class: 'tile-value', ...extra.value }, value), h('span', { class: 'tile-note' }, note));
    const next = s.next
      ? tile('Next release', countdown(s.next.at), `${shortLabel(s.next.label)}${s.next.title ? ` · ${s.next.title}` : ''} · ${dayName(planDay(s.next.at), 'short')}, ${clock(s.next.at)}`, { value: { 'data-countdown': s.next.at } })
      : tile('Next release', 'Not planned', s.ready.length ? 'A chapter is ready to schedule.' : 'Schedule a chapter in its editor or on the calendar.');
    const short = Boolean(s.pace) && !s.buffer.chapters;
    const ahead = tile('Ready ahead',
      s.buffer.chapters ? plural(s.buffer.chapters, 'chapter') : 'None',
      s.buffer.until && s.buffer.chapters ? `Covers you until ${dayName(s.buffer.until, 'short')}` : s.buffer.chapters ? 'Scheduled or written' : s.counts.drafts ? `${plural(s.counts.drafts, 'draft')} still being written` : 'Nothing written ahead yet',
      { tone: short && s.counts.released ? 'warn' : '' });
    const p = paceText(s.pace);
    const pace = tile('Pace', p.value, p.note);
    const words = tile('Words', s.words.total.toLocaleString(), s.words.chapters ? `${plural(s.words.chapters, 'chapter')}, about ${s.words.average.toLocaleString()} each` : 'No chapters written yet');
    return h('div', { class: 'writing-stats plan-tiles' }, next, ahead, pace, proj.novel.layout === 'strip' ? null : words);
  }

  function advice(s) {
    const out = [];
    if (s.suggest) {
      const d = new Date(s.suggest.after);
      d.setDate(d.getDate() + s.suggest.days);
      const local = toLocalInput(d.toISOString());
      const at = fromLocalInput(local);
      out.push(h('div', { class: 'notice plan-suggest' },
        h('p', {}, h('strong', {}, `${s.suggest.label}${s.suggest.title ? ` “${s.suggest.title}”` : ''} is ready.`), ` Schedule it for ${dayName(planDay(at))}, ${clock(at)}${s.pace ? ', keeping your pace' : ''}?`),
        h('div', { class: 'plan-actions' },
          h('button', { type: 'button', onclick: () => schedule(s.suggest.id, local) }, 'Schedule it'),
          h('a', { class: 'button plain', href: `#/novel/${slug}/entry/${s.suggest.id}` }, 'Open it'))));
    }
    if (s.pace && s.counts.released && !s.buffer.chapters && s.due) {
      out.push(h('div', { class: 'notice warn' }, h('p', {}, s.buffer.chapters
        ? `Your ready chapters run out around ${dayName(s.buffer.until)}. At your pace, readers expect the next one about ${Math.round(s.pace.days)} days after that.`
        : `Nothing is ready after your last release. At your pace, readers expect the next chapter around ${dayName(s.due)}.`)));
    }
    return out;
  }

  function calendar(s) {
    const m = Plan.month(proj, ym, { dayOf: planDay });
    const today = localDay();
    const weeks = Plan.weeks(ym, first);
    const title = dayAt(`${ym}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const go = (n) => () => { ym = Plan.shiftMonth(ym, n); picked = null; draw(); root.querySelector('.cal-head h2').focus(); };
    const names = weeks[0].map((_, i) => {
      const day = Plan.addDays('2026-01-04', (first + i) % 7); // 4 January 2026 was a Sunday
      return h('th', { scope: 'col', abbr: dayAt(day).toLocaleDateString(undefined, { weekday: 'long' }) },
        h('span', { class: 'wide' }, dayAt(day).toLocaleDateString(undefined, { weekday: 'short' })),
        h('span', { class: 'narrow', 'aria-hidden': 'true' }, dayAt(day).toLocaleDateString(undefined, { weekday: 'narrow' })));
    });
    const KIND = { released: 'Out', scheduled: 'Planned', free: 'Free for all' };
    const cell = (day) => {
      if (!day) return h('td', { class: 'out' });
      const items = m.days[day] || [];
      const said = items.map((it) => `${it.label}, ${KIND[it.kind].toLowerCase()}`).join('; ');
      return h('td', { class: day === today ? 'today' : '' },
        h('button', { type: 'button', class: `cal-day${day === picked ? ' on' : ''}${day < today ? ' past' : ''}`, 'aria-pressed': day === picked ? 'true' : 'false', 'aria-label': `${dayName(day)}${day === today ? ', today' : ''}${said ? `: ${said}` : ''}`, onclick: () => { picked = picked === day ? null : day; draw(); const b = root.querySelector('.cal-day.on'); if (b) b.focus(); } },
          h('span', { class: 'cal-num' }, String(+day.slice(8))),
          h('span', { class: 'cal-items' }, items.map((it) => h('span', { class: `cal-item ${it.kind}`, title: `${it.label}${it.title ? `: ${it.title}` : ''}` }, h('span', { class: 'cal-text' }, it.kind === 'free' ? `🔓 ${shortLabel(it.label)}` : shortLabel(it.label)))))));
    };
    const legend = h('p', { class: 'cal-legend small muted' },
      h('span', { class: 'cal-item released' }, h('span', { class: 'cal-text' }, 'Out')), ' ',
      h('span', { class: 'cal-item scheduled' }, h('span', { class: 'cal-text' }, 'Planned')), ' ',
      h('span', { class: 'cal-item free' }, h('span', { class: 'cal-text' }, 'Early access ends')));
    return h('section', { class: 'panel cal-panel', 'aria-labelledby': 'cal-title' },
      h('div', { class: 'cal-head' },
        h('h2', { id: 'cal-title', tabindex: '-1' }, title),
        h('div', { class: 'cal-nav' },
          h('button', { type: 'button', class: 'quiet icon-only', 'aria-label': 'Previous month', onclick: go(-1) }, icon('back')),
          ym !== today.slice(0, 7) ? h('button', { type: 'button', class: 'plain small', onclick: () => { ym = today.slice(0, 7); picked = null; draw(); } }, 'This month') : null,
          h('button', { type: 'button', class: 'quiet icon-only', 'aria-label': 'Next month', onclick: go(1) }, icon('forward')))),
      h('table', { class: 'cal' },
        h('caption', { class: 'sr-only' }, `Releases in ${title}. Choose a day to see it or plan a chapter on it.`),
        h('thead', {}, h('tr', {}, names)),
        h('tbody', {}, weeks.map((w) => h('tr', {}, w.map(cell))))),
      legend,
      picked ? dayPanel(picked, m.days[picked] || [], s) : agenda(m, s));
  }

  // The chosen day: what happens on it, and a way to plan a draft there.
  function dayPanel(day, items, s) {
    const today = localDay();
    const drafts = [...s.ready, ...s.drafts.filter((d) => !s.ready.some((r) => r.id === d.id))];
    const box = h('div', { class: 'cal-day-panel', role: 'region', 'aria-label': dayName(day) },
      h('h3', {}, dayName(day)),
      items.length ? h('ul', { class: 'agenda' }, items.map(agendaItem)) : h('p', { class: 'muted small' }, day < today ? 'Nothing came out this day.' : 'Nothing planned yet.'));
    if (day >= today && drafts.length) {
      const pick = h('select', { 'aria-label': 'Chapter to schedule' }, drafts.map((d) => h('option', { value: d.id }, `${d.label}${d.title ? `: ${d.title}` : ''} (${d.words ? plural(d.words, 'word') : 'empty'})`)));
      const at = h('input', { type: 'time', value: usualTime(), 'aria-label': 'Time', required: true });
      box.append(h('form', { class: 'cal-plan', onsubmit: (ev) => { ev.preventDefault(); schedule(pick.value, `${day}T${at.value || '18:00'}`); } },
        h('label', { class: 'small' }, 'Plan a chapter on this day'),
        h('div', { class: 'cal-plan-row' }, pick, at, h('button', { type: 'submit' }, 'Schedule'))));
    } else if (day >= today && !drafts.length) {
      box.append(h('p', { class: 'small muted' }, 'Every chapter already has a date. Write a new one to plan it here.'));
    }
    return box;
  }

  function agendaItem(it) {
    const tag = it.kind === 'released' ? h('span', { class: 'chip ok' }, 'Out') : it.kind === 'scheduled' ? h('span', { class: 'chip accent' }, 'Planned') : h('span', { class: 'chip' }, 'Free for all');
    return h('li', {},
      h('span', { class: 'agenda-when' }, dayName(planDay(it.at), 'short'), h('span', { class: 'muted' }, ` · ${clock(it.at)}`)),
      h('a', { href: `#/novel/${slug}/entry/${it.id}` }, h('span', { class: 'muted small' }, it.label), ' ', h('strong', {}, it.title || '')),
      tag, it.locked && it.kind !== 'free' ? h('span', { class: 'chip warn' }, icon('lock'), 'Early access') : null);
  }

  // Everything in the month, as a list (what a phone reads instead of the small calendar).
  function agenda(m) {
    const items = Object.keys(m.days).sort().flatMap((d) => m.days[d]);
    return h('div', { class: 'cal-agenda' },
      h('h3', {}, 'This month'),
      items.length ? h('ul', { class: 'agenda' }, items.map(agendaItem)) : h('p', { class: 'muted small' }, 'Nothing out or planned this month. Choose a day to plan a chapter on it.'));
  }

  function draw() {
    const s = Plan.summary(proj, data.words, { dayOf: planDay });
    fill(root,
      h('section', { class: 'panel plan-panel', 'aria-labelledby': 'plan-title' },
        h('h2', { id: 'plan-title' }, 'Release plan'),
        tiles(s),
        ...advice(s)),
      calendar(s),
      h('section', { class: 'panel' }, checkbox(proj.novel, 'hide_upcoming', 'Keep my planned days to myself'), h('p', { class: 'hint' }, 'Reading apps can show “Next chapter on Friday”. They never get its title or text before the day.')));
  }
  draw();
  // Keep the countdown current while the tab is open.
  const timer = setInterval(() => {
    const el = root.querySelector('[data-countdown]');
    if (!root.isConnected) { clearInterval(timer); return; }
    if (!el) return;
    if (Date.parse(el.dataset.countdown) <= Date.now()) { draw(); return; }
    el.textContent = countdown(el.dataset.countdown);
  }, 30e3);
  return root;
}
