'use strict';
// The novel's release plan, for its Schedule tab: words, average chapter length, how often chapters
// come out, how many are ready ahead (the buffer), the next release, and a month calendar.
// A page lib (window.Plan, no requires). Days are the author's own: the page passes `dayOf`, which
// turns a time into 'YYYY-MM-DD' on the author's calendar (tests pass a fixed time zone).
//
// summary(project, words, { now, dayOf }) -> {
//   words: { total, released, chapters, average }, counts: { released, scheduled, drafts, written },
//   pace: { days, perWeek, weekday, basis } | null, buffer: { chapters, days, until },
//   next / last: { id, title, label, at, locked } | null, ready / drafts: [{ id, title, label, words }],
//   due: 'YYYY-MM-DD' (the next free slot at the usual pace) | null,
//   suggest: { id, label, title, after, days } | null }
// month(project, 'YYYY-MM', { now, dayOf }) -> { days: { 'YYYY-MM-DD': [{ id, label, title, kind }] } }

const DAY = 864e5;
const utcDay = (iso) => new Date(iso).toISOString().slice(0, 10);
const story = (p) => (p.entries || []).filter((e) => e.type !== 'notice');
const label = (e) => (e.type === 'extra' ? e.label || 'Side story' : `Chapter ${e.number}`);
const time = (iso) => Date.parse(iso);

// Days between two 'YYYY-MM-DD' (calendar days, whatever the hour).
const dayNumber = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY;
const weekdayOf = (d) => new Date(dayNumber(d) * DAY).getUTCDay(); // 0 = Sunday

function median(list) {
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// How often chapters come out: the median gap, in days, between release days over the last few
// releases (scheduled ones count too, so a new novel with a plan has a pace before much is out).
// Two chapters on one day count as one release day with two chapters.
function pace(released, scheduled, dayOf) {
  const dates = [...released.slice(-10), ...scheduled].map((e) => dayOf(e.published));
  const distinct = [...new Set(dates)].sort();
  if (distinct.length < 2) return null;
  const gaps = distinct.slice(1).map((d, i) => dayNumber(d) - dayNumber(distinct[i]));
  const days = Math.round(median(gaps) * 10) / 10;
  const perWeek = Math.round(((7 / days) * dates.length / distinct.length) * 10) / 10;
  // A favourite weekday: half the releases or more on the same day of the week (for weekly-ish novels).
  const counts = new Array(7).fill(0);
  for (const e of released) counts[weekdayOf(dayOf(e.published))]++;
  const top = counts.indexOf(Math.max(...counts));
  const weekday = released.length >= 3 && counts[top] >= released.length / 2 && days >= 5 ? top : null;
  return { days, perWeek, weekday, basis: released.length >= 3 ? 'released' : 'planned' };
}

function summary(p, words = {}, { now = new Date().toISOString(), dayOf = utcDay } = {}) {
  const all = story(p);
  const at = time(now);
  const byTime = (a, b) => time(a.published) - time(b.published) || (a.number || 0) - (b.number || 0);
  const released = all.filter((e) => e.published && time(e.published) <= at).sort(byTime);
  const scheduled = all.filter((e) => e.published && time(e.published) > at).sort(byTime);
  const drafts = all.filter((e) => !e.published).sort((a, b) => (a.number || 0) - (b.number || 0));
  const sum = (list) => list.reduce((n, e) => n + (words[e.id] || 0), 0);
  const chapters = all.filter((e) => e.type === 'chapter' && (words[e.id] || 0) > 0);
  const average = chapters.length ? Math.round(sum(chapters) / chapters.length) : 0;
  const out = released.filter((e) => e.type === 'chapter' && words[e.id]);
  // A draft is ready when it is about as long as a chapter usually is (half the usual, or 500 words).
  const enough = Math.max(200, Math.round((out.length ? sum(out) / out.length : 1000) / 2));
  const ready = drafts.filter((e) => (words[e.id] || 0) >= enough);
  const pc = pace(released, scheduled, dayOf);
  const today = dayNumber(dayOf(now));
  const lastPlanned = scheduled[scheduled.length - 1] || released[released.length - 1] || null;
  // The next free slot at the usual pace: one usual gap after the last planned release, moved on by
  // whole gaps until it is in the future. A novel that usually comes out on one weekday stays on it.
  // `days` counts calendar days after `after`, so the page can add them on the author's own calendar.
  let slot = null;
  let step = null;
  if (pc && lastPlanned) {
    step = pc.weekday === null ? Math.max(1, Math.round(pc.days)) : Math.max(7, Math.round(pc.days / 7) * 7);
    const from = dayNumber(dayOf(lastPlanned.published));
    let n = step;
    if (pc.weekday !== null) n += (pc.weekday - weekdayOf(new Date((from + n) * DAY).toISOString().slice(0, 10)) + 7) % 7;
    while (time(lastPlanned.published) + n * DAY <= at + 3600e3) n += step;
    slot = { after: lastPlanned.published, days: n, day: new Date((from + n) * DAY).toISOString().slice(0, 10) };
  }
  // The buffer: chapters ready ahead. Scheduled ones cover the days until the last of them; ready
  // drafts fill the next free slots after that, one usual gap apart.
  const ahead = scheduled.length + ready.length;
  let buffer = { chapters: ahead, days: null, until: null };
  if (slot) {
    const until = ready.length ? dayNumber(slot.day) + (ready.length - 1) * step : dayNumber(dayOf(lastPlanned.published));
    buffer = { chapters: ahead, days: Math.max(0, until - today), until: new Date(until * DAY).toISOString().slice(0, 10) };
  }
  const nextE = scheduled[0] || null;
  const lastE = released[released.length - 1] || null;
  // A one-tap suggestion: the first ready draft, in the next free slot, at the same time of day.
  const suggest = ready.length && slot ? { id: ready[0].id, label: label(ready[0]), title: ready[0].title, after: slot.after, days: slot.days } : null;
  const item = (e) => e && { id: e.id, title: e.title, label: label(e), at: e.published, locked: e.access === 'locked' };
  return {
    words: { total: sum(all), released: sum(released), chapters: chapters.length, average },
    counts: { released: released.length, scheduled: scheduled.length, drafts: drafts.length, ready: ready.length },
    pace: pc,
    buffer,
    next: item(nextE),
    last: item(lastE),
    due: slot && slot.day,
    ready: ready.map((e) => ({ id: e.id, title: e.title, label: label(e), words: words[e.id] || 0 })),
    drafts: drafts.map((e) => ({ id: e.id, title: e.title, label: label(e), words: words[e.id] || 0 })),
    suggest,
  };
}

// Everything that happens in one month, by day: chapters out, chapters planned, early access ending.
function month(p, ym, { now = new Date().toISOString(), dayOf = utcDay } = {}) {
  const days = {};
  const add = (d, item) => { if (d.startsWith(ym)) (days[d] = days[d] || []).push(item); };
  const at = time(now);
  for (const e of story(p)) {
    if (e.published) add(dayOf(e.published), { id: e.id, label: label(e), title: e.title, kind: time(e.published) <= at ? 'released' : 'scheduled', at: e.published, locked: e.access === 'locked' });
    if (e.access === 'locked' && e.free_on) add(dayOf(e.free_on), { id: e.id, label: label(e), title: e.title, kind: 'free', at: e.free_on });
  }
  for (const list of Object.values(days)) list.sort((a, b) => time(a.at) - time(b.at));
  return { days };
}

// The weeks of a month as rows of 7 'YYYY-MM-DD' (null outside the month), weeks starting on
// `firstDay` (0 Sunday, 1 Monday...).
function weeks(ym, firstDay = 1) {
  const first = dayNumber(`${ym}-01`);
  const [y, m] = [+ym.slice(0, 4), +ym.slice(5, 7)];
  const length = Math.round((Date.UTC(m === 12 ? y + 1 : y, m % 12, 1) / DAY) - first);
  const lead = (weekdayOf(`${ym}-01`) - firstDay + 7) % 7;
  const cells = [...new Array(lead).fill(null), ...Array.from({ length }, (_, i) => new Date((first + i) * DAY).toISOString().slice(0, 10))];
  while (cells.length % 7) cells.push(null);
  const out = [];
  for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
  return out;
}

const addDays = (day, n) => new Date((dayNumber(day) + n) * DAY).toISOString().slice(0, 10);
const shiftMonth = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

module.exports = { summary, month, weeks, shiftMonth, addDays, dayNumber, label };
