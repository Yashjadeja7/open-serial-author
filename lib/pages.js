'use strict';
// Plain web pages for the novel and the author profile. Each one carries the tag that lets reader
// apps find the file (core 12.1) and a Follow link. Authors can replace them with their own design.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STYLE = `body{font:17px/1.6 Georgia,serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#222;background:#fdfcf9}
img{max-width:12rem;border-radius:6px}a{color:#2456a6}li{margin:.2rem 0}.muted{color:#666}
.follow{display:inline-block;padding:.5rem 1rem;background:#2456a6;color:#fff;border-radius:6px;text-decoration:none}
@media (prefers-color-scheme:dark){body{background:#1c1b19;color:#eee}a{color:#8db4f0}.muted{color:#aaa}}`;

function shell(title, linkTag, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${linkTag}
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

function novelPage(novel, entries) {
  const link = `<link rel="alternate" type="application/vnd.openserial+json" href="novel.json" title="${esc(novel.title)}">`;
  const by = (novel.authors || []).map((a) => (a.url ? `<a href="${esc(a.url)}">${esc(a.name)}</a>` : esc(a.name))).join(', ');
  const list = entries
    .filter((e) => e.type !== 'notice')
    .sort((a, b) => a.number - b.number)
    .map((e) => `<li>${esc(e.label || `Chapter ${e.number}`)}: ${esc(e.title)}${e.access === 'locked' ? ' <span class="muted">(early access)</span>' : ''}</li>`)
    .join('\n');
  const bundle = novel.copies && novel.copies.bundles ? `<p class="muted">Keep a copy: <a href="${esc(novel.copies.bundles[0].url)}">download the whole public novel</a> (a ZIP you can check with the author's signature).</p>` : '';
  return shell(
    novel.title,
    link,
    `${novel.cover ? `<img src="${esc(novel.cover)}" alt="${esc(novel.cover_alt)}">` : ''}
<h1>${esc(novel.title)}</h1>
${novel.subtitle ? `<p><em>${esc(novel.subtitle)}</em></p>` : ''}
${by ? `<p>by ${by}</p>` : ''}
${novel.summary ? `<p>${esc(novel.summary)}</p>` : ''}
<p><a class="follow" href="web+openserial:${esc(novel.self)}">Follow in your reader app</a></p>
<h2>Chapters</h2>
<ol style="list-style:none;padding:0">
${list || '<li class="muted">Coming soon.</li>'}
</ol>
<p class="muted">Read it in any Open Serial reader app.${novel.rights ? ' ' + esc(novel.rights) : ''}</p>
${bundle}`,
  );
}

function authorPage(author) {
  const link = `<link rel="alternate" type="application/vnd.openserial+json" href="${esc(author.self)}" title="${esc(author.name)}">`;
  return shell(
    author.name,
    link,
    `<h1>${esc(author.name)}</h1>
${author.bio ? `<p>${esc(author.bio)}</p>` : ''}
<p><a class="follow" href="web+openserial:${esc(author.self)}">Follow this author in your reader app</a></p>
<ul>
${(author.links || []).map((l) => `<li><a href="${esc(l.url)}">${esc(l.title)}</a></li>`).join('\n')}
</ul>`,
  );
}

module.exports = { novelPage, authorPage, esc };
