'use strict';
// The headers every host should send with the web version. One policy, written out for each kind of
// host: vercel.json (Vercel), _headers (Netlify and Cloudflare Pages; bin/build-web.js writes it into
// dist-web/), bin/serve-web.js (Docker or any Node server), and a <meta> copy of the Content Security
// Policy in index.html, so hosts that can't set headers (GitHub Pages) still get it.
// tests/hosting.test.js checks that every one of them matches this file.
//
// Content Security Policy, in plain words: code only from the app itself; styles may also be inline
// (the web version's preview of a novel's web page is a page with its own <style>); pictures from the
// app, from data: and from blob: (pictures kept in this browser); no plugins, no forms, no framing.
// Requests may go to any https:// address (and to a test copy on this computer): the dashboard in
// "Readers & money" talks to the author's own host, wherever it is. The app sends nothing anywhere else.
// Never add "Cross-Origin-Opener-Policy: same-origin": it cuts the link to the Serial Reader window that
// "Preview in Serial Reader" opens.
const CSP_PARTS = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
];
const CSP = CSP_PARTS.join('; ');
// A <meta> policy can't say who may frame the page; the rest is the same.
const META_CSP = CSP_PARTS.filter((p) => !p.startsWith('frame-ancestors')).join('; ');

// File names don't change between versions, so browsers must check for a newer copy every time (cheap:
// unchanged files answer "not modified"). index.html also adds ?v=<version> to the scripts it loads.
const HEADERS = [
  ['Content-Security-Policy', CSP],
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'no-referrer'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
  ['Cache-Control', 'no-cache'],
];

// The _headers file read by Netlify and Cloudflare Pages.
const headersFile = () => `# Made by bin/build-web.js from lib/web-headers.js. Read by Netlify and Cloudflare Pages.\n/*\n${HEADERS.map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`;

module.exports = { CSP, META_CSP, HEADERS, headersFile };
