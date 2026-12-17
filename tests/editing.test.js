'use strict';
// The editor's helpers (lib/editing.js): style markers, tidy punctuation, find and replace.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../lib/editing');
const md = require('../lib/vendor/serial-markdown');

const tidied = (s) => E.tidy(s).text;

test('tidy: curly quotes, apostrophes, em dashes and ellipses', () => {
  assert.equal(tidied('"Hello," she said. "It\'s fine--really..."'), '“Hello,” she said. “It’s fine—really…”');
  assert.equal(tidied('"\'Hello,\' she said," he told me.'), '“‘Hello,’ she said,” he told me.');
  assert.equal(tidied('The dogs\' bowls and the cat\'s toy.'), 'The dogs’ bowls and the cat’s toy.');
  assert.equal(tidied('rock \'n\' roll in the \'90s, \'tis true'), 'rock ’n’ roll in the ’90s, ’tis true');
  assert.equal(tidied('She said ---no. Wait.... what?'), 'She said —no. Wait…. what?');
  assert.equal(tidied('(\'quoted\') and ""'), '(‘quoted’) and “”');
  assert.equal(tidied('“Already” curly—fine…'), '“Already” curly—fine…');
});

test('tidy: never touches Serial Markdown markers, escapes, pictures or web addresses', () => {
  for (const line of ['* * *', '***', '---', '- - -', '  * * *  ']) assert.equal(tidied(line), line, `scene break ${line}`);
  // Quotes next to style markers open and close correctly; the markers stay put.
  assert.equal(tidied('*"Hi,"* he said -- quietly.'), '*“Hi,”* he said — quietly.');
  assert.equal(tidied('"*Wait*," she said. "**Stop**."'), '“*Wait*,” she said. “**Stop**.”');
  assert.equal(tidied('++"Under"++ it'), '++“Under”++ it');
  // Block markers keep their place.
  assert.equal(tidied('> "A letter," it read.'), '> “A letter,” it read.');
  assert.equal(tidied('# "Title" here'), '# “Title” here');
  // A picture's description is tidied; its file name never is.
  assert.equal(tidied('![A "map" of it](images/my--map...png)'), '![A “map” of it](images/my--map...png)');
  // Anything after a backslash is what the author asked for.
  assert.equal(tidied('A \\-\\- escaped and \\\\-- not'), 'A \\-\\- escaped and \\\\— not');
  // Web addresses, HTML-style comments and arrows stay as typed.
  assert.equal(tidied('See https://example.com/a--b...c "now" -- ok'), 'See https://example.com/a--b...c “now” — ok');
  assert.equal(tidied('A --> B <!-- x -->'), 'A --> B <!-- x -->');
  // Feet and inches, and four or more dashes, are left alone.
  assert.equal(tidied('He was 5\'10" tall, "really."'), 'He was 5\'10" tall, “really.”');
  assert.equal(tidied('A ---- B'), 'A ---- B');
});

test('tidy: reports each change, line by line, for the preview', () => {
  const r = E.tidy('a "b"\n* * *\nc--d\nplain');
  assert.equal(r.count, 3);
  assert.deepEqual(r.lines.map((l) => l.n), [1, 3]);
  assert.deepEqual(r.lines[1].parts, [{ t: 'c' }, { t: '—', was: '--' }, { t: 'd' }]);
  assert.equal(E.tidy('nothing to do').count, 0);
});

// The shape of parsed text (block and style types, scene and paragraph counts), without the words.
const shape = (nodes) => nodes.map((n) => (n.type === 'text' ? '' : `${n.type}(${shape(n.children || [])})`)).join('');

test('tidy: every example chapter keeps exactly the same structure', () => {
  const dirs = [path.join(__dirname, '..', 'examples', 'workspace')];
  const lib = path.join(__dirname, '..', 'examples', 'library');
  for (const n of fs.readdirSync(lib)) dirs.push(path.join(lib, n));
  let checked = 0;
  for (const dir of dirs) {
    for (const novel of fs.readdirSync(path.join(dir, 'novels'))) {
      const texts = path.join(dir, 'novels', novel, 'texts');
      for (const f of fs.readdirSync(texts)) {
        const before = fs.readFileSync(path.join(texts, f), 'utf8');
        const after = tidied(before);
        assert.equal(shape(md.parse(after)), shape(md.parse(before)), f);
        assert.deepEqual(md.lint(after).map((p) => p.message), md.lint(before).map((p) => p.message), f);
        assert.equal(tidied(after), after, `${f}: tidying twice changes nothing more`);
        checked++;
      }
    }
  }
  assert.ok(checked > 20);
});

test('style markers: add and remove bold, italic and underline like a word processor', () => {
  const t = (s, a, b, m) => { const r = E.toggleMarker(s, a, b, m); return [r.text, r.text.slice(r.start, r.end)]; };
  assert.deepEqual(t('a word here', 2, 6, '**'), ['a **word** here', 'word']);
  assert.deepEqual(t('a **word** here', 4, 8, '**'), ['a word here', 'word']);
  assert.deepEqual(t('a **word** here', 2, 10, '**'), ['a word here', 'word'], 'selection including the markers');
  assert.deepEqual(t('a **word** here', 4, 8, '*'), ['a ***word*** here', 'word'], 'italic inside bold');
  assert.deepEqual(t('a ***word*** here', 5, 9, '*'), ['a **word** here', 'word']);
  assert.deepEqual(t('a ***word*** here', 5, 9, '**'), ['a *word* here', 'word']);
  assert.deepEqual(t('a word here', 4, 4, '*'), ['a *word* here', 'word'], 'caret inside a word styles the word');
  assert.deepEqual(t('a ++word++ here', 4, 8, '++'), ['a word here', 'word']);
  assert.deepEqual(t('a word  here', 1, 8, '++'), ['a ++word++  here', 'word'], 'spaces stay outside the markers');
  const empty = E.toggleMarker('a  b', 2, 2, '**');
  assert.equal(empty.text, 'a **** b');
  assert.equal(empty.start, 4);
  // Styles can't cross a blank line, so each paragraph gets its own pair; block markers stay first.
  assert.equal(t('# Heading\n\n> quote', 0, 18, '*')[0], '# *Heading*\n\n> *quote*');
  const both = t('one\n\ntwo', 0, 8, '**')[0];
  assert.equal(both, '**one**\n\n**two**');
  assert.equal(shape(md.parse(both)), 'paragraph(bold())paragraph(bold())');
});

test('find: match case, whole words, and straight quotes find curly ones', () => {
  const text = 'Wren met wren. Wrenna said “don’t”.\nWREN!';
  assert.equal(E.findAll(text, 'wren').length, 4);
  assert.equal(E.findAll(text, 'wren', { matchCase: true }).length, 1);
  assert.equal(E.findAll(text, 'wren', { wholeWord: true }).length, 3);
  assert.equal(E.findAll(text, '"don\'t"').length, 1);
  assert.equal(E.findAll(text, '').length, 0);
  assert.equal(E.findAll('a.b a+b (x)', 'a.b').length, 1, 'punctuation is literal, not a pattern');
  assert.equal(E.findAll('e'.repeat(100), 'e', {}, 10).length, 10, 'stops at the limit');
  assert.deepEqual(E.findAll('Ünïcödé ünïcödé', 'ÜNÏCÖDÉ').map((m) => m.start), [0, 8]);
  const at = text.indexOf('WREN');
  const c = E.context(text, at, at + 4);
  assert.equal(c.line, 2);
  assert.equal(c.match, 'WREN');
});

test('replace: keeps capitals, one at a time or all at once', () => {
  const text = 'Jon ran. jon sat. JON!';
  assert.deepEqual(E.replaceAll(text, 'jon', 'jonathan'), { text: 'Jonathan ran. jonathan sat. JONATHAN!', count: 3 });
  assert.equal(E.replaceAll(text, 'jon', 'JonB').text, 'JonB ran. JonB sat. JonB!', 'a replacement with its own capitals is used as typed');
  assert.equal(E.replaceAll(text, 'jon', 'Jo', { matchCase: true }).text, 'Jon ran. Jo sat. JON!');
  assert.equal(E.replaceAll('$1 and $&', '$1', '$$').text, '$$ and $&', 'replacements are literal');
  assert.equal(E.replaceOne(text, 9, 'jon', 'ed'), 'Jon ran. ed sat. JON!');
  assert.equal(E.replaceOne(text, 0, 'jon', 'ed'), 'Ed ran. jon sat. JON!');
  assert.equal(E.replaceOne(text, 5, 'jon', 'Ed'), null, 'no match there any more');
});
