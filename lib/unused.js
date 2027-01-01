'use strict';
// Pictures that nothing in a novel uses any more: a page that was drawn again, a picture taken out.
// They only take up room. A picture counts as used when its name is anywhere in the novel's details (cover, glossary,
// chapters in the bin…), in a chapter's text or in a chapter that is in the bin. The name is looked for as plain text:
// better to keep one too many.
// Earlier versions of a chapter (History) don't count, or a comic would never get smaller; the screen says so.

function unusedPictures(store, slug) {
  const project = store.getProject(slug);
  const texts = [JSON.stringify(project), ...store.texts(slug).values()].join('\n');
  const mentions = (hay, name) => hay.includes(name) || hay.includes(encodeURI(name));
  const files = store.fileSizes(slug).filter(({ name }) => name.startsWith('images/') && !mentions(texts, name));
  let inHistory = 0;
  if (files.length) {
    const ids = [...project.entries, ...(project.bin || []).map((x) => x.entry)].map((e) => e.id);
    const old = ids.map((id) => ((store.getData(slug, `versions/${id}`) || {}).versions || []).map((v) => v.text).join('\n')).join('\n');
    inHistory = files.filter(({ name }) => mentions(old, name)).length;
  }
  return { files, inHistory };
}
module.exports = { unusedPictures };
