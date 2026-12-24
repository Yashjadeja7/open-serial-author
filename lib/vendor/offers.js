'use strict';
// Every way a reader can get a locked entry (spec/5-monetization.md §3, "Combining routes").
// Apps use this to show the choices on a locked chapter: "₹10 · 10 coins · in Privilege · free in 23h".

const KNOWN_TYPES = new Set(['subscription', 'pass', 'bundle', 'book', 'tip', 'wait']);
const KNOWN_PERIODS = new Set(['week', 'month', 'year']);

const scopeCovers = (offer, entry) => {
  if (offer.entries) return offer.entries.includes(entry.id);
  if (offer.volume) return entry.volume === offer.volume;
  return true; // no limit = the whole novel (or, for author offers, every verified novel), including future entries
};

// Does this offer unlock this entry? Unknown offer types or periods never unlock anything (spec V3).
function offerUnlocks(offer, entry) {
  if (entry.access !== 'locked') return false;
  if (!KNOWN_TYPES.has(offer.type) || offer.type === 'tip') return false;
  if (offer.type === 'subscription' && !KNOWN_PERIODS.has(offer.period)) return false;
  if (!scopeCovers(offer, entry)) return false;
  if (offer.type === 'subscription' || offer.type === 'pass') {
    if (offer.tier !== undefined && offer.tier < (entry.tier || 1)) return false;
  }
  return true;
}

// All the ways to get one entry. authorOffers: offers from a verified author profile (spec 5-monetization 2.4).
function unlockOptions(novel, entry, { authorOffers = [] } = {}) {
  if (entry.access !== 'locked') return [];
  const options = [];
  if (entry.price) options.push({ route: 'chapter', price: entry.price });
  for (const offer of novel.offers || []) {
    if (offerUnlocks(offer, entry)) options.push({ route: offer.type, offer });
  }
  for (const offer of authorOffers) {
    if (!offer.entries && !offer.volume && offerUnlocks(offer, entry)) options.push({ route: offer.type, offer, author: true });
  }
  if (entry.free_on) options.push({ route: 'free_on', date: entry.free_on });
  return options;
}

// Pick the price to show: reader's country + currency, then currency, then coins from their wallet, then the first real-money one.
function pickPrice(price, { currency, region, wallet } = {}) {
  if (!price || !price.length) return null;
  return (
    (currency && region && price.find((p) => p.currency === currency && p.region === region)) ||
    (currency && price.find((p) => p.currency === currency && !p.region)) ||
    (currency && price.find((p) => p.currency === currency)) ||
    (wallet && price.find((p) => p.currency === 'coins' && p.issuer === wallet)) ||
    price.find((p) => p.currency !== 'coins' && !p.region) ||
    price[0]
  );
}

// Is a sale price still running at time `now`?
const onSale = (p, now) => Boolean(p.was && p.until && Date.parse(p.until) > Date.parse(now));

// The amount to show at time `now`: when a sale is over, the usual price counts again (spec 5-monetization 4.4).
const amountNow = (p, now) => (p.was && p.until && !onSale(p, now) ? p.was : p.amount);

module.exports = { offerUnlocks, unlockOptions, pickPrice, onSale, amountNow, KNOWN_TYPES };
