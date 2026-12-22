'use strict';
// The writing journal (lib/journal.js): words per day, the daily goal and streaks.
const test = require('node:test');
const assert = require('node:assert/strict');
const J = require('../lib/journal');
const md = require('../lib/vendor/serial-markdown');
const { handle } = require('../lib/api');
const { exampleStore } = require('./helpers');

const SLUG = 'the-cartographers-fox';

test('a day’s words: how much each chapter grew since its first save that day, never below zero', () => {
  let j = null;
  j = J.record(j, { day: '2026-12-01', key: 'a/1', before: 1000, after: 1100 });
  j = J.record(j, { day: '2026-12-01', key: 'a/1', before: 1100, after: 1600 });
  assert.equal(j.days['2026-12-01'], 600);
  j = J.record(j, { day: '2026-12-01', key: 'a/1', before: 1600, after: 1400 }); // cut 200
  assert.equal(j.days['2026-12-01'], 400, 'writing 600 and cutting 200 counts 400');
  j = J.record(j, { day: '2026-12-01', key: 'a/2', before: 3000, after: 0 }); // deleted a whole chapter
  assert.equal(j.days['2026-12-01'], 400, 'a chapter that shrank counts 0, not a minus');
  j = J.record(j, { day: '2026-12-01', key: 'b/9', before: 0, after: 250 }); // a new chapter in another novel
  assert.equal(j.days['2026-12-01'], 650);
  // the next day starts again from where each chapter is
  j = J.record(j, { day: '2026-12-02', key: 'a/1', before: 1400, after: 1450 });
  assert.equal(j.days['2026-12-02'], 50);
  assert.equal(j.days['2026-12-01'], 650, 'yesterday is kept');
  // coming back to an earlier day (a clock change) adds to it, never wipes it
  j = J.record(j, { day: '2026-12-01', key: 'a/1', before: 1450, after: 1500 });
  assert.equal(j.days['2026-12-01'], 700);
  assert.throws(() => J.record(j, { day: '12/01/2026', key: 'a/1', before: 1, after: 2 }), /Bad day/);
});

test('words the author didn’t type don’t count', () => {
  let j = J.record(null, { day: '2026-12-01', key: 'a/1', before: 1000, after: 1100 });
  j = J.record(j, { day: '2026-12-01', key: 'a/1', before: 1100, after: 3100, notTyped: 2000 }); // restored a longer version
  assert.equal(j.days['2026-12-01'], 100);
  J.shift(j, 'a/1', -40); // "replace all" removed 40 words elsewhere
  j = J.record(j, { day: '2026-12-01', key: 'a/1', before: 3060, after: 3080 });
  assert.equal(j.days['2026-12-01'], 120);
  J.shift(j, 'z/9', 500); // a chapter not saved today: nothing to move
  assert.equal(j.days['2026-12-01'], 120);
  // a restore in a chapter's first save of the day
  j = J.record(j, { day: '2026-12-02', key: 'a/1', before: 3080, after: 900, notTyped: -2180 });
  assert.equal(j.days['2026-12-02'], undefined, 'no words that day');
});

test('goal and streaks', () => {
  const j = { goal: null, days: {}, today: null };
  for (const [d, w] of [['2026-11-20', 300], ['2026-11-21', 800], ['2026-11-22', 700], ['2026-11-23', 900], ['2026-11-25', 100], ['2026-11-28', 650], ['2026-11-29', 520]]) j.days[d] = w;
  let s = J.summary(j, '2026-11-30');
  assert.equal(s.streak, 2, 'no goal: any writing counts; today not done yet, so the streak runs to yesterday');
  assert.equal(s.best, 4);
  assert.equal(s.today, 0);
  assert.equal(s.days.length, 30);
  assert.deepEqual(s.days[29], { day: '2026-11-30', words: 0 });
  assert.deepEqual(s.days[0], { day: '2026-11-01', words: 0 });
  assert.equal(s.total, 3970);
  assert.equal(s.activeDays, 7);
  J.setGoal(j, '500');
  s = J.summary(j, '2026-11-29');
  assert.equal(s.goal, 500);
  assert.equal(s.streak, 2, 'today counts once the goal is met');
  assert.equal(s.best, 3, '21st to 23rd');
  assert.equal(J.summary(j, '2026-12-01').streak, 0, 'a missed day ends it');
  assert.equal(J.setGoal(j, 0).goal, null);
  assert.equal(J.setGoal(j, 1e9).goal, 100000);
  assert.equal(J.summary(null, '2026-11-30').everWritten, false);
  assert.equal(J.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(J.addDays('2024-03-01', -1), '2024-02-29');
});

test('through the app: typing counts, replace all and its undo don’t, the page’s day is used', async () => {
  const { store } = exampleStore();
  const env = { mode: 'local', store, exported: () => false, keys: { status: async () => ({ has: false }) } };
  const call = async (method, p, body, now = '2026-12-01T23:30:00Z') => (await handle(env, { method, parts: p.split('/'), body, now })).json;
  const id = 'bridges-that-move';
  const text = store.getText(SLUG, id);
  let r = await call('PUT', `novels/${SLUG}/texts/${id}`, { text: `${text}\nFive more words right here.\n`, day: '2026-12-02' });
  assert.equal(r.today, 5, 'the author’s day (already tomorrow where they are)');
  assert.equal(r.goal, null);
  const rep = await call('POST', `novels/${SLUG}/replace`, { query: 'the fox', replacement: 'the small grey fox' });
  assert.ok(rep.count > 0);
  r = await call('PUT', `novels/${SLUG}/texts/${id}`, { text: `${store.getText(SLUG, id)}Two more.\n`, day: '2026-12-02' });
  assert.equal(r.today, 7, 'the words added by replace all are not counted');
  await call('POST', `novels/${SLUG}/replace/undo`, {});
  r = await call('PUT', `novels/${SLUG}/texts/${id}`, { text: `${store.getText(SLUG, id)}One.\n`, day: '2026-12-02' });
  assert.equal(r.today, 8);
  r = await call('PUT', `novels/${SLUG}/texts/${id}`, { text: 'Short now.\n', day: '2026-12-02', notTyped: md.stats('Short now.').words - md.stats(store.getText(SLUG, id)).words });
  assert.equal(r.today, 8, 'restoring a short version isn’t a loss');
  const s = await call('PUT', 'journal/2026-12-02', { goal: 8 });
  assert.equal(s.goal, 8);
  assert.equal(s.streak, 1);
  assert.equal((await call('GET', 'journal/2026-12-02')).today, 8);
  r = await call('PUT', `novels/${SLUG}/texts/${id}`, { text: 'Short now, the next day.\n', now: 'x' }, '2026-12-03T10:00:00Z');
  assert.equal(r.today, 3, 'without a day from the page: the date at UTC');
  await assert.rejects(call('GET', 'journal/yesterday'), (err) => err.status === 400);
  assert.equal(store.getData(null, 'journal').days['2026-12-02'], 8);
});
