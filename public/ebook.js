'use strict';
// "Download as e-book" on a novel's page: what readers see, or everything with drafts for beta readers
// and editors. The file is made by the engine (lib/ebook.js) in both versions.
/* global h, api, flush, modal, toast, fail, isFuture */

// Fetch a file the engine makes and hand it to the browser as a download; problems come back as a toast.
async function downloadFile(url, fallbackName) {
  let bytes;
  let type;
  let name = fallbackName;
  if (window.osaLocal) {
    const r = await window.osaLocal.request('GET', url);
    if (!r.file) throw new Error((r.json && r.json.error) || 'That didn’t work.');
    ({ bytes, type } = r.file);
    name = r.file.name || name;
  } else {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) || {}).error || 'That didn’t work.');
    bytes = await res.arrayBuffer();
    type = res.headers.get('Content-Type');
    const m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    if (m) name = m[1];
  }
  const href = URL.createObjectURL(new Blob([bytes], { type }));
  h('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
  return name;
}

function openEbook(proj, slug) {
  const story = proj.entries.filter((e) => e.type !== 'notice');
  const out = story.filter((e) => e.published && !isFuture(e.published));
  const free = out.filter((e) => e.access !== 'locked' || (e.free_on && !isFuture(e.free_on)));
  let kind = 'published';
  const choice = (value, title, hint) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'ebook-kind', value, checked: value === kind, onchange: () => { kind = value; } }),
    h('span', {}, h('strong', {}, title), h('span', { class: 'hint' }, hint)));
  const dlg = modal('Download as e-book', h('div', { class: 'ebook-choices' },
    h('p', {}, 'An EPUB file with your cover, chapters, pictures and author notes, in the contents by volume. It opens in Apple Books, Kobo, Google Play Books and Calibre, and on Kindle with “Send to Kindle”.'),
    choice('published', 'Published chapters', `What readers see: ${free.length === 1 ? 'the one chapter that is' : `the ${free.length} chapters that are`} out and free.${out.length > free.length ? ` Early-access chapters (${out.length - free.length}) stay out.` : ''}`),
    choice('everything', 'Everything, drafts included', `${story.length === 1 ? 'Your chapter' : `All ${story.length} chapters`}, for beta readers and editors. Drafts, chapters not out yet and early-access ones are marked. Only share it with people you trust.`)), [
    h('button', { type: 'button', class: 'plain', onclick: () => dlg.close() }, 'Cancel'),
    h('button', { type: 'button', onclick: async () => {
      try {
        await flush();
        const name = await downloadFile(`api/novels/${slug}/ebook/${kind}`, `${slug}.epub`);
        dlg.close();
        toast(`Downloaded ${name}.`);
      } catch (err) { fail(err); }
    } }, 'Download'),
  ]);
}

const ebookButton = (proj, slug) => h('button', { type: 'button', class: 'plain shrink', onclick: () => openEbook(proj, slug) }, 'E-book');
