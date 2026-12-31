'use strict';
// Plain web pages for the novel, its free chapters and the author profile. Each one carries the tag that lets reader
// apps find the file (core 12.1) and a Follow link. Authors can replace them with their own design.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const { openUrl } = require('./reader-link');

const STYLE = `:root{color-scheme:light dark;--ink:#141414;--soft:#5c5c5c;--paper:#fff;--line:#e3e3e3;--go:#141414;--on-go:#fff}
@media (prefers-color-scheme:dark){:root{--ink:#f2f2f2;--soft:#a6a6a6;--paper:#141414;--line:#333;--go:#f2f2f2;--on-go:#141414}}
*{box-sizing:border-box}body{font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:52rem;margin:0 auto;padding:clamp(1.25rem,5vw,4rem) 1.25rem;color:var(--ink);background:var(--paper)}
a{color:inherit}h1{font-size:clamp(2rem,6vw,3.2rem);line-height:1.05;letter-spacing:-.025em;font-weight:800;margin:0 0 .5rem;text-wrap:balance}h2{font-size:1.25rem;letter-spacing:-.01em;margin:3rem 0 .75rem}p{margin:0 0 1rem;max-width:38rem;overflow-wrap:break-word}
.top{display:grid;gap:clamp(1.5rem,5vw,3rem);align-items:start}.top.has-cover{grid-template-columns:minmax(9rem,16rem) 1fr}.top img{display:block;width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:6px}
@media (max-width:36rem){.top.has-cover{grid-template-columns:1fr}.top img{width:11rem}}
.by{font-size:1.1rem}.go{display:inline-block;padding:.8rem 1.6rem;background:var(--go);color:var(--on-go);border-radius:8px;text-decoration:none;font-weight:700;margin:.5rem 0}
.soft{color:var(--soft)}.small{font-size:.9rem}.chapters,.books{list-style:none;padding:0;margin:0}.chapters li{border-top:1px solid var(--line)}.chapters li:last-child{border-bottom:1px solid var(--line)}
.chapters a,.chapters .row{display:flex;gap:1rem;justify-content:space-between;align-items:baseline;padding:.85rem 0;text-decoration:none}.chapters a:hover strong,.books a:hover strong{text-decoration:underline}.chapters .n{color:var(--soft);margin-right:.75rem}
.books li{margin:0 0 1.75rem}.books a{display:grid;grid-template-columns:6.5rem 1fr;gap:1.25rem;align-items:center;text-decoration:none}.books a.bare{display:block}.books img{display:block;width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:5px}.books strong{display:block;font-size:1.3rem;letter-spacing:-.01em;line-height:1.2;margin-bottom:.35rem}
.who{display:flex;gap:1.25rem;align-items:center;margin-bottom:1rem}.who img{width:5.5rem;height:5.5rem;border-radius:50%;object-fit:cover}.who h1{margin:0}
footer{margin-top:3.5rem;font-size:.9rem;color:var(--soft)}footer p{margin:0 0 .5rem}`;

// What a chat app or a social page shows when someone shares the address.
const preview = ({ title, description, image, url, type }) => [
  ['og:title', title], ['og:type', type], ['og:description', description], ['og:image', image], ['og:url', url],
].filter(([, v]) => v).map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join('\n') + (description ? `\n<meta name="description" content="${esc(description)}">` : '');

function shell(title, head, body, lang = 'en') {
  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${head}
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;
}
const absolute = (link, base) => { try { return new URL(link, base).href; } catch { return ''; } };
const shorten = (s, n = 200) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, '')}…` : s; };

const followLink = (href, title) => `<link rel="alternate" type="application/vnd.openserial+json" href="${esc(href)}" title="${esc(title)}">`; // how reader apps find the file (core 12.1)
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = (iso) => dayFormat.format(new Date(iso));
const labelOf = (e) => e.label || `Chapter ${e.number}`;
const byNumber = (entries) => entries.filter((e) => e.type !== 'notice').sort((a, b) => a.number - b.number);
const noIndex = (novel) => (novel.unlisted ? '\n<meta name="robots" content="noindex">' : ''); // not in clubs, so not in search engines either

// What every page of one novel needs. readerApp: the reading app its buttons open the novel in, right in the browser:
// nothing to install. hasPage(entry): whether that chapter has a web page of its own (chapterPage below).
function novelPages(novel, { readerApp, hasPage = () => false } = {}) {
  const inApp = openUrl(readerApp, `${novel.self}#entry=`); // the entry goes at the end
  const read = (e) => inApp + encodeURIComponent(encodeURIComponent(e.id));
  const pageOf = (e) => e.content.replace(/\.md$/, '.html');
  const image = novel.cover && !/\.svg$/i.test(novel.cover) ? absolute(novel.cover, novel.self) : '';
  const by = (novel.authors || []).map((a) => (a.url ? `<a href="${esc(a.url)}">${esc(a.name)}</a>` : esc(a.name))).join(', ');
  const rights = novel.rights ? `<p>${esc(novel.rights)}</p>` : '';
  const list = (entries) => `<ol class="chapters">
${byNumber(entries).map((e) => `<li><a href="${esc(hasPage(e) ? pageOf(e) : read(e))}"><span>${e.title && e.title !== labelOf(e) ? `<span class="n">${esc(e.label || e.number)}</span>` : ''}<strong>${esc(e.title || labelOf(e))}</strong></span><span class="soft small">${e.access === 'locked' ? 'Early access' : e.published ? esc(day(e.published)) : ''}</span></a></li>`).join('\n') || '<li class="soft">Coming soon.</li>'}
</ol>`;

  // The novel's own page. entries: the ones listed on it; older: [{ page, name }] pages with the earlier ones.
  function main(entries, first, older = []) {
    const bundle = novel.copies && novel.copies.bundles ? `<p>Keep a copy: <a href="${esc(novel.copies.bundles[0].url)}">download the whole public novel</a>.</p>` : '';
    return shell(
      novel.title,
      `${followLink('novel.json', novel.title)}${noIndex(novel)}\n${preview({ title: novel.title, description: shorten(novel.summary), image, url: absolute('.', novel.self), type: 'book' })}`,
      `<header class="top${novel.cover ? ' has-cover' : ''}">
${novel.cover ? `<img src="${esc(novel.cover)}" alt="${esc(novel.cover_alt)}">` : ''}
<div>
<h1>${esc(novel.title)}</h1>
${novel.subtitle ? `<p><em>${esc(novel.subtitle)}</em></p>` : ''}
${by ? `<p class="by">by ${by}</p>` : ''}
${first ? `<p><a class="go" href="${esc(read(first))}">Start reading</a></p>` : ''}
${String(novel.summary || '').split(/\n\s*\n/).filter((x) => x.trim()).map((x) => `<p>${esc(x.trim())}</p>`).join('\n')}
</div>
</header>
<h2>Chapters</h2>
${older.length ? `<p>${older.map((o) => `<a href="${esc(o.page)}">${esc(o.name)}</a>`).join(' · ')}</p>\n` : ''}${list(entries)}
<footer>
<p>Use another reading app? <a href="web+openserial:${esc(novel.self)}">Follow it there</a>, or paste this page’s address into it.</p>
${bundle}
${rights}
</footer>`,
      novel.language,
    );
  }

  // The earlier chapters of a long novel, a hundred to a page. These never change, so they're sent once.
  const older = (name, entries) => shell(`${name} · ${novel.title}`, followLink('novel.json', novel.title) + noIndex(novel), `<p><a href="./">${esc(novel.title)}</a></p>\n<h1>${esc(name)}</h1>\n${list(entries)}`, novel.language);

  // One free chapter as an ordinary web page next to its text (chapters/one.md -> chapters/one.html), for people
  // without an app and for search engines. html: its text; notes: { before, after }, both already made safe.
  // pictures: a comic's picture list, so they keep their place while they load.
  function chapter(e, { html, notes, prev, next, pictures }) {
    if (pictures) {
      const sizes = new Map(pictures.map((x) => [esc(x.url), `width="${x.width}" height="${x.height}"`]));
      let n = 0;
      html = html.replace(/<img src="([^"]*)"/g, (tag, src) => `${tag} ${sizes.get(src) || ''}${n++ > 2 ? ' loading="lazy"' : ''}`);
    }
    const link = (x) => (x.content ? esc(pageOf(x).split('/').pop()) : esc(read(x)));
    const name = e.title || labelOf(e);
    return `<!doctype html>
<html lang="${esc(novel.language || 'en')}"${novel.direction ? ` dir="${esc(novel.direction)}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)} · ${esc(novel.title)}</title>
${followLink('../novel.json', novel.title)}${noIndex(novel)}
${preview({ title: `${name} · ${novel.title}`, description: shorten(e.summary || novel.summary), image, url: absolute(pageOf(e), novel.self), type: 'article' })}
<style>${CHAPTER_STYLE}${novel.layout === 'strip' ? STRIP_STYLE : novel.layout === 'pages' ? PAGES_STYLE : ''}</style>
</head>
<body>
<p><a href="../">${esc(novel.title)}</a></p>
<h1>${esc(name)}</h1>
<main>
${notes.before ? `<aside>${notes.before}</aside>\n` : ''}${html}
${notes.after ? `<aside>${notes.after}</aside>\n` : ''}</main>
<nav>${prev ? `<a href="${link(prev)}">Previous</a>` : '<span></span>'}${next ? `<a class="go" href="${link(next)}">${next.content ? 'Next chapter' : 'Next: early access'}</a>` : `<a class="go" href="${esc(openUrl(readerApp, novel.self))}">Tell me when the next one is out</a>`}</nav>
<footer>
<p><a href="${esc(read(e))}">Read this in Serial Reader</a>. It keeps your place.</p>
${rights}
</footer>
</body>
</html>
`;
  }
  return { main, older, chapter };
}
const CHAPTER_STYLE = `:root{color-scheme:light dark;--soft:#5c5c5c;--line:#e3e3e3}@media (prefers-color-scheme:dark){:root{--soft:#a6a6a6;--line:#333}}
*{box-sizing:border-box}body{font:1.15rem/1.65 Georgia,"Times New Roman",serif;max-width:40rem;margin:0 auto;padding:clamp(1.25rem,5vw,3rem) 1.25rem;overflow-wrap:break-word}
a{color:inherit}h1{font-size:clamp(1.7rem,5vw,2.4rem);line-height:1.15;margin:1.5rem 0 2rem;text-wrap:balance}main img{max-width:100%;height:auto}hr{border:0;margin:2rem 0;text-align:center}hr::before{content:"* * *";color:var(--soft)}
aside{border-block:1px solid var(--line);margin:2rem 0;padding:.25rem 0;color:var(--soft);font-size:.95em}nav{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin:3rem 0}.go{font-weight:700}footer{color:var(--soft);font-size:.9rem}`;

// A comic: its pictures touch each other and the edges of a phone.
const STRIP_STYLE = `body{max-width:50rem}main img{display:block;width:calc(100% + 2 * var(--side));max-width:none;margin-inline:calc(-1 * var(--side))}body{--side:clamp(1.25rem,5vw,3rem);padding-inline:var(--side)}`;
// A comic with pages: one below the other here, each as wide as the page.
const PAGES_STYLE = `body{max-width:50rem}main img{display:block;margin:0 auto .75rem}`;

// novels: [{ title, page, cover, summary }] the ones that are out, for the list on the page.
function authorPage(author, novels = [], { readerApp } = {}) {
  const link = followLink(author.self, author.name);
  return shell(
    author.name,
    `${link}\n${preview({ title: author.name, description: shorten(author.bio), image: author.avatar ? absolute(author.avatar, author.self) : '', url: absolute('.', author.self), type: 'profile' })}`,
    `<header class="who">${author.avatar ? `<img src="${esc(author.avatar)}" alt="${esc(author.avatar_alt)}">` : ''}<h1>${esc(author.name)}</h1></header>
${author.bio ? `<p>${esc(author.bio)}</p>` : ''}
${novels.length ? `<h2>Novels</h2>\n<ul class="books">\n${novels.map((n) => `<li><a href="${esc(n.page)}"${n.cover ? '' : ' class="bare"'}>${n.cover ? `<img src="${esc(absolute(n.cover, n.page))}" alt="">` : ''}<span><strong>${esc(n.title)}</strong>${n.summary ? `<span class="soft">${esc(shorten(n.summary, 160))}</span>` : ''}</span></a></li>`).join('\n')}\n</ul>` : ''}
${(author.links || []).length ? `<h2>Elsewhere</h2>\n<ol class="chapters">\n${author.links.map((l) => `<li><a href="${esc(l.url)}">${esc(l.title)}</a></li>`).join('\n')}\n</ol>` : ''}
<footer><p><a href="${esc(openUrl(readerApp, author.self))}">Follow ${esc(author.name)} in Serial Reader</a>, or <a href="web+openserial:${esc(author.self)}">in another reading app</a>.</p></footer>`,
  );
}

module.exports = { novelPages, authorPage, esc };
