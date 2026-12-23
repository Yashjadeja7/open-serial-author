'use strict';
// What others may do with a story, asked in plain questions, and the letter for when someone copies it
// anyway. No requires: the page uses it too (window.Rights).
//
// The questions choose one of the licences the format knows (identity 4.2). Its name only shows in small print.

const LICENSES = {
  'all-rights-reserved': { line: 'All rights reserved.', readers: 'Please ask the author before copying, translating or selling this story.' },
  'CC-BY-4.0': { name: 'CC BY 4.0', line: 'Licensed CC BY 4.0.', readers: 'Share it, change it, even sell it. Just say who wrote it.' },
  'CC-BY-SA-4.0': { name: 'CC BY-SA 4.0', line: 'Licensed CC BY-SA 4.0.', readers: 'Share it, change it, even sell it. Say who wrote it, and share your version the same way.' },
  'CC-BY-ND-4.0': { name: 'CC BY-ND 4.0', line: 'Licensed CC BY-ND 4.0.', readers: 'Share it or sell it, unchanged, with the author’s name.' },
  'CC-BY-NC-4.0': { name: 'CC BY-NC 4.0', line: 'Licensed CC BY-NC 4.0.', readers: 'Share it and change it, with the author’s name. Not for money.' },
  'CC-BY-NC-SA-4.0': { name: 'CC BY-NC-SA 4.0', line: 'Licensed CC BY-NC-SA 4.0.', readers: 'Share it and change it, with the author’s name, and share your version the same way. Not for money.' },
  'CC-BY-NC-ND-4.0': { name: 'CC BY-NC-ND 4.0', line: 'Licensed CC BY-NC-ND 4.0.', readers: 'Share it as it is, with the author’s name. Not for money.' },
  'CC0-1.0': { name: 'CC0', line: 'Dedicated to the public domain (CC0 1.0).', readers: 'Free for anyone, for anything.' },
  custom: { line: '', readers: 'The author has their own terms.' },
};

// { ask: 'yes'|'no'|'own', credit, money, change: 'yes'|'same'|'no' } <-> a licence id
function idFor(a) {
  if (a.ask === 'own') return 'custom';
  if (a.ask !== 'no') return 'all-rights-reserved';
  if (!a.credit) return 'CC0-1.0';
  return `CC-BY${a.money ? '' : '-NC'}${a.change === 'no' ? '-ND' : a.change === 'same' ? '-SA' : ''}-4.0`;
}
function answersFor(id) {
  if (id === 'custom') return { ask: 'own', credit: true, money: false, change: 'no' };
  if (id === 'CC0-1.0') return { ask: 'no', credit: false, money: true, change: 'yes' };
  if (/^CC-BY/.test(id || '')) return { ask: 'no', credit: true, money: !/-NC/.test(id), change: /-ND/.test(id) ? 'no' : /-SA/.test(id) ? 'same' : 'yes' };
  return { ask: 'yes', credit: true, money: false, change: 'no' };
}

// "© 2026 Rhea Castell. All rights reserved."
const rightsLine = (id, year, who) => `© ${year} ${who}.${LICENSES[id] && LICENSES[id].line ? ` ${LICENSES[id].line}` : ''}`;
// Did the author write their own words, or is this one of ours?
const isOurLine = (text) => !String(text || '').trim() || Object.values(LICENSES).some((l) => l.line && new RegExp(`^© \\d{4} .*\\. ${l.line.replace(/[.()]/g, '\\$&')}$`).test(String(text).trim()));

// ---------- the letter ----------
// Everything a US notice needs (17 USC 512(c)(3), numbered as there), and what Article 16 of the EU's Digital
// Services Act asks for. The author's legal name, address, phone and signature are never filled in or kept.
const gap = (v, label) => (String(v || '').trim() ? String(v).trim() : `[${label}]`);
function letter(d = {}) {
  const links = (d.links || []).filter(Boolean);
  const list = (xs, empty) => (xs.length ? xs : [empty]).map((x) => `  ${x}`).join('\n');
  return `Subject: Copyright takedown notice: "${gap(d.title, 'title of your story')}"

To the copyright agent,

I am writing about a copy of my work on your service. Please remove it or block access to it. This is a notice under 17 U.S.C. 512(c)(3) and, where it applies, Article 16 of Regulation (EU) 2022/2065.

THE WORK THAT WAS COPIED (ii)
  Title: ${gap(d.title, 'title')}
  Author: ${gap(d.author, 'pen name')}
  Original address: ${gap(d.address, 'web address of your story')}
  First published: ${gap(d.first, 'date')}
  What was copied: ${gap(d.what, 'all of it / chapters 1 to 14 / the text of chapter 3')}${d.registration ? `\n  Registration: ${d.registration}` : ''}

WHERE THE COPY IS (iii)
${list(links, '[a link to each copied chapter, one per line]')}

WHY IT IS INFRINGING
  I wrote this work and own the copyright. The pages above contain my text without my permission. ${gap(d.why, 'one or two sentences on what matches, for example: "Chapter 1 is word for word the same, with the names changed."')}

HOW TO REACH ME (iv)
  Name: ${gap(d.name, 'your name, or the person sending this for you')}
  Address: ${gap(d.postal, 'postal address')}
  Phone: ${gap(d.phone, 'phone')}
  Email: ${gap(d.email, 'email')}

STATEMENTS
  (v) I have a good faith belief that use of the material described above is not authorised by the copyright owner, its agent, or the law.
  (vi) The information in this notice is accurate and complete, and under penalty of perjury, I am the owner, or am authorised to act on behalf of the owner, of an exclusive right that is allegedly infringed.

SIGNATURE (i)
  /s/ ${gap(d.signed, 'type your full legal name')}
  ${gap(d.date, 'date')}
${d.publicKey ? `\nExtra details, if useful: the original files are signed. Public key ${d.publicKey}${d.profile ? `, published at ${d.profile}` : ''}.\n` : ''}`;
}

// Where to send it. `check` marks addresses that come from guides rather than the company's own page.
const CONTACTS = [
  { where: 'Wattpad', email: 'copyright@wattpad.com', url: 'https://support.wattpad.com/hc/en-us/articles/10375920731540-How-to-file-a-DMCA-takedown-notice' },
  { where: 'Amazon or Kindle', url: 'https://www.amazon.com/report/infringement' },
  { where: 'Instagram, Facebook or Threads', url: 'https://help.instagram.com/contact/552695131608132' },
  { where: 'Scribd', email: 'copyright@scribd.com' },
  { where: 'X', url: 'https://help.x.com/en/forms/ipi', check: true },
  { where: 'Reddit', email: 'copyright@reddit.com', check: true },
  { where: 'Telegram (public channels)', email: 'dmca@telegram.org', check: true },
  { where: 'An app on Google Play', url: 'https://support.google.com/legal/troubleshooter/1114905?hl=en' },
  { where: 'An app on the App Store', url: 'https://www.apple.com/legal/intellectual-property/dispute-forms/app-store/' },
  { where: 'A site on GitHub', url: 'https://github.com/contact/dmca' },
  { where: 'A site on Netlify', email: 'copyright@netlify.com' },
  { where: 'A site on Vercel', url: 'https://vercel.com/legal/dmca-policy' },
  { where: 'Google’s search results', url: 'https://support.google.com/legal/troubleshooter/1114905?hl=en' },
  { where: 'Bing’s search results', url: 'https://www.bing.com/webmaster/contentremovalform/showcontentremovalform' },
];

module.exports = { LICENSES, idFor, answersFor, rightsLine, isOurLine, letter, CONTACTS };
