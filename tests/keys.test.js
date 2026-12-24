'use strict';
// Enter, Backspace and pasting in the chapter editor (lib/editing.js): nobody should need to know that a
// blank line starts a paragraph.
const { test } = require('node:test');
const assert = require('node:assert');
const E = require('../lib/editing');

const press = (fn, before, after = '', opts) => { const v = before + after; const r = fn(v, before.length, before.length, opts); return r ? `${v.slice(0, r.from)}${r.insert}|${v.slice(r.to)}` : `${before}|${after}`; };

test('Enter starts a new paragraph, once', () => {
  assert.equal(press(E.enterAt, 'One.'), 'One.\n\n|');
  assert.equal(press(E.enterAt, 'One. ', 'Two.'), 'One. \n\n|Two.');
  assert.equal(press(E.enterAt, 'One.\n\n'), 'One.\n\n|', 'pressing it again leaves no hole');
  assert.equal(press(E.enterAt, 'One.\n'), 'One.\n\n|');
  assert.equal(press(E.enterAt, ''), '|');
  assert.deepEqual(E.enterAt('One two three', 3, 7), { from: 3, to: 7, insert: '\n\n' });
});
test('Shift+Enter ends the line, not the paragraph', () => {
  assert.equal(press(E.enterAt, 'Roses are red', '', { shift: true }), 'Roses are red\\\n|');
  assert.equal(press(E.enterAt, '> Dear Wren', '', { shift: true }), '> Dear Wren\\\n> |');
});
test('Enter in a letter stays in the letter; on an empty line it leaves it', () => {
  assert.equal(press(E.enterAt, 'She read:\n\n> Dear Wren,'), 'She read:\n\n> Dear Wren,\n>\n> |');
  assert.equal(press(E.enterAt, 'She read:\n\n> Dear Wren,\n>\n> '), 'She read:\n\n> Dear Wren,\n\n|');
});
test('Backspace joins two paragraphs in one press', () => {
  assert.equal(press(E.backAt, 'One.\n\n', 'Two.'), 'One.|Two.');
  assert.equal(press(E.backAt, '> One.\n>\n> ', 'Two.'), '> One.|Two.');
  assert.equal(E.backAt('One.', 4, 4), null);
  assert.equal(E.backAt('One.\n\nTwo.', 0, 6), null, 'a selection is deleted as usual');
});
test('pasted text keeps its paragraphs', () => {
  assert.equal(E.pasted('“Who’s there?”\nNobody answered.\r\nThe door moved.'), '“Who’s there?”\n\nNobody answered.\n\nThe door moved.');
  assert.equal(E.pasted('One.\n\nTwo.'), 'One.\n\nTwo.');
  assert.equal(E.pasted('Roses are red\\\nViolets are blue'), 'Roses are red\\\nViolets are blue');
  assert.equal(E.pasted('> Dear Wren\n> Come home'), '> Dear Wren\n> Come home');
  const cut = Array.from({ length: 6 }, (_, i) => `This line of an old e-mail was cut at about seventy characters, ${i}`).join('\n');
  assert.equal(E.pasted(cut), cut, 'lines cut at a fixed width stay together');
  assert.equal(E.looseLines('One.\n\nTwo.'), 0);
  assert.equal(E.looseLines('One.\nTwo.\nThree.'), 2);
});

test('bold looks bold while writing, and its marks fade', () => {
  const Editing = require('../lib/editing');
  const see = (text) => Editing.styled(text).map((x) => [text.slice(x.start, x.end), x.cls]);
  assert.deepStrictEqual(see('The **first** line, *so* he ++said++.'), [['**', 'm'], ['first', 'b'], ['**', 'm'], ['*', 'm'], ['so', 'i'], ['*', 'm'], ['++', 'm'], ['said', 'u'], ['++', 'm']]);
  assert.deepStrictEqual(see('***Both*** and **bold *and* slanted**'), [['***', 'm'], ['Both', 'b i'], ['***', 'm'], ['**', 'm'], ['bold ', 'b'], ['*', 'm'], ['and', 'b i'], ['*', 'm'], [' slanted', 'b'], ['**', 'm']]);
  assert.deepStrictEqual(see('2 * 3 * 4, 5 ** 6, an open *star\n\nNext* one'), []);
  assert.deepStrictEqual(see('## A letter\nDear you'), [['## ', 'm'], ['A letter\n', 'h']]);
  assert.deepStrictEqual(see('One.\n\n* * *\n\nTwo.'), [['* * *', 'm']]);
  const long = 'She *ran*. '.repeat(3000);
  const t = Date.now(); Editing.styled(long); assert.ok(Date.now() - t < 400, 'quick enough to run on every key');
});
