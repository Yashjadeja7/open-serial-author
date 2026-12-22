'use strict';
// Manuscripts for the import tests: Word and e-book files built the way their makers write them
// (DEFLATE-compressed ZIP entries), with the awkward parts real files have.
const zlib = require('zlib');
const crypto = require('crypto');
const { crc32 } = require('../lib/zip');

// A ZIP with DEFLATE-compressed entries, the way Word and e-book makers write them.
function zip(files, { method = 8 } = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const comp = method === 8 ? zlib.deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(method, 8);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc32(data), 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(offset, 42);
    locals.push(head, n, comp);
    central.push(cd, n);
    offset += 30 + n.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (style, ...runs) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${runs.join('')}</w:p>`;
const run = (text, props = '') => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
function docx() {
  const body = [
    para('Title', run('The Salt Road')),
    para('TOC1', run('Chapter 1 ........ 3')),
    para('TOC1', run('Chapter 2 ........ 9')),
    para('Heading1', run('Chapter 1: Ashes')),
    para(null, run('She walked '), run('very', '<w:i/>'), run(' far, '), run('alone', '<w:b/><w:i/>'), run('.')),
    para(null, run('Not bold', '<w:b w:val="0"/>'), run(' and a *star* and 2+2.')),
    para(null, run('# not a heading')),
    `<w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p>`,
    para(null, run('* * *')),
    para(null, run('Line one'), '<w:r><w:br/></w:r>', run('line two'), `<w:del><w:r><w:delText>gone</w:delText></w:r></w:del>`),
    para('Heading1', run('Chapter 2')),
    para(null, run('Tom &amp; Jerry &lt;3'), '<w:r><w:tab/></w:r>', run('end'), '<w:r><w:br w:type="page"/></w:r>'),
  ].join('');
  return zip({
    '[Content_Types].xml': '<Types/>',
    'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    'word/styles.xml': `<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/></w:style></w:styles>`,
    'word/media/image1.png': crypto.randomBytes(5000),
  });
}

function epub() {
  const page = (title, body) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title><style>p{color:red}</style><script>alert(1)</script></head><body>${body}</body></html>`;
  return zip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/content.opf': `<package><metadata><dc:title>Lanterns &amp; Moths</dc:title></metadata><manifest>
      <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="c1" href="text/one.xhtml" media-type="application/xhtml+xml"/>
      <item id="c2" href="text/two%20b.xhtml" media-type="application/xhtml+xml"/>
      <item id="css" href="style.css" media-type="text/css"/></manifest>
      <spine><itemref idref="cover"/><itemref idref="nav"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    'OEBPS/cover.xhtml': page('Cover', '<img src="cover.jpg" alt=""/>'),
    'OEBPS/nav.xhtml': page('Contents', '<nav><ol><li>One</li><li>Two</li></ol></nav>'),
    'OEBPS/text/one.xhtml': page('One', '<h1>The Moth</h1><p onclick="steal()">It came at <em>dusk</em>.</p><script>document.cookie</script><hr/><p>Then&#160;it&nbsp;left&hellip;</p>'),
    'OEBPS/text/two b.xhtml': page('Two', '<section><h2>The Lantern</h2><p>Light, <b>bright</b> light.</p><blockquote><p>A letter.</p></blockquote></section>'),
  });
}

module.exports = { zip, docx, epub };
