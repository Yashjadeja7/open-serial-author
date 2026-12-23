'use strict';
// Who this copy of the desk is, and which account service it uses. Shared by the build, the little web
// server and the app itself (lib/browser/account.js).
//
// Signing in works like in any reading app (readers §6): the account service shows the app's name from
// openserial-client.json, and sends people back only to an address listed there. So a copy of the desk
// must know its own address: APP_URL, or what Vercel (VERCEL_PROJECT_PRODUCTION_URL) and Netlify (URL)
// tell every build.
const CLIENT_FILE = 'openserial-client.json';
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

function cleanUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.has(u.hostname))) return null;
    if (u.username || u.password) return null;
    u.hash = ''; u.search = '';
    return u;
  } catch { return null; }
}

// "https://desk.example/" or null. Always ends in "/".
function appAddress(env = {}) {
  const given = env.APP_URL || env.URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  const u = cleanUrl(given);
  if (!u) return null;
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.href;
}
// The account service's address, or null: the desk then works without sign-in, as it always did.
function accountsUrl(value) { const u = cleanUrl(value); return u ? `${u.origin}/` : null; }

const clientInfo = (app) => ({ spec: '1.0', kind: 'client', client_id: new URL(CLIENT_FILE, app).href, name: 'Writing desk', website: app, return_to: [app] });

module.exports = { CLIENT_FILE, appAddress, accountsUrl, clientInfo };
