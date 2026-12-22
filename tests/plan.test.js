'use strict';
// The Schedule tab's sums (lib/plan.js): words, pace, the buffer, the next release, a suggestion, and
// the month calendar, on the author's own calendar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Plan = require('../lib/plan');
const md = require('../lib/vendor/serial-markdown');
const { wrapForPage } = require('../lib/page-libs');
const { exampleStore } = require('./helpers');

// A weekly novel: out on Sundays at 6 pm (UTC), two more planned, two drafts ready and one barely begun.
const NOW = '2027-03-10T12:00:00Z'; // a Wednesday
const chapter = (n, published, extra = {}) => ({ id: `c${n}`, type: 'chapter', number: n, title: `Chapter title ${n}`, published, access: 'free', ...extra });
const weekly = () => ({
  slug: 'w',
  novel: { title: 'Weekly' },
  entries: [
    { id: 'news', type: 'notice', title: 'Break', published: '2027-02-01T09:00:00Z' },
    chapter(1, '2027-02-07T18:00:00Z'),
    chapter(2, '2027-02-14T18:00:00Z'),
    chapter(3, '2027-02-21T18:00:00Z'),
    chapter(4, '2027-02-28T18:00:00Z', { access: 'locked', free_on: '2027-03-28T18:00:00Z' }),
    chapter(5, '2027-03-07T18:00:00Z'),
    chapter(6, '2027-03-14T18:00:00Z', { access: 'locked', free_on: '2027-04-11T18:00:00Z' }),
    chapter(7, '2027-03-21T18:00:00Z'),
    chapter(8, null), chapter(9, null), chapter(10, null),
  ],
});
const WORDS = { c1: 2000, c2: 2200, c3: 1800, c4: 2000, c5: 2000, c6: 2100, c7: 1900, c8: 2050, c9: 1500, c10: 300, news: 80 };

test('the release plan: pace, buffer, next release, words and a suggestion', () => {
  const s = Plan.summary(weekly(), WORDS, { now: NOW });
  assert.deepEqual(s.counts, { released: 5, scheduled: 2, drafts: 3, ready: 2 }, 'news is not a release; 300 words is not a ready chapter');
  assert.deepEqual(s.words, { total: 17850, released: 10000, chapters: 10, average: 1785 });
  assert.deepEqual(s.pace, { days: 7, perWeek: 1, weekday: 0, basis: 'released' }, 'weekly, on Sundays');
  assert.equal(s.next.id, 'c6');
  assert.equal(s.next.locked, true);
  assert.equal(s.last.id, 'c5');
  // Planned until the 21st; two ready drafts add a week each: covered until 4 April, 25 days away.
  assert.deepEqual(s.buffer, { chapters: 4, days: 25, until: '2027-04-04' });
  assert.deepEqual(s.suggest, { id: 'c8', label: 'Chapter 8', title: 'Chapter title 8', after: '2027-03-21T18:00:00Z', days: 7 });
  assert.deepEqual(s.ready.map((d) => d.id), ['c8', 'c9']);
  assert.equal(s.due, '2027-03-28');

  // A novel that is usually out on Sundays stays on Sundays, even at an uneven pace (every 19 or 20 days).
  const uneven = { slug: 'u', novel: {}, entries: [chapter(1, '2027-01-03T18:00:00Z'), chapter(2, '2027-01-24T18:00:00Z'), chapter(3, '2027-02-07T18:00:00Z'), chapter(4, '2027-03-07T18:00:00Z'), chapter(5, null)] };
  const u = Plan.summary(uneven, { c1: 1000, c2: 1000, c3: 1000, c4: 1000, c5: 1000 }, { now: NOW });
  assert.equal(u.pace.weekday, 0);
  assert.equal(u.due, '2027-03-28', 'three weeks on, a Sunday');
  assert.deepEqual(u.buffer, { chapters: 1, days: 18, until: '2027-03-28' }, 'the ready draft covers the next slot, as the suggestion says');
  assert.equal(u.suggest.days, 21);

  // Nothing planned or ready: no buffer days left, no suggestion.
  const bare = weekly();
  bare.entries = bare.entries.filter((e) => !['c6', 'c7', 'c8', 'c9'].includes(e.id));
  const b = Plan.summary(bare, WORDS, { now: NOW });
  assert.deepEqual(b.buffer, { chapters: 0, days: 0, until: '2027-03-07' }, 'covered only until the last release');
  assert.equal(b.due, '2027-03-14', 'readers expect the next one on Sunday');
  assert.equal(b.next, null);
  assert.equal(b.suggest, null);
  // The suggestion skips past days: a ready draft after a long break lands on the next free slot.
  const late = Plan.summary(bare, { ...WORDS, c10: 2000 }, { now: '2027-03-30T12:00:00Z' });
  assert.equal(late.suggest.id, 'c10');
  assert.equal(late.suggest.days, 28, '7 March + 28 days is 4 April, the first Sunday after 30 March');

  // A new novel with one chapter out and one planned already has a pace from the plan.
  const young = { slug: 'y', novel: {}, entries: [chapter(1, '2027-03-07T18:00:00Z'), chapter(2, '2027-03-11T18:00:00Z')] };
  assert.deepEqual(Plan.summary(young, {}, { now: NOW }).pace, { days: 4, perWeek: 1.8, weekday: null, basis: 'planned' });
  assert.equal(Plan.summary({ slug: 'e', novel: {}, entries: [] }, {}, { now: NOW }).pace, null);
  // Two chapters on one day: one release day, twice the chapters a week.
  const doubles = { slug: 'd', novel: {}, entries: [chapter(1, '2027-02-21T18:00:00Z'), chapter(2, '2027-02-21T19:00:00Z'), chapter(3, '2027-02-28T18:00:00Z'), chapter(4, '2027-02-28T19:00:00Z')] };
  assert.deepEqual(Plan.summary(doubles, {}, { now: NOW }).pace, { days: 7, perWeek: 2, weekday: 0, basis: 'released' });
});

test('the month calendar: releases, plans and early access ending, by the author’s own days', () => {
  const m = Plan.month(weekly(), '2027-03', { now: NOW });
  assert.deepEqual(Object.keys(m.days).sort(), ['2027-03-07', '2027-03-14', '2027-03-21', '2027-03-28']);
  assert.deepEqual(m.days['2027-03-07'].map((i) => [i.id, i.kind]), [['c5', 'released']]);
  assert.deepEqual(m.days['2027-03-14'].map((i) => [i.id, i.kind, i.locked]), [['c6', 'scheduled', true]]);
  assert.deepEqual(m.days['2027-03-28'].map((i) => [i.id, i.kind]), [['c4', 'free']], 'chapter 4’s early access ends');
  assert.equal(Object.values(Plan.month(weekly(), '2027-02', { now: NOW }).days).flat().some((i) => i.id === 'news'), false, 'news is not on the calendar');
  // In Delhi (UTC+5:30) 6 pm UTC on a Sunday is 11:30 pm Sunday; in Auckland (UTC+13) it is Monday.
  const shift = (hours) => (iso) => new Date(Date.parse(iso) + hours * 3600e3).toISOString().slice(0, 10);
  assert.ok(Plan.month(weekly(), '2027-03', { now: NOW, dayOf: shift(5.5) }).days['2027-03-07']);
  const nz = Plan.month(weekly(), '2027-03', { now: NOW, dayOf: shift(13) });
  assert.deepEqual(Object.keys(nz.days).sort(), ['2027-03-01', '2027-03-08', '2027-03-15', '2027-03-22', '2027-03-29'], 'chapter 4 (28 February in London) is out on 1 March there');
  assert.equal(Plan.summary(weekly(), WORDS, { now: NOW, dayOf: shift(13) }).pace.weekday, 1, 'Mondays there');

  // Weeks start where the author says: Monday or Sunday. 1 December 2026 is a Tuesday.
  const mon = Plan.weeks('2026-12', 1);
  assert.deepEqual(mon[0], [null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.deepEqual(mon[mon.length - 1], ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  assert.deepEqual(Plan.weeks('2026-12', 0)[0].slice(0, 3), [null, null, '2026-12-01']);
  assert.equal(Plan.weeks('2027-02', 1).flat().filter(Boolean).length, 28);
  assert.equal(Plan.weeks('2028-02', 1).flat().filter(Boolean).length, 29, 'leap year');
  assert.equal(Plan.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(Plan.shiftMonth('2027-01', -1), '2026-12');
  assert.equal(Plan.addDays('2027-02-27', 2), '2027-03-01');
});

test('the worked example: its real numbers, and the page’s copy agrees', () => {
  const { store } = exampleStore();
  const p = store.getProject('the-cartographers-fox');
  const words = Object.fromEntries([...store.texts(p.slug)].map(([id, t]) => [id, md.stats(t).words]));
  const now = '2026-12-22T12:00:00Z';
  const s = Plan.summary(p, words, { now });
  assert.equal(s.counts.released, 5, 'four chapters and a side story');
  assert.equal(s.last.id, 'under-the-lowest-bridge');
  assert.equal(s.words.total, Object.entries(words).filter(([id]) => p.entries.find((e) => e.id === id && e.type !== 'notice')).reduce((n, [, w]) => n + w, 0));
  assert.equal(s.counts.ready, 0, 'chapter 5 is a short draft, not ready');
  assert.equal(s.pace.weekday, 0, 'mostly Sundays');

  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(wrapForPage(fs.readFileSync(path.join(__dirname, '..', 'lib', 'plan.js'), 'utf8'), 'Plan'), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.Plan.summary(p, words, { now }))), JSON.parse(JSON.stringify(s)));
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.Plan.month(p, '2027-01', { now }))), JSON.parse(JSON.stringify(Plan.month(p, '2027-01', { now }))));
});
