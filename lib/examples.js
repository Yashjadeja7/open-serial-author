'use strict';
// What the start screens show of an example author: names, stories, covers and an opening, all read from
// the example's own files, so adding a folder to examples/library/ is all it takes for it to appear.
//   projects: [{ project, text(entryId) }]
function describeExample(name, about, author, projects) {
  return {
    name,
    title: (about && about.title) || (author && author.name) || name,
    blurb: (about && about.blurb) || '',
    novels: projects.map(({ project }) => project.novel.title),
    stories: projects.map(({ project, text }) => {
      const first = project.entries.filter((e) => e.type === 'chapter' && e.access !== 'locked').sort((a, b) => a.number - b.number)[0];
      const paragraphs = first ? String(text(first.id) || '').split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !/^(!\[|#|>)/.test(p)) : [];
      return {
        slug: project.slug,
        title: project.novel.title,
        cover: project.novel.cover ? `api/example-covers/${name}/${project.slug}` : null,
        opening: first ? { title: first.title, text: paragraphs.slice(0, 4).join('\n\n') } : null,
      };
    }),
  };
}
module.exports = { describeExample };
