'use strict';
// What card fees leave of a small price (monetization 4.7, 11). A page lib (window.Fees, no requires):
// the price editors warn when a payment is so small that fees take most or all of it, and never stop
// the author saving it.
//
// Fees come from the author's own host when it says them (its admin overview's `fees`, the same
// shape the reference host uses: { platform: { percent, fixed: { USD: 30 } }, payment: {…},
// minimum: { USD: 50 } }), and otherwise from TYPICAL below: a common card price, labelled as typical.
// Amounts are whole numbers in the smallest unit (cents, paise), like prices in the novel file.

// Typical card fees: about 2.9% plus a fixed part per payment, in each currency's own money
// (the fixed part in normal units, e.g. 0.30 dollars). Real services differ; the page says "typical".
const TYPICAL_PERCENT = 2.9;
const TYPICAL_FIXED = { USD: 0.3, CAD: 0.3, AUD: 0.3, NZD: 0.3, SGD: 0.5, EUR: 0.25, GBP: 0.2, CHF: 0.3, INR: 3, JPY: 40, KRW: 300, BRL: 0.39, MXN: 3, IDR: 2000, PHP: 15, MYR: 1, THB: 10, VND: 2500, NGN: 100, ZAR: 2 };

function decimals(currency) {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits; } catch { return 2; }
}
const smallest = (currency, major) => Math.round(major * 10 ** decimals(currency));

// The typical fees, in the host's shape, for one currency (none for coins: they need a wallet, §10).
function typical(currency) {
  if (!/^[A-Z]{3}$/.test(String(currency))) return null;
  const fixed = TYPICAL_FIXED[currency];
  return { payment: { percent: TYPICAL_PERCENT, fixed: fixed ? { [currency]: smallest(currency, fixed) } : {} } };
}

// One fee part: percent of the amount (rounded to the smallest unit) plus the fixed part.
const part = (amount, currency, f) => {
  if (!f) return 0;
  const pct = Math.max(0, Number(f.percent) || 0);
  const fixed = Math.max(0, Number((f.fixed || {})[currency]) || 0);
  return Math.round((amount * pct) / 100) + fixed;
};

// What a payment of `amount` leaves the author: the same sum as the reference host's feeFor().
function net(amount, currency, fees) {
  const platform = Math.min(amount, part(amount, currency, fees && fees.platform));
  const payment = Math.min(amount - platform, part(amount, currency, fees && fees.payment));
  return { gross: amount, fee: platform + payment, net: amount - platform - payment };
}

// The fee rate and fixed part together, for a sentence: { percent: 2.9, fixed: 30 }.
function rateOf(currency, fees) {
  const parts = ['platform', 'payment'].map((w) => (fees && fees[w]) || {});
  const percent = parts.reduce((n, f) => n + (Number(f.percent) || 0), 0);
  const fixed = parts.reduce((n, f) => n + (Number((f.fixed || {})[currency]) || 0), 0);
  return { percent: Math.round(percent * 100) / 100, fixed };
}

// Is this price too small to be worth a card payment? `fees` from the host, or null for typical ones.
// Returns null when there is nothing to say, else
//   { level: 'bad' | 'warn', gross, fee, net, kept (0..1), percent, fixed, typical, minimum, belowMinimum }
// 'bad': fees take everything, or the host won't take a payment this small. 'warn': fees take a quarter or more.
function check(amount, currency, hostFees) {
  if (!Number.isInteger(amount) || amount <= 0 || !/^[A-Z]{3}$/.test(String(currency))) return null;
  const usable = hostFees && (hostFees.payment || hostFees.platform || hostFees.minimum) ? hostFees : null;
  const fees = usable || typical(currency);
  const r = net(amount, currency, fees);
  const minimum = usable && usable.minimum && Number(usable.minimum[currency]) > 0 ? Number(usable.minimum[currency]) : null;
  const belowMinimum = Boolean(minimum && amount < minimum);
  const kept = r.net / amount;
  const level = belowMinimum || r.net <= 0 ? 'bad' : kept <= 0.75 ? 'warn' : null;
  if (!level) return null;
  return { level, ...r, kept, ...rateOf(currency, fees), typical: !usable, minimum, belowMinimum };
}

module.exports = { TYPICAL_PERCENT, TYPICAL_FIXED, typical, net, check, decimals };
