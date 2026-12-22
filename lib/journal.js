'use strict';
// The writing journal: words written each day, a daily goal, and streaks. Kept by the desk (the whole
// workspace's record "journal"), never published.
//
// How a day's words are counted:
//   - The first time a chapter is saved on a day, its word count then is its "start" for that day.
//   - The day's words are the sum, over every chapter saved that day, of how much it grew since its
//     start. A chapter that ends the day shorter counts 0, never less.
//   - Words the author didn't type don't count: "replace all", undoing it, restoring an earlier version
//     and Tidy punctuation move the chapter's start by the same number of words.
//   - The day is the author's own calendar day, from their device's clock (the page sends it).
// So writing 600 new words and cutting 200 in the same chapter counts 400; deleting a whole chapter
// counts 0, not a minus; pasting in text written elsewhere counts, since the desk can't tell it apart.
//
// A day meets the goal when its words reach the daily goal (with no goal set: any words at all).
// The current streak counts back from today (or from yesterday, if today isn't done yet); streaks
// always use the goal as it is now.
//
// Record: { goal, days: { 'YYYY-MM-DD': words }, today: { day, base, chapters: { '<slug>/<id>': { start, now } } } }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const empty = () => ({ goal: null, days: {}, today: null });
const isDay = (d) => DAY.test(String(d)) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function total(j) {
  return j.today.base + Object.values(j.today.chapters).reduce((n, c) => n + Math.max(0, c.now - c.start), 0);
}

// A save of chapter `key` on `day`: its words went from `before` to `after`, of which `notTyped` came
// from changes the author didn't type (restoring, replacing or tidying in the editor).
function record(j, { day, key, before, after, notTyped = 0 }) {
  j = j || empty();
  if (!isDay(day)) throw new Error(`Bad day: ${day}`);
  if (!j.today || j.today.day !== day) j.today = { day, base: j.days[day] || 0, chapters: {} };
  const c = j.today.chapters[key] || (j.today.chapters[key] = { start: before, now: before });
  c.start += before - c.now + notTyped; // a change between saves that wasn't made here isn't writing
  c.now = after;
  const words = total(j);
  if (words > 0) j.days[day] = words; else delete j.days[day];
  return j;
}

// A change made away from the editor (replace all, undoing it): it moves the chapter's start, so it
// doesn't count as writing.
function shift(j, key, delta) {
  const c = j && j.today && j.today.chapters[key];
  if (c) { c.start += delta; c.now += delta; }
  return j;
}

function setGoal(j, goal) {
  j = j || empty();
  const n = Math.round(Number(goal));
  j.goal = n > 0 ? Math.min(n, 100000) : null;
  return j;
}

// What the home page shows: the last `n` days ending today (oldest first), totals and streaks.
function summary(j, today, n = 30) {
  j = j || empty();
  if (!isDay(today)) throw new Error(`Bad day: ${today}`);
  const words = (d) => j.days[d] || 0;
  const met = (d) => (j.goal ? words(d) >= j.goal : words(d) > 0);
  const days = [];
  for (let i = n - 1; i >= 0; i--) { const d = addDays(today, -i); days.push({ day: d, words: words(d) }); }
  let streak = 0;
  for (let d = met(today) ? today : addDays(today, -1); met(d); d = addDays(d, -1)) streak++;
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of Object.keys(j.days).filter((x) => x <= today && met(x)).sort()) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return {
    goal: j.goal,
    today: words(today),
    days,
    total: days.reduce((s, d) => s + d.words, 0),
    activeDays: days.filter((d) => d.words > 0).length,
    streak,
    best: Math.max(best, streak),
    everWritten: Object.keys(j.days).length > 0,
  };
}

module.exports = { record, shift, setGoal, summary, isDay, addDays };
