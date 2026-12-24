'use strict';
// The author's account on the screens: signing in, where the desk is saved, and the seal's six words.
// The work is done by window.osaLocal.account (lib/browser/account.js). The version on a computer has no
// account, and neither has a web copy without an account service: then everything here hides itself.
/* global h, fill, api, fail, toast, modal, route, flush, icon, ws:writable, isWeb, loadWs, setStatus, dirty, field, Words, fileToBase64, whenText */

const desk = () => (window.osaLocal && window.osaLocal.account) || null;
const account = () => (desk() ? desk().status() : { available: false });
const signedIn = () => Boolean(desk() && desk().signedIn());

async function goSignIn({ create = false, back } = {}) {
  try {
    if (!(await flush())) return;
    location.href = await desk().signInAddress(back || location.hash || '#/', { create });
  } catch (e) { fail(e); }
}
const signInButtons = (back) => h('div', { class: 'row' },
  h('button', { type: 'button', class: 'big shrink', onclick: () => goSignIn({ create: true, back }) }, 'Make a free account'),
  h('button', { type: 'button', class: 'plain big shrink', onclick: () => goSignIn({ back }) }, 'I have one'));

// ---------- where the last change is ----------

// [long, short, class]
function savedWords() {
  if (!isWeb()) return ['All changes saved ✓', 'Saved ✓', 'ok'];
  const a = account();
  if (!a.signedIn) return ['Saved in this browser ✓', 'Saved ✓', 'ok'];
  if (a.trouble) return ['Saved in this browser, not in your account yet', 'Not in your account yet', 'warn'];
  return a.saved ? ['Saved to your account ✓', 'Saved ✓', 'ok'] : ['Saving to your account…', 'Saving…', 'ok'];
}
function drawAccount() {
  const chip = document.getElementById('account');
  if (!chip) return;
  const a = account();
  chip.hidden = !a.available;
  if (!a.available) return;
  if (!a.signedIn) fill(chip, h('button', { type: 'button', class: 'plain small', onclick: () => signInSheet() }, a.expired ? 'Sign in again' : 'Sign in'));
  else {
    const [long, short] = savedWords();
    fill(chip, h('a', { href: '#/profile', class: `saved-chip ${a.trouble ? 'bad' : ''}`, title: long }, icon(a.trouble ? 'alert' : a.saved ? 'check' : 'refresh'), h('span', {}, short.replace(' ✓', ''))));
  }
  if (!dirty) { const [long, short, cls] = savedWords(); setStatus(long, cls, short); }
}

function signInSheet(back) {
  const a = account();
  modal('Your account', [
    h('p', {}, 'One account keeps your desk safe and puts your novels online.'),
    h('ul', { class: 'ticks' },
      h('li', {}, icon('check'), h('span', {}, 'Every word is saved as you write. Open your desk on any device.')),
      h('li', {}, icon('check'), h('span', {}, 'Publish with one button, at an address of your own.')),
      h('li', {}, icon('check'), h('span', {}, 'Drafts stay private. What’s on this desk now comes with you.'))),
    signInButtons(back),
    h('p', { class: 'small muted' }, `Kept by ${a.service}. The same account works in Serial Reader.`)]);
}

// One line on Home for someone who hasn't signed in: where the work is, and what to do about it.
function keepSafeLine() {
  const a = account();
  if (!isWeb()) return null;
  if (a.signedIn) return a.trouble ? h('div', { class: 'notice warn' }, `Your latest changes are safe in this browser, but not in your account yet. ${a.trouble}`) : null;
  if (!a.available) return null;
  return h('div', { class: 'notice slim keep-safe' }, h('span', {}, h('strong', {}, 'Your story is only in this browser. '), 'Sign in to keep it safe and open it anywhere.'), h('button', { type: 'button', class: 'plain', onclick: () => signInSheet() }, 'Sign in'));
}

// ---------- on the You page ----------

function accountPanel() {
  const a = account();
  if (!a.available) return null;
  if (!a.signedIn) return h('section', { class: 'panel' }, h('h2', {}, 'Your account'), h('p', { class: 'muted' }, a.expired ? 'You were signed out. Your desk is still here. Sign in again to keep saving it.' : 'Without one, your desk lives in this browser only, and is gone if the browser forgets it.'), signInButtons('#/profile'));
  const line = a.trouble ? h('p', { class: 'notice warn' }, a.trouble) : h('p', { class: 'done-line' }, icon(a.saved ? 'check' : 'refresh'), a.saved ? `Everything is saved. Last change ${whenText(a.savedAt)}.` : 'Saving…');
  return h('section', { class: 'panel' }, h('h2', {}, 'Your account'),
    h('p', {}, 'Signed in', a.name ? [' as ', h('strong', {}, a.name)] : null, ` at ${a.service}. Your desk is kept there, drafts included, and opens on any device you sign in on.`), line,
    h('div', { class: 'row' },
      h('a', { class: 'button plain shrink', href: a.page, target: '_blank', rel: 'noopener' }, 'Password and settings', icon('external')),
      h('button', { type: 'button', class: 'plain shrink', onclick: signOutHere }, 'Sign out')));
}
async function signOutHere() {
  if (!confirm('Sign out? Your desk stays in your account and leaves this browser.')) return;
  try { await flush(); toast('Saving the last changes first…'); await desk().signOut(); location.hash = '#/'; route(); } catch (e) { fail(e); }
}

// ---------- the seal ----------

// Six words lock a copy of the seal, so it can travel in the account without anyone there being able to use it.
function wordsSheet({ after } = {}) {
  const phrase = Words.phrase();
  const words = phrase.split(' ');
  const ask = 1 + Math.floor(Math.random() * words.length);
  const box = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
  const step = h('div', {});
  const foot = h('div', { class: 'row' });
  const show = () => {
    fill(step,
      h('p', {}, 'Your seal shows readers’ apps that every chapter comes from you. These six words unlock it on another device, or if this browser forgets it.'),
      h('ol', { class: 'six-words' }, words.map((w) => h('li', {}, w))),
      h('p', { class: 'hint' }, 'Write them on paper or put them in your password manager. Nobody else has them, not even us, so nobody can send them to you again.'));
    fill(foot,
      h('button', { type: 'button', class: 'plain shrink', onclick: async () => { try { await navigator.clipboard.writeText(phrase); toast('Copied. Put it somewhere safe.'); } catch { toast('Copying didn’t work here. Write them down instead.'); } } }, 'Copy'),
      h('button', { type: 'button', class: 'shrink', onclick: check }, 'I’ve kept them'));
  };
  const check = () => {
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (box.value.trim().toLowerCase() !== words[ask - 1]) { box.select(); return toast('Not quite. Have a look at your note.'); }
      try { await api('POST', 'api/keys/lock', { phrase }); dlg.close(); toast('Done. Your seal is safe.'); if (after) after(); else route(); } catch (err) { fail(err); }
    } }, field(`What’s word number ${ask}?`, box), h('div', { class: 'row' }, h('button', { class: 'shrink' }, 'Check'), h('button', { type: 'button', class: 'plain shrink', onclick: show }, 'Show me again')));
    fill(step, h('p', {}, 'Just to be sure your note is right:'), form);
    fill(foot);
    box.value = '';
    box.focus();
  };
  const dlg = modal('Six words to keep', [step, foot]);
  show();
}
function unlockSheet({ after } = {}) {
  const box = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'six words, with spaces between' });
  const go = h('button', { class: 'shrink' }, 'Unlock');
  const dlg = modal('Your six words', h('form', { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true;
    try { await api('POST', 'api/keys/unlock', { phrase: box.value }); dlg.close(); toast('Unlocked. You can publish from here now.'); if (after) after(); else route(); } catch (err) { fail(err); box.select(); }
    go.disabled = false;
  } }, h('p', {}, 'You kept six words when you first published. They unlock your seal on this device.'), field('Your words', box),
  h('div', { class: 'row' }, go, h('button', { type: 'button', class: 'plain shrink', onclick: () => { dlg.close(); lostSheet(); } }, 'I don’t have them'))));
  box.focus();
}
// Lost, or in someone else's hands: a new seal, and an honest word about what readers will see.
function lostSheet() {
  const dlg = modal('Make a new seal', [
    h('p', {}, 'Your story, your account and your copyright are safe. Only the seal changes: the old one is retired and nothing sealed with it is trusted from now on.'),
    h('p', {}, ws.key && ws.key.present ? 'The old seal is still on this device, so it vouches for the new one. Readers’ apps take it by themselves.'
      : 'People already reading will see a note that your seal changed, and their app will ask if it’s still you. Tell them yourself too, in a news post or on your social pages.'),
    h('p', { class: 'muted' }, 'If you may still find your six words or your backup file, look for those first.')],
  [h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Not now'),
    h('button', { type: 'button', onclick: async () => { try { await api('POST', 'api/keys/replace', {}); dlg.close(); toast('New seal made. Publish again so readers get it.'); await route(); if (signedIn()) wordsSheet(); } catch (e) { fail(e); } } }, 'Make a new seal')]);
}
async function saveSealFile() {
  try {
    const b = await api('POST', 'api/keys/backup', {});
    const url = URL.createObjectURL(new Blob([b.text], { type: 'text/plain' }));
    h('a', { href: url, download: b.filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Saved. Keep it private: anyone who has this file can sign as you.');
  } catch (e) { fail(e); }
}

function sealPanel() {
  const k = ws.key;
  const make = (label) => h('button', { onclick: async () => { try { await flush(); await api('POST', 'api/keys/new', {}); toast('Seal made. Now keep a copy.'); route(); } catch (e) { fail(e); } } }, label);
  const what = h('p', { class: 'muted' }, 'Like wax on a letter: readers’ apps use it to check that a new chapter comes from the same person as the last one, and that nobody changed a word on the way. ', h('a', { href: '#/help/seal' }, 'More about your seal'));
  const restoreBox = h('textarea', { rows: 2, 'aria-label': 'Backup file contents', placeholder: 'Open your backup file and paste everything in it here' });
  const restore = h('details', {}, h('summary', {}, 'I have a backup file'),
    restoreBox, h('button', { class: 'plain', onclick: async () => { try { await api('POST', 'api/keys/import', { seed: restoreBox.value }); toast('Your seal is back.'); route(); } catch (e) { fail(e); } } }, 'Bring it back'));
  let now;
  if (ws.signing === 'unsupported') now = h('div', { class: 'notice warn' }, 'This browser can’t make seals, so your novels go out without one. A newer browser can, and so can the desk on your computer.');
  else if (!k.has) now = h('div', {}, what, account().available ? h('p', {}, 'Yours is made by itself the first time you publish.') : make('Make my seal'), restore);
  else if (k.example) now = h('div', {}, what, h('p', {}, 'This desk uses a practice seal that anyone can copy.'), make('Make my own seal'));
  else if (!k.present) {
    now = h('div', {}, h('div', { class: 'notice warn' }, k.locked ? 'Your seal is in your account, locked. Your six words open it on this device.' : 'Your seal isn’t on this device. Without it, you can write but not publish from here.'),
      h('div', { class: 'row' }, k.locked ? h('button', { class: 'shrink', onclick: () => unlockSheet() }, 'Type my six words') : null, h('button', { class: 'plain shrink', onclick: lostSheet }, 'It’s lost')), restore);
  } else if (!k.backedUp) {
    now = h('div', {}, h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, 'Keep a copy of your seal.'), ' If this device breaks and there’s no copy, you’ll need a new seal, and your readers get a warning.')),
      signedIn() ? h('div', { class: 'row' }, h('button', { class: 'shrink', onclick: () => wordsSheet() }, 'Show my six words'), h('button', { class: 'plain shrink', onclick: saveSealFile }, 'Save a file instead'))
        : h('div', { class: 'row' }, h('button', { class: 'shrink', onclick: saveSealFile }, icon('download'), 'Save the backup file'),
          h('button', { class: 'plain shrink', onclick: async () => { try { await api('POST', 'api/keys/backed-up', {}); toast('Good. That’s one less thing to worry about.'); route(); } catch (e) { fail(e); } } }, 'I’ve put it somewhere safe')));
  } else {
    now = h('div', {}, h('p', { class: 'done-line' }, icon('badge'), 'Ready, with a copy kept. Every novel you publish is sealed for you.'),
      h('details', {}, h('summary', {}, 'Lost, stolen, or on a new device?'),
        h('div', { class: 'row' }, signedIn() ? h('button', { class: 'plain shrink', onclick: () => wordsSheet() }, k.locked ? 'Get six new words' : 'Lock it with six words') : null, h('button', { class: 'plain shrink', onclick: saveSealFile }, 'Save a backup file'), h('button', { class: 'plain shrink', onclick: lostSheet }, 'Lost or stolen'))));
  }
  return h('section', { class: 'panel', id: 'seal' }, h('h2', {}, 'Your seal'), now);
}

// ---------- changes that arrive from another device or tab ----------

// A page that can take them without being drawn again (the chapter editor) sets this; it answers true when it did.
let takeChanges = null;
let waiting = false;
async function deskChanged(keys) {
  if (!keys.some((k) => /^(author|project|text|data|wsdata|file|pfile)(\/|$)/.test(k))) return;
  if (takeChanges) { try { if (await takeChanges(keys)) return; } catch (e) { fail(e); return; } }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName) || document.querySelector('dialog[open]');
  if (dirty || typing) { waiting = true; return; }
  waiting = false;
  route();
}
document.addEventListener('focusout', () => setTimeout(() => { if (waiting) deskChanged(['author']); }, 50));

function startAccount() {
  if (!window.osaLocal) return;
  const { account: a, arrival, onOtherTab } = window.osaLocal;
  onOtherTab((keys) => { drawAccount(); if (keys.includes('secret/account')) return route(); deskChanged(keys); });
  a.onChange(async (what) => {
    drawAccount();
    if (what.changed) deskChanged(what.changed);
    if (what.signedOut) { await loadWs(); if (!dirty) route(); }
  });
  if (arrival) toast(arrival.message || (arrival.signedIn ? 'Signed in. Your desk is saved to your account from now on.' : 'Not signed in.'));
}
