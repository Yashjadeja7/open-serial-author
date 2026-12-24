'use strict';
// What an author's numbers mean (spec community §7): the periods to choose from, where readers stop, and
// when they read. Pure functions on the file a host or an account gives out; the page is public/insights.js.
const DAY = 864e5;
const utcDay = (t) => Math.floor(t / DAY) * DAY;
const monday = (t) => utcDay(t) - ((new Date(t).getUTCDay() + 6) % 7) * DAY;

// "2026-W47": the ISO week a moment is in. Its year is the one its Thursday is in.
function weekName(t) {
  const thursday = monday(t) + 3 * DAY;
  const year = new Date(thursday).getUTCFullYear();
  return `${year}-W${String(1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY))).padStart(2, '0')}`;
}
const monthName = (t) => new Date(t).toISOString().slice(0, 7);

// What there is to look at, newest first. since: when counting began.
function periods(since, now = Date.now()) {
  const from = Math.min(Date.parse(since) || now, now);
  const out = [{ name: weekName(now), kind: 'week', ago: 0, before: monday(now) > from ? weekName(now - 7 * DAY) : null }];
  if (monday(now) > from) out.push({ name: weekName(now - 7 * DAY), kind: 'week', ago: 1, before: monday(now) - 7 * DAY > from ? weekName(now - 14 * DAY) : null });
  const d = new Date(now);
  for (let i = 0; i < 24; i++) {
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1);
    if (i && Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i + 1, 1) <= from) break;
    out.push({ name: monthName(start), kind: 'month', ago: i, start: new Date(start).toISOString(), before: start > from ? monthName(start - DAY) : null });
  }
  if (monday(now) > from) out.push({ name: 'all', kind: 'all', before: null });
  return out;
}

// One number per chapter, in reading order: readers who started it when the file says, else times opened.
// value null: too few to say, or not counted.
function perChapter(file, entries) {
  const rows = new Map((file.chapters || []).map((c) => [c.entry, c]));
  const readers = (file.chapters || []).some((c) => Number.isInteger(c.starts));
  const key = readers ? 'starts' : 'opens';
  const list = entries.filter((e) => e.type !== 'notice' && rows.has(e.id)).sort((a, b) => (a.number ?? 0) - (b.number ?? 0)).map((e) => {
    const c = rows.get(e.id);
    return { id: e.id, number: e.number, label: e.label || `Chapter ${e.number}`, title: e.title, value: Number.isInteger(c[key]) ? c[key] : null, few: (c.few || []).includes(key), finished: c.finished ?? null, minutes: c.minutes ?? null };
  });
  return { readers, list };
}

// The step between two chapters where the most readers are lost, when it's big enough to mean something:
// at least 30 opens before it and more than a third gone. The first step is always the biggest, so it needs half.
// Only chapters that have been out for two weeks count: a new one simply hasn't been found yet.
const settled = ({ list }, entries, now) => {
  const out = new Map(entries.map((e) => [e.id, Date.parse(e.published || '') || Infinity]));
  return list.filter((c) => now - out.get(c.id) > 14 * DAY && c.value !== null);
};
const oldEnough = (per, entries, now = Date.now()) => settled(per, entries, now).length > 1;
function biggestStop(per, entries, now = Date.now()) {
  const old = settled(per, entries, now);
  let worst = null;
  for (let i = 0; i + 1 < old.length; i++) {
    const [a, b] = [old[i], old[i + 1]];
    if (a.value < 30) continue;
    const lost = 1 - b.value / a.value;
    if (lost > (i ? 1 / 3 : 1 / 2) && (!worst || lost > worst.lost)) worst = { from: a, to: b, lost };
  }
  return worst;
}

// The 7 × 24 grid counted in world time, on the author's own clock. offset: Date#getTimezoneOffset(), minutes.
function localHours(grid, offset = 0) {
  if (!Array.isArray(grid) || grid.length !== 7) return null;
  const shift = Math.round(-offset / 60);
  const flat = grid.flat();
  return grid.map((_, d) => Array.from({ length: 24 }, (__, h) => flat[(((d * 24 + h - shift) % 168) + 168) % 168] || 0));
}
// The three hours in the week with the most opens: { day (0 = Monday), from, to, times: how many times the average }.
function busiest(hours) {
  const flat = hours.flat();
  const total = flat.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let best = { sum: -1 };
  for (let i = 0; i < 168; i++) { const sum = flat[i] + flat[(i + 1) % 168] + flat[(i + 2) % 168]; if (sum > best.sum) best = { sum, i }; }
  return { day: Math.floor(best.i / 24), from: best.i % 24, to: (best.i + 3) % 24, times: best.sum / ((total / 168) * 3) };
}

// A name the author types for a place they share the link, as a tag for the link: "My newsletter!" -> "my-newsletter".
const tagOf = (name) => String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

module.exports = { periods, weekName, perChapter, biggestStop, oldEnough, localHours, busiest, tagOf };
