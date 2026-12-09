import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable as sp, cardinal, ordinal, year, roman } from '../app/js/speak.js';

test('number words', () => {
  assert.equal(cardinal(0), 'zero');
  assert.equal(cardinal(42), 'forty-two');
  assert.equal(cardinal(1234567), 'one million two hundred thirty-four thousand five hundred sixty-seven');
  assert.equal(ordinal(21), 'twenty-first');
  assert.equal(ordinal(12), 'twelfth');
  assert.equal(ordinal(40), 'fortieth');
  assert.equal(year(1985), 'nineteen eighty-five');
  assert.equal(year(1905), 'nineteen oh five');
  assert.equal(year(1900), 'nineteen hundred');
  assert.equal(year(2005), 'two thousand five');
  assert.equal(year(2021), 'twenty twenty-one');
  assert.equal(roman('XIV'), 14);
  assert.equal(roman('IIII'), null);
});

test('numbers, decimals, thousands, leading zeros', () => {
  assert.equal(sp('It had 42 stores.'), 'It had forty-two stores.');
  assert.equal(sp('About 1,234 units.'), 'About one thousand two hundred thirty-four units.');
  assert.equal(sp('Pi is 3.14.'), 'Pi is three point one four.');
  assert.equal(sp('Code 007 works.'), 'Code zero zero seven works.');
  assert.equal(sp('A B2B firm in Q4 with MP3 files.'), 'A B2B firm in Q4 with MP3 files.');
});

test('years, decades and year ranges', () => {
  assert.equal(sp('In 1985 it began.'), 'In nineteen eighty-five it began.');
  assert.equal(sp('By 2010 it was large.'), 'By twenty ten it was large.');
  assert.equal(sp('From 1990-1995 and 2005–07.'), 'From nineteen ninety to nineteen ninety-five and two thousand five to two thousand seven.');
  assert.equal(sp('The 1990s and the ’80s.'), 'The nineteen nineties and the eighties.');
});

test('ranges, but not chains or codes', () => {
  assert.equal(sp('See pp. 220–248.'), 'See pages two hundred twenty to two hundred forty-eight.');
  assert.equal(sp('Lotus 1-2-3 won.'), 'Lotus 1-2-3 won.'.replace('1-2-3', 'one-two-three').replace('one-two-three', sp('1-2-3')));
  assert.ok(!/to/.test(sp('Lotus 1-2-3 won.')));
  assert.ok(/COVID-nineteen/.test(sp('COVID-19 spread.')));
});

test('percentages, money and multipliers', () => {
  assert.equal(sp('It grew 12.5% to $4.2 billion, about 3x the average.'), 'It grew twelve point five percent to four point two billion dollars, about three times the average.');
  assert.equal(sp('A $19.99 plan.'), 'A nineteen dollars and ninety-nine cents plan.');
  assert.equal(sp('$11,000,000 in sales.'), 'eleven million dollars in sales.');
  assert.equal(sp('Only $1 each.'), 'Only one dollar each.');
  assert.equal(sp('Costs of £1.50 and €5m.'), 'Costs of one pound and fifty pence and five million euros.');
  assert.equal(sp('A 5-10% rise.'), 'A five to ten percent rise.');
});

test('units', () => {
  assert.equal(sp('It is 5 km away and weighs 3.2kg at 70°F.'), 'It is five kilometers away and weighs three point two kilograms at seventy degrees Fahrenheit.');
});

test('dates and times', () => {
  assert.equal(sp('On July 15, 2014 it opened.'), 'On July fifteenth, twenty fourteen it opened.');
  assert.equal(sp('On 15 July 2014.'), 'On the fifteenth of July, twenty fourteen.');
  assert.equal(sp('Due 4/15/2004.'), 'Due April fifteenth, two thousand four.');
  assert.equal(sp('Filed 2014-12-31.'), 'Filed December thirty-first, twenty fourteen.');
  assert.equal(sp('In March 2011 sales fell.'), 'In March twenty eleven sales fell.');
  assert.equal(sp('Meet at 10:30 am or 3 pm, not 9:05 or 12:00.'), "Meet at ten thirty a m or three p m, not nine oh five or twelve o'clock.");
});

test('abbreviations', () => {
  assert.equal(sp('Porter et al. found it, e.g. in Fig. 3 and Ch. 2, p. 4.'), 'Porter et al found it, for example, in Figure three and Chapter two, page four.');
  assert.equal(sp('Coke vs. Pepsi, i.e. cola.'), 'Coke versus Pepsi, that is, cola.');
  assert.equal(sp('Dr. Smith on St. Patrick’s Day on Main St. in town.'), 'Doctor Smith on Saint Patrick’s Day on Main Street in town.');
  assert.equal(sp('Item No. 5, etc.'), 'Item number five, et cetera');
});

test('roman numerals', () => {
  assert.equal(sp('Chapter IV begins after Part II.'), 'Chapter four begins after Part two.');
  assert.equal(sp('After World War II and Henry VIII.'), 'After World War two and Henry the Eighth.');
  assert.equal(sp('IV. Results'), 'four. Results');
  assert.equal(sp('See Appendix C and I think so.'), 'See Appendix C and I think so.');
  assert.equal(sp('A Type I error.'), 'A Type one error.');
});

test('leaves ordinary prose alone', () => {
  const s = 'Strategy is about making choices, trade-offs; it is about deliberately choosing to be different.';
  assert.equal(sp(s), s);
});

test('codes and phone numbers are read digit by digit', () => {
  assert.equal(sp('Call 310-555-1234.'), 'Call three one zero, five five five, one two three four.');
  assert.ok(sp('ISBN 978-0-14-196615-1.').startsWith('ISBN nine seven eight, zero, one four'));
});

test('section numbers and trailing zeros', () => {
  assert.equal(sp('See 2.1.1 Willingness to Pay.'), 'See two point one point one Willingness to Pay.');
  assert.equal(sp('A cost of $2.0 million and 3.50 units.'), 'A cost of two million dollars and three point five units.');
});

test('pronunciation list: whole words, any case, before normalization', async () => {
  const { applyPronunciations, speakable } = await import('../app/js/speak.js');
  const list = [{ from: 'Bourdieu', to: 'boor-DYUH' }, { from: 'Ghemawat', to: 'GEM-uh-wat' }, { from: 'C++', to: 'C plus plus' }];
  assert.equal(applyPronunciations('Bourdieu and bourdieu, not Bourdieus.', list), 'boor-DYUH and boor-DYUH, not Bourdieus.');
  assert.equal(applyPronunciations('Ghemawat (2010) uses C++.', list), 'GEM-uh-wat (2010) uses C plus plus.');
  assert.equal(speakable(applyPronunciations('Bourdieu wrote in 1979.', list)), 'boor-DYUH wrote in nineteen seventy-nine.');
  assert.equal(applyPronunciations('unchanged', []), 'unchanged');
});

test('editors\' markup in a manuscript is not read', () => {
  assert.equal(sp('Tsay [body] The conventional playbook'), 'Tsay The conventional playbook');
  assert.equal(sp('[Figure Title] The 3 Pillars'), 'The three Pillars');
  assert.equal(sp('[Sidebar:] A checklist'), 'A checklist');
  assert.equal(sp('See [Smith] here.'), 'See [Smith] here.');
});
