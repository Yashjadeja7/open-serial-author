'use strict';
// "Download proof for this story": one ZIP that shows how a novel came to be, for a host that asks, a
// lawyer, or the author's own drawer. It has the published files exactly as sealed, every kept draft with
// its date, the words written per day, and a page that says plainly what each part shows and what it doesn't.
// The seal's secret and the author's legal name are never in it.
const { writeZip } = require('./zip');
const { entryStatus, folderOf } = require('./build');
const History = require('./history');
const md = require('./vendor/serial-markdown');
const Rights = require('./rights');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
const inOrder = (p) => p.entries.filter((e) => e.type !== 'notice').sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

// drafts: also every kept version (long, and private: for a lawyer, not for a website's complaints desk).
async function makeProof(env, slug, { now, drafts = true }) {
  const { store } = env;
  const p = store.getProject(slug);
  const author = store.getAuthor() || {};
  const files = new Map();
  await store.open();
  const ws = store.load();
  const made = await env.prepare(now, { ...ws, projects: ws.projects.filter((x) => x.project.slug === slug) }).catch(() => null);
  if (made) {
    const root = p.novel.address ? folderOf(p.novel.address) : '';
    for (const [path, bytes] of made.built.files) if (!/\.(zip|torrent)$/.test(path)) files.set(`published/${path.startsWith(root) ? path.slice(root.length) : `profile/${path.split('/').pop()}`}`, bytes);
  }
  const rows = [];
  let kept = 0;
  let earliest = null;
  for (const e of inOrder(p)) {
    const text = store.getText(slug, e.id);
    const versions = History.list(store, slug, e.id);
    const first = versions.length ? versions[versions.length - 1].at : null;
    if (first && (!earliest || first < earliest)) earliest = first;
    rows.push(`<tr><td>${esc(e.number ?? '')}</td><td>${esc(e.title)}</td><td>${md.stats(text).words.toLocaleString('en')}</td><td>${esc(day(first)) || '–'}</td><td>${versions.length}</td><td>${entryStatus(e, now) === 'draft' ? 'Draft' : esc(day(e.published))}</td></tr>`);
    if (!drafts) continue;
    for (const v of versions) {
      const full = History.get(store, slug, e.id, v.id);
      if (!full) continue;
      files.set(`drafts/${e.id}/${v.at.replace(/[:.]/g, '-')}.md`, Buffer.from(full.text, 'utf8'));
      kept++;
    }
    if (text.trim()) files.set(`drafts/${e.id}/now.md`, Buffer.from(text, 'utf8'));
  }
  const journal = (store.getData(null, 'journal') || {}).days || {};
  if (drafts && Object.keys(journal).length) files.set('words-per-day.csv', Buffer.from(`day,words\n${Object.keys(journal).sort().map((d) => `${d},${journal[d]}`).join('\n')}\n`));
  const out = inOrder(p).filter((e) => entryStatus(e, now) === 'released').map((e) => e.published).sort();
  const key = (author.keys || []).find((k) => k.id === author.signingKey && !k.example);
  files.set('letter.txt', Buffer.from(Rights.letter({ title: p.novel.title, author: author.name, address: p.novel.address, first: day(out[0]), email: String(p.novel.rights_contact || author.rights_contact || '').replace(/^mailto:/, ''), publicKey: key && key.public_key, profile: author.address }), 'utf8'));
  files.set('READ-ME.html', Buffer.from(`<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Proof for “${esc(p.novel.title)}”</title>
<style>body{font:16px/1.55 system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#111}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.4rem .8rem .4rem 0;border-bottom:1px solid #ddd;vertical-align:top}</style>
<h1>“${esc(p.novel.title)}” by ${esc(author.name || 'its author')}</h1>
<p>Made ${esc(day(now))} by the author’s writing desk.${p.novel.address ? ` The original is at ${esc(p.novel.address)}.` : ''}</p>
<h2>What’s in here, and what it shows</h2>
<table><tr><th>Part</th><th>What it shows</th><th>How strong it is</th></tr>
<tr><td>published/</td><td>The novel exactly as published, ${made && made.built.reports.some((r) => r.signed) ? 'signed with the author’s seal' : 'without a seal'}. Change one letter and the seal no longer fits.</td><td>It shows the same person published all of it. It doesn’t show who that person is.</td></tr>
${drafts ? `<tr><td>drafts/</td><td>${kept} earlier versions of the chapters${earliest ? `, the oldest from ${esc(day(earliest))}` : ''}: how it was written, bit by bit.</td><td>Good. Someone who copied a finished text has no drafts. The dates come from the author’s own device.</td></tr>
<tr><td>words-per-day.csv</td><td>How many words were written on each day.</td><td>Supports the drafts.</td></tr>` : ''}
<tr><td>letter.txt</td><td>A takedown letter with the story’s details filled in.</td><td></td></tr></table>
<p><strong>The strongest proof is a date someone else kept:</strong> a copyright registration, a page saved at web.archive.org, or an email with the chapter sent to an editor before it came out. Add those to this folder if you have them.</p>
<h2>The chapters</h2>
<table><tr><th>No.</th><th>Title</th><th>Words</th><th>Oldest draft kept</th><th>Drafts kept</th><th>Published</th></tr>${rows.join('')}</table>
</html>
`, 'utf8'));
  return { name: `proof-${slug}-${day(now)}.zip`, bytes: writeZip(files, { date: now }), drafts: kept };
}

module.exports = { makeProof };
