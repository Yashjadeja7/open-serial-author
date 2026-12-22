'use strict';
// Small prices: what card fees leave of them (lib/fees.js), per currency, with typical and host fees.
const test = require('node:test');
const assert = require('node:assert/strict');
const Fees = require('../lib/fees');
const Money = require('../lib/money');

test('typical card fees: 2.9% plus a fixed part in each currency’s smallest unit', () => {
  const cases = [
    // [amount, currency, fee, net]
    [30, 'USD', 30, 0], // 30¢: all of it
    [25, 'USD', 25, 0], // never below zero
    [50, 'USD', 31, 19], // 2.9% of 50¢ rounds to 1¢, plus 30¢
    [99, 'USD', 33, 66],
    [199, 'USD', 36, 163],
    [25, 'EUR', 25, 0],
    [99, 'EUR', 28, 71],
    [99, 'GBP', 23, 76],
    [1000, 'INR', 329, 671], // ₹10: ₹3 + 2.9%
    [100, 'JPY', 43, 57], // no decimals: ¥40 + ¥3
    [1500, 'IDR', 1500, 0], // Rp 2,000 fixed: a Rp 1,500 chapter leaves nothing
    [10000, 'IDR', 2290, 7710],
    [2000, 'PHP', 1558, 442], // ₱15 + 2.9% of ₱20
  ];
  for (const [amount, currency, fee, net] of cases) {
    assert.equal(Fees.decimals(currency), Money.decimals(currency), `${currency}: the same decimals as the price editor`);
    const r = Fees.net(amount, currency, Fees.typical(currency));
    assert.deepEqual([r.fee, r.net], [fee, net], `${Money.label({ currency, amount })}`);
  }
  assert.equal(Fees.typical('coins'), null, 'coins need a wallet, not a card');
  assert.deepEqual(Fees.typical('XAF'), { payment: { percent: 2.9, fixed: {} } }, 'an unlisted currency: the percent only');
});

test('the warning: bad when nothing is left or the host won’t take it, a note when fees take a quarter or more', () => {
  const bad = Fees.check(30, 'USD', null);
  assert.equal(bad.level, 'bad');
  assert.deepEqual([bad.net, bad.percent, bad.fixed, bad.typical], [0, 2.9, 30, true]);
  assert.equal(Fees.check(99, 'USD', null).level, 'warn');
  assert.equal(Fees.check(199, 'USD', null), null, '$1.99 keeps 82%');
  assert.equal(Fees.check(1000, 'INR', null).level, 'warn');
  assert.equal(Fees.check(4900, 'INR', null), null);
  assert.equal(Fees.check(99, 'coins', null), null);
  assert.equal(Fees.check(0, 'USD', null), null);
  assert.equal(Fees.check(1.5, 'USD', null), null);

  // The host's own fees: its platform part and payment part add up; its minimum is a hard floor.
  const host = { platform: { percent: 5 }, payment: { percent: 2.9, fixed: { USD: 30 } }, minimum: { USD: 50, INR: 1000 } };
  const below = Fees.check(40, 'USD', host);
  assert.deepEqual([below.level, below.belowMinimum, below.minimum, below.typical, below.percent, below.fixed], ['bad', true, 50, false, 7.9, 30]);
  const r = Fees.check(99, 'USD', host);
  assert.deepEqual([r.level, r.fee, r.net], ['warn', 38, 61]); // 5¢ + (3¢ + 30¢)
  assert.equal(Fees.check(500, 'USD', host), null);
  assert.equal(Fees.check(900, 'INR', host).belowMinimum, true, 'the minimum is per currency');
  assert.equal(Fees.check(1000, 'INR', host), null, 'no fixed part for INR at this host: 7.9% only');
  assert.equal(Fees.check(99, 'USD', {}).typical, true, 'a host that says nothing: typical fees');
});
