import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocrFixer, ocrCleanup, wordTest, bloomParams, bloomAdd } from '../app/js/ocr-fix.js';
import { speakable } from '../app/js/speak.js';
import { skip, head } from '../app/js/text.js';

// A small dictionary, stored the way words.bin is (base forms; the test adds endings).
const DICT = ['from', 'how', 'company', 'value', 'competitive', 'system', 'the', 'a', 'of', 'is', 'it', 'and', 'that', 'every', 'one', 'other',
  'firm', 'activity', 'strategy', 'full', 'service', 'effectiveness', 'operational', 'attractive', 'far', 'for', 'net', 'intel', 'net', 'positive', 'feedback',
  'serve', 'require', 'need', 'many', 'customer', 'few', 'broad', 'high', 'tech', 'cast', 'cost', 'quality', 'both', 'bath'];
function dict(words) {
  const { m, k } = bloomParams(words.length, 0.001);
  const bits = new Uint8Array(Math.ceil(m / 8));
  for (const w of words) bloomAdd(bits, m, k, w);
  const head = new Uint8Array(12);
  new TextEncoder().encodeInto('CHW1', head);
  new DataView(head.buffer).setUint32(4, m, true); new DataView(head.buffer).setUint32(8, k, true);
  const all = new Uint8Array(12 + bits.length); all.set(head); all.set(bits, 12);
  return wordTest(all);
}
const isWord = dict(DICT);
const doc = Array(6).fill('Every company is different from the other companies, and how its system serves customers requires a competitive edge.').join(' ');

test('the word test knows base forms and their endings', () => {
  assert.ok(isWord('company') && isWord('companies') && isWord('systems') && isWord('served') && isWord('serving'));
  assert.ok(!isWord('compames') && !isWord('svstem'));
});

test('misread words are fixed only to real words the document uses', () => {
  const { fix } = ocrFixer([doc], isWord);
  assert.equal(fix('But fram a competitive standpoint, compames haw their svstem.'), 'But from a competitive standpoint, companies how their system.');
  // Real words stay, even when a frequent word is one letter away ("far" / "for", "cast" / "cost").
  assert.equal(fix('far from the cast'), 'far from the cast');
  // Names lose or gain no letters; contractions stay whole.
  assert.equal(fix('Wintel and Intel wouldn’t'), 'Wintel and Intel wouldn’t');
  // A misread capital doesn't stay capital.
  assert.equal(fix('positioning Tequires'), 'positioning requires');
});

test('bullets, Roman numerals and hyphens are cleaned up', () => {
  const { fix } = ocrFixer([doc, 'full service'], isWord);
  assert.equal(fix('« serving few needs of many customers ¢ serving broad needs'), 'serving few needs of many customers; serving broad needs');
  assert.equal(fix('e Apple has boosted value.'), 'Apple has boosted value.');
  assert.equal(fix('ll. Strategy Rests on Unique Activities'), 'II. Strategy Rests on Unique Activities');
  assert.equal(fix('ill. A Sustainable Strategic Position'), 'III. A Sustainable Strategic Position');
  assert.equal(fix('|. Operational Effectiveness'), 'I. Operational Effectiveness');
  assert.equal(fix('1. A numbered point'), '1. A numbered point');
  // A line-end hyphen (marked U+2060 by the PDF reader): joined into a word, kept in a compound.
  assert.equal(fix('operational ef-⁠fectiveness and full-⁠service'), 'operational effectiveness and full-service');
  assert.equal(fix('high- tech and price- and quality'), 'high-tech and price- and quality');
  assert.equal(fix('an attrac tive offer'), 'an attractive offer');
});

test('cleanup covers skipped text and headings, and leaves words alone without a dictionary', () => {
  const out = ocrCleanup([head('ll. Strategy'), doc, skip('aside', 'fram the svstem')], isWord);
  assert.equal(out[0].head, 'II. Strategy');
  assert.equal(out[2].text, 'from the system');
  const none = ocrCleanup([doc, 'fram ll. x'], null);
  assert.equal(none[1], 'fram ll. x');
});

test('reprint and order numbers are read digit by digit', () => {
  assert.equal(speakable('Reprint 96608'), 'Reprint nine six six zero eight');
  assert.equal(speakable('Product #5541'), 'Product number five five four one');
  assert.equal(speakable('sales of 96608 units'), 'sales of ninety-six thousand six hundred eight units');
});

test('a drop cap the OCR missed is put back only when one letter makes a word', async () => {
  const { dropCap } = await import('../app/js/ocr-fix.js');
  const words = new Set(['some', 'companies', 'the', 'he', 'and']);
  const real = w => words.has(w);
  assert.equal(dropCap('ome companies are far more profitable.', real), 'Some companies are far more profitable.');
  assert.equal(dropCap('he market grew.', real), null);       // "he" is a word: leave it
  assert.equal(dropCap('xqz is odd.', real), null);           // no letter makes a word
});
