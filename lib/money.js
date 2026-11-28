// Prices are stored as whole numbers in the smallest unit (paise, cents), as the spec asks
// (monetization 4.1). Authors type and see normal money ("99.00"). This file converts both ways.
// Works in Node (require) and in the browser (window.Money).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Money = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // How many digits after the point a currency uses (INR 2, JPY 0, KWD 3). Coins are whole.
  function decimals(currency) {
    if (currency === 'coins') return 0;
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    } catch {
      return 2;
    }
  }

  // "99.5" INR -> 9950. Returns null if the text isn't a plain positive amount.
  // Done with text, not floating point, so 0.29 never turns into 28.999999.
  function toSmallest(currency, text) {
    const d = decimals(currency);
    const s = String(text).trim().replace(/[\s,_]/g, '');
    const m = /^(\d+)(?:\.(\d*))?$/.exec(s);
    if (!m) return null;
    const frac = m[2] || '';
    if (frac.length > d && /[1-9]/.test(frac.slice(d))) return null; // more precision than the currency has
    const n = Number(m[1] + frac.slice(0, d).padEnd(d, '0'));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  // 9950 INR -> "99.50"
  function fromSmallest(currency, amount) {
    const d = decimals(currency);
    if (!d) return String(amount);
    const s = String(amount).padStart(d + 1, '0');
    return s.slice(0, -d) + '.' + s.slice(-d);
  }

  // A friendly label: "₹99.50", "$2.99", "10 coins".
  function label(p, locale) {
    if (!p) return '';
    if (p.currency === 'coins') return `${p.amount} coin${p.amount === 1 ? '' : 's'}`;
    try {
      const d = decimals(p.currency);
      return new Intl.NumberFormat(locale || 'en', { style: 'currency', currency: p.currency }).format(p.amount / 10 ** d);
    } catch {
      return `${fromSmallest(p.currency, p.amount)} ${p.currency}`;
    }
  }

  return { decimals, toSmallest, fromSmallest, label };
});
