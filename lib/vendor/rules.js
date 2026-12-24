'use strict';
// Checks for rules that JSON Schema can't express (they span several fields or files).
// Every problem has a stable `code` so tests and apps can rely on it. See spec/edge-cases.md.
const md = require('./serial-markdown');
const { hash } = require('./integrity');
const { unlockOptions } = require('./offers');

const T = (s) => Date.parse(s);
const problem = (level, code, message) => ({ level, code, message });
const MAIN_FILE_ENTRY_LIMIT = 500; // core 5.1

// Values each open field knows in 1.0. Others are allowed (later 1.x versions) but probably typos today.
const KNOWN = {
  kind: ['novel', 'book', 'articles', 'documents'],
  direction: ['ltr', 'rtl'],
  status: ['ongoing', 'completed', 'hiatus'],
  rating: ['all', 'teen', 'mature', 'adult'],
  role: ['author', 'translator', 'editor', 'illustrator', 'narrator'],
  rel: ['previous-edition', 'new-edition', 'prequel', 'sequel', 'spin-off', 'same-world', 'based-on'],
  linkType: ['website', 'newsletter', 'community', 'support', 'shop', 'social', 'wiki', 'other'],
  offerType: ['subscription', 'pass', 'bundle', 'book', 'tip', 'wait'],
  period: ['week', 'month', 'year'],
  includes: ['text', 'audio'],
  entryType: ['chapter', 'extra', 'notice'],
  access: ['free', 'locked'],
  position: ['before', 'after'],
  madeBy: ['human', 'ai-assisted', 'ai'],
  proofType: ['rfc3161', 'opentimestamps'],
};

function resolveUrl(link, base) {
  try { return new URL(link, base).href; } catch { return null; }
}
const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };

// What one author controls: their host, or on a shared host only their own folder (core 13.1.6).
// https://host.example/@rhea/fox/novel.json -> https://host.example/@rhea/
function homeOf(u) {
  try {
    const { origin, pathname } = new URL(u);
    const m = /^\/(?:@|%40)([^/]+)(?:\/|$)/i.exec(pathname);
    return m ? `${origin}/@${m[1].toLowerCase()}/` : `${origin}/`;
  } catch { return null; }
}

// Dated receipts (drafts D3): each names the exact file it is about.
function checkProof(proof, where, out, known) {
  for (const p of proof || []) {
    checkKnown(out, 'proofType', p.type, `${where} proof type`);
    if (known && !known.includes(p.of)) out.push(problem('warning', 'W_PROOF_OTHER_FILE', `${where}: a dated receipt is for a text that is neither this version nor the one before it`));
  }
}

// A price list: each currency (or coin wallet, or region) once; a sale price must be lower than the usual one.
function checkPrice(price, label, out) {
  if (!price) return;
  const keys = price.map((p) => [p.currency, p.issuer || '', p.region || ''].join('|'));
  if (new Set(keys).size !== keys.length) out.push(problem('error', 'E_DUP_CURRENCY', `${label} lists the same currency twice`));
  for (const p of price) if (p.was !== undefined && p.was <= p.amount) out.push(problem('warning', 'W_SALE_NOT_LOWER', `${label}: sale price ${p.amount} is not lower than the usual ${p.was}`));
}

function checkKnown(out, field, value, where) {
  if (value !== undefined && !KNOWN[field].includes(value)) out.push(problem('warning', 'W_UNKNOWN_VALUE', `${where}: "${value}" is not a 1.0 value (typo, or from a later version)`));
}

function checkOffers(offers, label, out, { ids, volumes } = {}) {
  const seen = new Set();
  for (const o of offers || []) {
    if (seen.has(o.id)) out.push(problem('error', 'E_DUP_OFFER', `${label}: offer id "${o.id}" is used twice`));
    seen.add(o.id);
    checkKnown(out, 'offerType', o.type, `Offer "${o.id}" type`);
    checkKnown(out, 'period', o.period, `Offer "${o.id}" period`);
    for (const i of o.includes || []) checkKnown(out, 'includes', i, `Offer "${o.id}" includes`);
    if (ids) for (const id of o.entries || []) if (!ids.has(id)) out.push(problem('error', 'E_UNKNOWN_OFFER_ENTRY', `Offer "${o.id}" includes unknown entry "${id}"`));
    if (volumes && o.volume && !volumes.has(o.volume)) out.push(problem('error', 'E_UNKNOWN_OFFER_VOLUME', `Offer "${o.id}" uses unknown volume "${o.volume}"`));
    checkPrice(o.price, `Offer "${o.id}"`, out);
  }
  return seen;
}

// novel: parsed novel file. opts.archives: Map(absolute url -> parsed archive) that could be loaded.
// opts.texts: Map(absolute url -> chapter text). opts.now: ISO time, for "scheduled" checks.
function checkNovel(novel, opts = {}) {
  const out = [];
  const archives = opts.archives || new Map();
  const texts = opts.texts || new Map();
  const base = novel.self;
  const all = [...novel.entries.map((e) => ({ e, file: 'main', base }))];
  const isPrivate = novel.private === true;

  checkKnown(out, 'kind', novel.kind, 'kind');
  checkKnown(out, 'direction', novel.direction, 'direction');
  checkKnown(out, 'status', novel.status, 'status');
  checkKnown(out, 'rating', novel.rating, 'rating');
  if (!isPrivate && !novel.gone && novel.rating === undefined && novel.entries.length) out.push(problem('warning', 'W_NO_RATING', 'No age rating. Many apps and lists hide novels without one: add "rating", for example "all" or "teen"'));
  for (const a of novel.authors || []) checkKnown(out, 'role', a.role, `Author "${a.name}" role`);
  for (const r of novel.related || []) checkKnown(out, 'rel', r.rel, 'related rel');
  for (const l of novel.links || []) checkKnown(out, 'linkType', l.type, `Link "${l.title}" type`);

  if (novel.review_replies) {
    const repliesAt = resolveUrl(novel.review_replies, novel.self);
    if (homeOf(repliesAt) !== homeOf(novel.self)) out.push(problem('error', 'E_REPLIES_ORIGIN', 'Author replies to reviews must be on the novel\x27s own host, so only the author can publish them'));
  }
  if (novel.moved_to && novel.moved_to === novel.self) out.push(problem('error', 'E_MOVED_TO_SELF', 'moved_to points at this same file'));
  if (isPrivate && novel.public === novel.self) out.push(problem('error', 'E_PUBLIC_IS_SELF', 'A private copy must live at a different address from the public copy'));
  for (const tr of novel.translations || []) if (tr.url === novel.self) out.push(problem('error', 'E_TRANSLATION_SELF', 'A translation points at this same file'));
  if (novel.translations && novel.language && novel.translations.some((tr) => tr.language === novel.language)) out.push(problem('warning', 'W_TRANSLATION_SAME_LANGUAGE', 'A translation has the same language as the novel'));
  for (const r of novel.related || []) if (r.url === novel.self) out.push(problem('error', 'E_RELATED_SELF', 'A related novel points at this same file'));
  for (const f of ['text', 'cover', 'translation']) checkKnown(out, 'madeBy', novel.made && novel.made[f], `made.${f}`);
  if (novel.connect && novel.connect.manage && originOf(novel.connect.manage) !== originOf(novel.connect.page)) {
    out.push(problem('error', 'E_MANAGE_HOST', `connect.manage is on ${originOf(novel.connect.manage)}, not on the host readers pay at (${originOf(novel.connect.page)})`));
  }
  // A link to a bundle made from its fingerprint can't be inside that bundle (drafts D7).
  for (const link of (novel.copies && novel.copies.p2p) || []) {
    if (!link.startsWith('ipns://')) out.push(problem('warning', 'W_P2P_FIXED', `copies.p2p has a link that names one exact bundle (${link.slice(0, 20)}…). That bundle can't hold this file, only an older one. Use an address that can change (ipns://), or share the link elsewhere`));
  }
  checkProof(novel.proof, 'Novel', out);

  for (const a of novel.archives || []) {
    const url = resolveUrl(a.url, base);
    const data = archives.get(url);
    if (!data) { if (opts.requireArchives) out.push(problem('error', 'E_ARCHIVE_MISSING', `Archive ${a.url} could not be loaded`)); continue; }
    const expectNovel = isPrivate ? novel.public : novel.self;
    if (data.novel !== expectNovel) out.push(problem('error', 'E_ARCHIVE_NOVEL', `Archive ${a.url} says it belongs to ${data.novel}`));
    if (data.entries.length !== a.count) out.push(problem('error', 'E_ARCHIVE_COUNT', `Archive ${a.url} has ${data.entries.length} entries but the novel file says ${a.count}`));
    const nums = data.entries.filter((e) => typeof e.number === 'number').map((e) => e.number);
    if (nums.length && (Math.min(...nums) !== a.from || Math.max(...nums) !== a.to)) {
      out.push(problem('error', 'E_ARCHIVE_RANGE', `Archive ${a.url} holds numbers ${Math.min(...nums)}-${Math.max(...nums)}, not ${a.from}-${a.to}`));
    }
    for (const e of data.entries) all.push({ e, file: a.url, base: url });
  }
  const sumCounts = novel.entries.length + (novel.archives || []).reduce((s, a) => s + a.count, 0);
  if (novel.total_entries !== undefined && novel.total_entries !== sumCounts) out.push(problem('error', 'E_TOTAL_ENTRIES', `total_entries is ${novel.total_entries} but the files hold ${sumCounts}`));
  if (novel.entries.length > MAIN_FILE_ENTRY_LIMIT) out.push(problem('warning', 'W_MAIN_TOO_BIG', `Main file has ${novel.entries.length} entries; move older ones into archives`));

  // total_chapters counts chapters and extras only; checkable only when every archive could be loaded.
  const allArchivesLoaded = (novel.archives || []).every((a) => archives.has(resolveUrl(a.url, base)));
  if (novel.total_chapters !== undefined && allArchivesLoaded) {
    const chapters = all.filter(({ e }) => e.type !== 'notice').length;
    if (chapters !== novel.total_chapters) out.push(problem('error', 'E_TOTAL_CHAPTERS', `total_chapters is ${novel.total_chapters} but the files hold ${chapters} chapters and extras`));
  }

  const ids = new Map();
  const numbers = new Map();
  const volumes = new Set((novel.volumes || []).map((v) => v.id));
  for (const { e, file, base: b } of all) {
    if (ids.has(e.id)) out.push(problem('error', 'E_DUP_ID', `Entry id "${e.id}" appears in ${ids.get(e.id)} and ${file}`));
    ids.set(e.id, file);
    checkKnown(out, 'entryType', e.type, `Entry "${e.id}" type`);
    checkKnown(out, 'access', e.access, `Entry "${e.id}" access`);
    if (e.type !== 'notice' && typeof e.number === 'number') {
      if (numbers.has(e.number)) out.push(problem('warning', 'W_DUP_NUMBER', `Entries "${numbers.get(e.number)}" and "${e.id}" share number ${e.number}`));
      numbers.set(e.number, e.id);
    }
    if (e.volume && !isPrivate && !volumes.has(e.volume)) out.push(problem('error', 'E_UNKNOWN_VOLUME', `Entry "${e.id}" uses unknown volume "${e.volume}"`));
    if (e.free_on && T(e.free_on) <= T(e.published)) out.push(problem('warning', 'W_FREE_ON_BEFORE_PUBLISHED', `Entry "${e.id}" becomes free before it is published`));
    if (e.updated && T(e.updated) < T(e.published)) out.push(problem('warning', 'W_UPDATED_BEFORE_PUBLISHED', `Entry "${e.id}" was updated before it was published`));
    if (e.revision && e.revision.number > 1 && !e.updated) out.push(problem('warning', 'W_REVISION_NO_DATE', `Entry "${e.id}" is revision ${e.revision.number} but has no "updated" date`));
    checkPrice(e.price, `Entry "${e.id}"`, out);
    checkProof(e.proof, `Entry "${e.id}"`, out, e.content_hash ? [e.content_hash, e.revision && e.revision.previous_hash].filter(Boolean) : null);
    if (e.tier && e.access !== 'locked') out.push(problem('warning', 'W_TIER_ON_FREE', `Entry "${e.id}" has a tier but is free`));
    if (!isPrivate && opts.now && T(e.published) > T(opts.now) && e.content) {
      out.push(problem('error', 'E_SCHEDULED_LEAK', `Entry "${e.id}" is scheduled for ${e.published} but its text is already public`));
    }
    const audios = [e.extras && e.extras.narration, ...((e.extras && e.extras.voice_notes) || [])].filter(Boolean);
    for (const a of audios) {
      if (!isPrivate && a.access === 'locked' && a.url) out.push(problem('error', 'E_LOCKED_AUDIO_PUBLIC', `Entry "${e.id}": paid audio must not have a link in the public file`));
    }
    for (const v of (e.extras && e.extras.voice_notes) || []) checkKnown(out, 'position', v.position, `Entry "${e.id}" voice note position`);
    for (const n of (e.extras && e.extras.notes) || []) {
      checkKnown(out, 'position', n.position, `Entry "${e.id}" note position`);
      const ctx = { unmatched: [] };
      md.parseNote(n.text, ctx);
      for (const u of ctx.unmatched) out.push(problem('warning', 'W_NOTE_MARKUP', `Note on "${e.id}": unmatched marker "${u}"`));
    }
    const textUrl = e.content && resolveUrl(e.content, b);
    const text = textUrl && texts.get(textUrl);
    if (text !== undefined && text !== null) {
      if (e.content_hash && hash(Buffer.from(text, 'utf8')) !== e.content_hash) out.push(problem('error', 'E_HASH_MISMATCH', `Entry "${e.id}" text does not match its content_hash (changed or corrupted copy)`));
      const { scenes } = md.stats(text);
      for (const m of (e.extras && e.extras.moods) || []) {
        if (m.scene && m.scene > scenes) out.push(problem('error', 'E_MOOD_SCENE', `Entry "${e.id}" has a mood for scene ${m.scene} but only ${scenes} scene(s)`));
      }
      for (const p of md.lint(text)) out.push(problem(p.level, p.level === 'error' ? 'E_TEXT' : 'W_TEXT', `Entry "${e.id}" line ${p.line}: ${p.message}`));
      if (Buffer.byteLength(text, 'utf8') > 1024 * 1024) out.push(problem('warning', 'W_TEXT_TOO_BIG', `Entry "${e.id}" text is over 1 MB; split it into more chapters`));
    }
  }

  // The seal covers a free chapter only through its fingerprint (permanence 4.7).
  if (opts.signed && !isPrivate) {
    const bare = all.filter(({ e }) => e.access === 'free' && e.content && !e.content_hash).map(({ e }) => `"${e.id}"`);
    if (bare.length) out.push(problem('error', 'E_SIGNED_NO_HASH', `The seal doesn't cover ${bare.slice(0, 5).join(', ')}${bare.length > 5 ? ` and ${bare.length - 5} more` : ''}: a sealed novel needs a content_hash for every free text`));
    for (const a of novel.archives || []) if (!a.hash) out.push(problem('error', 'E_SIGNED_NO_HASH', `The seal doesn't cover archive ${a.url}: it needs a hash`));
  }

  checkUpcoming(novel, ids, out);

  const offerIds = checkOffers(novel.offers, 'Novel', out, { ids, volumes });
  const sub = novel.reader && novel.reader.subscription;
  if (sub && opts.publicOfferIds && !opts.publicOfferIds.has(sub.offer)) out.push(problem('error', 'E_UNKNOWN_SUBSCRIPTION_OFFER', `Reader subscription uses unknown offer "${sub.offer}"`));

  if (!isPrivate) {
    const elsewhere = (e) => typeof e.page === 'string'; // its text is on the author's own website (monetization 2.3)
    const lockedExists = all.some(({ e }) => e.access === 'locked' && (!elsewhere(e) || e.price));
    if ((lockedExists || (novel.offers || []).length) && !novel.connect) out.push(problem('error', 'E_NO_CONNECT', 'Locked entries or offers need "connect" (the host\'s sign-in and unlock addresses)'));
    if (novel.comments && novel.comments.api && !novel.connect) out.push(problem('warning', 'W_COMMENTS_NO_CONNECT', 'Readers can read comments but not post them without "connect"'));
    // Every locked entry needs at least one way to get it (its own price, or an offer that covers it).
    for (const { e } of all) {
      if (e.access !== 'locked') continue;
      const ways = unlockOptions(novel, e, { authorOffers: opts.authorOffers }).filter((o) => o.route !== 'free_on');
      if (!ways.length && !elsewhere(e)) out.push(problem('error', 'E_LOCKED_UNREACHABLE', `Locked entry "${e.id}" has no price, no offer that unlocks it, and no page where it can be read`));
    }
  }

  return { problems: out, ids: new Set(ids.keys()), offerIds };
}

// Promised chapters (core §3.7): soonest first, not out yet when the file was made, and with ids nobody has used.
function checkUpcoming(novel, ids, out) {
  const seen = new Set();
  let last = -Infinity;
  for (const u of novel.upcoming || []) {
    const name = u.title ? `"${u.title}"` : u.id ? `"${u.id}"` : `the one planned for ${u.published}`;
    checkKnown(out, 'entryType', u.type, `Upcoming ${name} type`);
    checkKnown(out, 'access', u.access, `Upcoming ${name} access`);
    if (u.id && seen.has(u.id)) out.push(problem('error', 'E_DUP_ID', `Upcoming ${name}: id "${u.id}" is promised twice`));
    seen.add(u.id);
    if (u.id && ids.has(u.id)) out.push(problem('warning', 'W_UPCOMING_OUT', `Upcoming ${name} is already out: take it off the list`));
    else if (novel.updated && T(u.published) <= T(novel.updated)) out.push(problem('warning', 'W_UPCOMING_OUT', `Upcoming ${name} was planned for ${u.published}, before this file was last changed`));
    if (T(u.published) < last) out.push(problem('warning', 'W_UPCOMING_ORDER', `Upcoming ${name} should come before a later one: soonest first`));
    last = Math.max(last, T(u.published));
  }
}

// opts.novel, opts.now: the public novel file and the time, to catch terms that give a later chapter away.
function checkGlossary(glossary, entryIds, { novel, now } = {}) {
  const out = [];
  const seen = new Set();
  const all = new Set(glossary.terms.map((t) => t.id));
  const later = new Set([
    ...((novel && novel.upcoming) || []).map((u) => u.id).filter((id) => id && !entryIds.has(id)),
    ...((novel && novel.entries) || []).filter((e) => now && T(e.published) > T(now)).map((e) => e.id),
  ]);
  for (const t of glossary.terms) {
    if (t.first_appears && later.has(t.first_appears)) out.push(problem('warning', 'W_GLOSSARY_EARLY', `Glossary "${t.id}" first appears in "${t.first_appears}", which isn't out yet. Everyone can read this file, so leave the term out until then`));
    for (const r of t.related || []) if (!all.has(r)) out.push(problem('warning', 'W_GLOSSARY_RELATED', `Glossary "${t.id}" is related to "${r}", which isn't in the glossary (a typo, or a term that isn't out yet and is given away by its id)`));
  }
  for (const t of glossary.terms) {
    if (seen.has(t.id)) out.push(problem('error', 'E_DUP_TERM', `Glossary id "${t.id}" is used twice`));
    seen.add(t.id);
    if (t.first_appears && !entryIds.has(t.first_appears) && !later.has(t.first_appears)) out.push(problem('error', 'E_GLOSSARY_ENTRY', `Glossary "${t.id}" points at unknown entry "${t.first_appears}"`));
  }
  return out;
}

// A private copy is an overlay on the public copy: it adds content links (and drafts) for one reader.
// Its address must be on the same host as the public copy, or a fake "personal link" could hijack a novel.
// Entries not in the public copy are allowed only as drafts, or as owned entries the author removed
// (marked "removed", monetization 6.9).
function checkPrivateCopy(pub, pubIds, priv, privEntries) {
  const out = [];
  if (priv.public !== pub.self) out.push(problem('error', 'E_PRIVATE_PUBLIC_MISMATCH', `Private copy says its public copy is ${priv.public}, not ${pub.self}`));
  if (homeOf(priv.self) !== homeOf(pub.self)) out.push(problem('error', 'E_PRIVATE_ORIGIN', `Private copy (${homeOf(priv.self)}) is not on the same host as the public copy (${homeOf(pub.self)})`));
  for (const e of privEntries) if (!pubIds.has(e.id) && e.draft !== true && e.removed !== true) out.push(problem('error', 'E_PRIVATE_UNKNOWN_ENTRY', `Private copy has entry "${e.id}", which is not in the public copy and is neither a draft nor marked "removed"`));
  const sub = priv.reader && priv.reader.subscription;
  if (sub && !(pub.offers || []).some((o) => o.id === sub.offer)) out.push(problem('error', 'E_UNKNOWN_SUBSCRIPTION_OFFER', `Reader subscription uses offer "${sub.offer}", which the public copy doesn't list`));
  for (const f of ['connect', 'offers', 'comments', 'authors', 'unlock', 'campaigns', 'upcoming', 'schedule', 'ai', 'made']) {
    if (priv[f] !== undefined) out.push(problem('warning', 'W_PRIVATE_IGNORED_FIELD', `Private copy has "${f}"; apps take it from the public copy only`));
  }
  return out;
}

// An author profile and a novel prove each other only if they point at each other.
function checkAuthorLinks(author, novelsByUrl) {
  const out = [];
  const verified = [];
  for (const url of author.novels) {
    const n = novelsByUrl.get(url);
    if (!n) continue;
    if ((n.authors || []).some((a) => a.profile === author.self)) verified.push(url);
    else out.push(problem('warning', 'W_NOVEL_NOT_CLAIMING', `${url} does not list this author profile, so it can't be shown as verified`));
  }
  for (const s of author.series || []) {
    for (const url of s.novels) if (!author.novels.includes(url)) out.push(problem('error', 'E_SERIES_NOVEL_NOT_LISTED', `Series "${s.id}" includes ${url}, which is not in "novels"`));
  }
  if (new Set(author.novels).size !== author.novels.length) out.push(problem('error', 'E_DUP_NOVEL', 'The same novel is listed twice'));
  checkOffers(author.offers, 'Author', out);
  for (const o of author.offers || []) if (o.entries || o.volume) out.push(problem('error', 'E_AUTHOR_OFFER_SCOPE', `Author offer "${o.id}" can't be limited to entries or a volume`));
  if ((author.offers || []).length && !author.connect) out.push(problem('error', 'E_NO_CONNECT', 'Author offers need "connect"'));
  // The connect flow names offers by id alone, so an author-wide offer sharing an id with a novel's offer
  // can't be asked for in that novel (the novel's own offer wins, monetization 2.4.1).
  for (const o of author.offers || []) {
    for (const url of verified) {
      if ((novelsByUrl.get(url).offers || []).some((x) => x.id === o.id)) out.push(problem('warning', 'W_AUTHOR_OFFER_ID_CLASH', `Author offer "${o.id}" has the same id as an offer of ${url}; in that novel, the novel's own offer wins`));
    }
  }
  return { problems: out, verified };
}

// Popularity totals (community §4): consistent, and never revealing a single reader.
function checkStats(stats) {
  const out = [];
  const windows = ['7d', '30d'];
  for (const field of ['chapters_read', 'reading_minutes']) {
    for (const w of windows) {
      if (stats[field] && stats[field][w] !== undefined && !(stats.readers && stats.readers[w] !== undefined)) {
        out.push(problem('error', 'E_STATS_UNPROTECTED', `${field}.${w} is shown but readers.${w} isn't: with too few readers it could describe one person`));
      }
    }
  }
  for (const field of ['new_followers', 'readers', 'chapters_read', 'reading_minutes']) {
    const v = stats[field];
    if (v && v['7d'] !== undefined && v['30d'] !== undefined && v['7d'] > v['30d']) out.push(problem('error', 'E_STATS_WINDOW', `${field}: last 7 days (${v['7d']}) is more than last 30 days (${v['30d']})`));
  }
  if (stats.caught_up !== undefined && stats.followers !== undefined && stats.caught_up > stats.followers) out.push(problem('warning', 'W_STATS_CAUGHT_UP', 'More readers are caught up than follow the novel'));
  const r = stats.ratings;
  if (r && r.histogram) {
    const counts = [1, 2, 3, 4, 5].map((s) => r.histogram[String(s)] || 0);
    const total = counts.reduce((a, b) => a + b, 0);
    if (total !== r.count) out.push(problem('error', 'E_STATS_HISTOGRAM', `Star breakdown adds up to ${total}, not ${r.count}`));
    else if (total && Math.abs(counts.reduce((a, c, i) => a + c * (i + 1), 0) / total - r.average) > 0.05) out.push(problem('error', 'E_STATS_AVERAGE', 'Average rating doesn\'t match the star breakdown'));
  }
  if (r && r.verified_count !== undefined && r.verified_count > r.count) out.push(problem('error', 'E_STATS_VERIFIED', 'More verified reviews than reviews'));
  return out;
}

// An account provider's addresses must all be on its own site (readers 6.2), so tokens never travel elsewhere.
function checkProvider(provider) {
  const out = [];
  const home = originOf(provider.issuer);
  for (const f of ['library', 'reviews', 'stats', 'desk', 'publish']) {
    if (provider[f] && originOf(provider[f]) !== home) out.push(problem('error', 'E_PROVIDER_ORIGIN', `"${f}" is on ${originOf(provider[f])}, not the provider's own site ${home}`));
  }
  return out;
}

function checkLibrary(lib) {
  const out = [];
  const seen = new Set();
  for (const f of lib.follows) {
    for (const key of [f.novel, ...(f.previous || [])]) {
      if (seen.has(key)) out.push(problem('error', 'E_DUP_FOLLOW', `${key} is followed twice`));
      seen.add(key);
    }
  }
  const lists = (lib.catalogs || []).map((c) => c.url);
  if (new Set(lists).size !== lists.length) out.push(problem('error', 'E_DUP_CATALOG', 'The same catalog is listed twice'));
  return out;
}

// An author's site before it goes online (publishing §5): versions in order, and only files that can be shown.
const SITE_TYPES = new Set('html json sig md txt css xml svg png jpg jpeg webp gif avif mp3 m4a ogg opus woff2 zip epub torrent'.split(' '));
function checkSite(site, { now } = {}) {
  const out = [];
  let last = now ? T(now) : -Infinity;
  site.versions.forEach((v, i) => {
    if (i > 0) {
      if (T(v.from) <= last) out.push(problem('error', 'E_SITE_ORDER', `Version ${i} (from ${v.from}) must be later than ${i === 1 ? 'now' : 'the one before it'}`));
      last = Math.max(last, T(v.from));
    }
    for (const path of Object.keys(v.files)) {
      if (path.split('/').some((p) => p.startsWith('.'))) out.push(problem('error', 'E_SITE_FILE', `Version ${i}: "${path}" starts with a dot, so it's probably not meant to be public`));
      else if (!SITE_TYPES.has((/\.([a-z0-9]+)$/i.exec(path) || [])[1]?.toLowerCase())) out.push(problem('error', 'E_SITE_FILE', `Version ${i}: "${path}" is not a kind of file readers need`));
    }
  });
  return out;
}

// One period of an author's numbers (community §7): nothing that could be about one person, and shares
// that anyone can work out again from the numbers next to them.
const PEOPLE = new Set(['active', 'new', 'returning', 'back', 'follows', 'unfollows', 'starts', 'finishes', 'saw_offer', 'highlights']);
const FINAL_AFTER_DAYS = 8;
const pct = (a, b) => Math.min(100, Math.round((100 * a) / b));
function periodOf(unit, name) {
  const day = (d) => new Date(d).toISOString().slice(0, 10);
  const m = /^(\d{4})-(W?)(\d{2})$/.exec(name);
  if (!m) return null;
  if (unit === 'month' && !m[2]) return { from: day(Date.UTC(+m[1], +m[3] - 1, 1)), to: day(Date.UTC(+m[1], +m[3], 0)) };
  if (unit === 'week' && m[2]) {
    const jan4 = Date.UTC(+m[1], 0, 4); // always in the ISO year's first week
    const monday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86400000 + (+m[3] - 1) * 7 * 86400000;
    return { from: day(monday), to: day(monday + 6 * 86400000) };
  }
  return null;
}
function checkAnalytics(a) {
  const out = [];
  const wrong = (code, message) => out.push(problem('error', code, message));
  const { unit, name, from, to, final } = a.period;
  if (unit === 'week' || unit === 'month') {
    const p = periodOf(unit, name);
    if (!p || p.from !== from || p.to !== to) wrong('E_ANALYTICS_PERIOD', `The ${unit} ${name} runs from ${p ? `${p.from} to ${p.to}` : '(not a ' + unit + ')'}, not from ${from} to ${to}`);
  } else if (unit === 'all' && name !== 'all') wrong('E_ANALYTICS_PERIOD', 'A file for the whole time is named "all"');
  if (unit === 'all') { // it grows by a week every Monday, so it's never the last word
    if (final) wrong('E_ANALYTICS_FINAL', 'A file for the whole time is never final: next week there is a new one');
    if (new Date(T(to)).getUTCDay() !== 0 || T(to) + 86400000 > T(a.generated)) wrong('E_ANALYTICS_PERIOD', `"all" goes up to the last Sunday before the file was made, not to ${to}`);
  }
  if (T(to) < T(from)) wrong('E_ANALYTICS_PERIOD', 'The period ends before it begins');
  if (final && T(a.generated) < T(to) + (FINAL_AFTER_DAYS + 1) * 86400000) wrong('E_ANALYTICS_FINAL', `Late reports can arrive until ${FINAL_AFTER_DAYS} days after the period closes, so it can't be final yet`);

  // Counts of readers: rounded, never below the threshold, and never both given and called too few.
  const people = (o, where, extra = []) => {
    if (!o) return;
    for (const k of [...PEOPLE, ...extra]) {
      const v = o[k];
      if (typeof v !== 'number') continue;
      if (v < a.threshold) wrong('E_ANALYTICS_FEW', `${where}: ${k} is ${v}, under the threshold of ${a.threshold}: leave it out and name it in "few"`);
      if (v % a.rounded_to) wrong('E_ANALYTICS_ROUNDING', `${where}: ${k} is ${v}, not a multiple of ${a.rounded_to}`);
    }
    for (const k of o.few || []) if (o[k] !== undefined || (o.within && o.within[k] !== undefined) || (o.reached && o.reached[k] !== undefined)) wrong('E_ANALYTICS_FEW', `${where}: ${k} is given and also called too few to show`);
  };
  const share = (o, k, part, whole, where) => {
    if (o[k] === undefined) return;
    if (part === undefined || !whole) return wrong('E_ANALYTICS_SHARE', `${where}: ${k} is given without the numbers it comes from`);
    if (o[k] !== pct(part, whole)) wrong('E_ANALYTICS_SHARE', `${where}: ${k} is ${o[k]}%, but ${part} of ${whole} is ${pct(part, whole)}%`);
  };

  const r = a.readers || {};
  people(r, 'Readers');
  (r.weeks || []).forEach((w, i) => {
    people(w, w.week);
    if (i > 0) share(w, 'came_back', w.returning, r.weeks[i - 1].active, w.week);
  });
  for (const x of r.arrivals || []) people(x, `Arrivals by ${x.via}`);
  const ch = a.chapters || [];
  ch.forEach((c, i) => {
    people(c, `Chapter "${c.entry}"`);
    for (const k of Object.keys(c.reached || {})) if (c.reached[k] % a.rounded_to || c.reached[k] < a.threshold) wrong('E_ANALYTICS_ROUNDING', `Chapter "${c.entry}": reached ${k} is ${c.reached[k]}`);
    share(c, 'finished', c.finishes, c.starts, `Chapter "${c.entry}"`);
    if (unit !== 'all' && (c.kept !== undefined || c.went_on !== undefined)) wrong('E_ANALYTICS_SHARE', `Chapter "${c.entry}": kept and went_on only make sense over the whole time, because old readers all start the new chapter`);
    else {
      share(c, 'kept', c.starts, ch[0].starts, `Chapter "${c.entry}"`);
      share(c, 'went_on', ch[i + 1] && ch[i + 1].starts, c.finishes, `Chapter "${c.entry}"`);
    }
  });
  for (const x of a.releases || []) {
    people(x, `Release "${x.entry}"`);
    let before = 0;
    for (const w of ['PT1H', 'P1D', 'P3D', 'P7D', 'P30D']) {
      const v = x.within && x.within[w];
      if (v === undefined) continue;
      if (v % a.rounded_to || v < a.threshold) wrong('E_ANALYTICS_ROUNDING', `Release "${x.entry}": within ${w} is ${v}`);
      if (v < before) wrong('E_ANALYTICS_SHARE', `Release "${x.entry}": fewer readers within ${w} than within a shorter time`);
      before = v;
    }
  }
  for (const u of a.unlocks || []) { people(u, `Unlocks of "${u.entry}"`, ['bought']); share(u, 'bought_share', u.bought, u.opened_unlock, `Unlocks of "${u.entry}"`); }
  for (const c of a.campaigns || []) people(c, `Link "${c.campaign}"`, ['sales']);
  for (const p of a.paragraphs || []) people(p, `Paragraph ${p.paragraph} of "${p.entry}"`);

  const currencies = (a.money || []).map((m) => m.currency);
  if (new Set(currencies).size !== currencies.length) wrong('E_ANALYTICS_MONEY', 'A currency is listed twice');
  for (const m of a.money || []) {
    if (m.gross - m.fees !== m.net) wrong('E_ANALYTICS_MONEY', `${m.currency}: ${m.gross} taken less ${m.fees} in fees is ${m.gross - m.fees}, not ${m.net}`);
    for (const k of ['sales', 'net', 'gross']) {
      if (!m.by || m.by.some((b) => b[k] === undefined)) continue;
      const sum = m.by.reduce((s, b) => s + b[k], 0);
      if (sum !== m[k]) wrong('E_ANALYTICS_MONEY', `${m.currency}: ${k} by chapter and offer add up to ${sum}, not ${m[k]}`);
    }
  }
  return out;
}

module.exports = { checkNovel, checkGlossary, checkPrivateCopy, checkAuthorLinks, checkLibrary, checkStats, checkProvider, checkSite, checkAnalytics, periodOf, homeOf, resolveUrl, MAIN_FILE_ENTRY_LIMIT, KNOWN };
