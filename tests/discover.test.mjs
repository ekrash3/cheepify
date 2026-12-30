import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { terms, listenable, cleanUrl, likesFrom, candidates, pick, plan, playable, toCheck, mostlyLocked, search, markShown, markOut } from '../app/js/discover.js';
const now = Date.UTC(2026, 11, 26), H = 36e5, cat = JSON.parse(fs.readFileSync('app/data/sources.json', 'utf8'));
const S = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, name: id.toUpperCase(), site: id + '.test', pay: 'free', feeds: [] }));
const T = { world: 'World', science: 'Science', business: 'Business', culture: 'Culture' };
const mk = (title, source, topic, h = 5, n = title) => ({ title, url: `https://${source}.test/${encodeURIComponent(n)}`, summary: '', time: now - h * H, source, topic });
const like = (title, x = {}) => ({ id: title, title, n: 100, pos: 99, updated: now, ...x });

test('the catalog is well formed', () => {
  assert.equal(new Set(cat.sources.map(s => s.id)).size, cat.sources.length);
  const urls = cat.sources.flatMap(s => s.feeds.map(f => f.url));
  assert.equal(new Set(urls).size, urls.length);
  for (const s of cat.sources) { assert.ok(['free', 'some', 'paid'].includes(s.pay), s.id); assert.ok(s.feeds.length); for (const f of s.feeds) { assert.match(f.url, /^https:\/\/|^http:\/\/feeds\.harvardbusiness\.org\//); assert.ok(cat.topics[f.topic], f.topic); } }
});
test('live pages, video, puzzles and shopping are left out', () => {
  for (const t of ['Election live updates: results', 'Watch: a volcano erupts today', 'Wordle hints for December 26', 'The best deals of the week on TVs']) assert.ok(!listenable({ title: t, url: 'https://a.test/x' }), t);
  assert.ok(!listenable({ title: 'A normal headline here', url: 'https://a.test/video/x' }));
  assert.ok(listenable({ title: 'Why we live longer than our grandparents', url: 'https://a.test/x' }));
});
test('one address per article', () => assert.equal(cleanUrl('https://a.test/x?utm_source=rss&id=4#top'), 'https://a.test/x?id=4'));
test('terms ignore filler and plurals', () => assert.deepEqual([...terms("The firm's strategies and markets")], ['firm', 'strategy', 'market']));
test('candidates: no repeats, nothing old, nothing handled or shown three days', () => {
  const its = [mk('Fresh article one', 'a', 'world'), { ...mk('Fresh article one', 'a', 'world'), url: 'https://a.test/Fresh%20article%20one?utm_x=1' }, mk('An ancient article', 'a', 'world', 24 * 60), mk('A dismissed article', 'b', 'world'), mk('Shown for three days', 'c', 'world')];
  let st = markOut({}, its[3], 'no', now);
  for (let d = 3; d > 0; d--) st = markShown(st, [its[4]], now - d * 24 * H);
  assert.deepEqual(candidates(its, st, now).map(x => x.title), ['Fresh article one']);
});
test('a match comes first and names the reading; wildcards bring in another topic', () => {
  const its = [mk('How firms choose a competitive strategy in crowded markets', 'a', 'business', 40)];
  for (let i = 0; i < 12; i++) its.push(mk(`Parliament debate ${'abcdefghijkl'[i]}${i} harbor vote${i} ruling${i}`, 'bcd'[i % 3], 'world', i + 1));
  its.push(mk('Coral reefs recover off Queensland', 'e', 'science', 9), mk('A painter returns to Lisbon', 'f', 'culture', 9));
  const out = pick(candidates(its, {}, now), likesFrom([like('What Is Strategy: competitive positions and firms')], now), { sources: S, topics: T, count: 6 });
  assert.equal(out[0].source, 'a'); assert.match(out[0].reason, /^Because you read What Is Strategy/);
  assert.deepEqual(out.filter(o => o.reason === 'Something different').map(o => o.topic).sort(), ['culture', 'science']);
  const per = {}; out.forEach(o => { per[o.source] = (per[o.source] || 0) + 1; }); assert.ok(Math.max(...Object.values(per)) <= 2);
});
test('meaning can match without shared words, and the same story runs once', () => {
  const its = candidates([mk('Octopus brains hold a surprise', 'a', 'science'), mk('Senate passes the budget bill tonight', 'b', 'world', 1), mk('Senate passes the budget bill at last', 'c', 'world', 2)], {}, now);
  const closeness = its.map(it => ({ i: 0, c: /Octopus/.test(it.title) ? 0.8 : 0.1 }));
  const out = pick(its, likesFrom([like('Animal minds')], now), { closeness, sources: S, topics: T, count: 5 });
  assert.match(out[0].title, /Octopus/); assert.equal(out[0].reason, 'Because you read Animal minds');
  assert.equal(out.filter(o => /Senate/.test(o.title)).length, 1);
});
test('no readings yet: a varied, fresh list', () => {
  const its = []; for (const [i, t] of Object.keys(T).entries()) for (let k = 0; k < 5; k++) its.push(mk(`Topic${i}${k} alpha${i}${k} beta${i}${k}`, S[(i + k) % 6].id, t, k + 1));
  const out = pick(candidates(its, {}, now), [], { sources: S, topics: T, count: 8 });
  assert.equal(out.length, 8); assert.equal(new Set(out.map(o => o.topic)).size, 4); assert.ok(out.every(o => !/Because/.test(o.reason)));
});
test('a dismissed source sinks', () => {
  const its = candidates([mk('Alpha bravo charlie delta', 'a', 'world'), mk('Echo foxtrot golf hotel', 'b', 'world', 6)], {}, now);
  assert.equal(pick(its, [], { sources: S, topics: T })[0].source, 'a');
  assert.equal(pick(its, [], { sources: S, topics: T, state: { src: { a: { no: 3 } } } })[0].source, 'b');
});
test('the pool holds the rest by topic: no picks, no repeats, fifteen a publication', () => {
  const its = []; for (let i = 0; i < 40; i++) its.push(mk(`Word${i}a word${i}b word${i}c word${i}d`, S[i % 4].id, i % 2 ? 'world' : 'science', i % 20));
  const { picks, pool } = plan(candidates(its, {}, now), [], { sources: S, topics: T });
  const p = new Set(picks.map(x => x.url)); assert.ok(pool.length > 10 && pool.every(x => !p.has(x.url) && x.name));
  assert.equal(new Set(pool.map(x => x.url)).size, pool.length);
  const c = {}; pool.forEach(x => { const k = x.topic + x.source; c[k] = (c[k] || 0) + 1; }); assert.ok(Math.max(...Object.values(c)) <= 15);
});
test('subscriptions show only labelled free articles; mixed sites drop the locked ones', () => {
  const free = { a: { f: 'yes' }, b: { f: 'no' }, c: { f: '' } }, none = () => false;
  const see = (pay, full = none) => ['a', 'b', 'c', 'd'].filter(url => playable({ url }, { pay }, free, full)).join('');
  assert.equal(see('paid'), 'a'); assert.equal(see('some'), 'acd'); assert.equal(see('free'), 'abcd'); assert.equal(see('paid', () => true), 'abcd');
  const by = new Map([['p', { id: 'p', pay: 'paid' }], ['f', { id: 'f', pay: 'free' }]]);
  const its = Array.from({ length: 14 }, (_, i) => ({ source: i % 2 ? 'f' : 'p', url: 'u' + i }));
  assert.deepEqual(toCheck(its, by, { u0: { f: 'no' } }, none), ['u2', 'u4', 'u6', 'u8', 'u10', 'u12']); assert.deepEqual([...mostlyLocked([1, 2, 3, 4].map(i => ({ source: 'm', url: 'm' + i })), { m1: { f: 'no' }, m2: { f: 'no' }, m3: { f: 'no' }, m4: { f: 'yes' } })], ['m']); assert.equal(playable({ url: 'z' }, { id: 'm', pay: 'some' }, {}, none, new Set(['m'])), false); assert.deepEqual(toCheck(its, by, {}, () => true), []);
});
test('search: every word, whole short words, headline first, closest otherwise', () => {
  const A = (title, sum, x = {}) => ({ title, sum, name: 'Aeon', topic: 'science', score: 0, ...x });
  const its = [A('Fresh air in the city', ''), A('A quiet year', 'How AI changes work'), A('AI at work', ''), A('Election night', '', { name: 'History', topic: 'us' }), A('Pokémon turns thirty', '')];
  const s = q => search(its, q, { us: 'US and politics', science: 'Science' }).hits.map(x => x.title);
  assert.deepEqual(s('ai'), ['AI at work', 'A quiet year']); assert.deepEqual(s('elections'), ['Election night']); assert.deepEqual(s('politics'), ['Election night']);
  assert.deepEqual(s('pokemon'), ['Pokémon turns thirty']); assert.deepEqual(s('a'), []); assert.deepEqual(s('zzz'), []);
  const c = search(its, 'election zebra', {}); assert.equal(c.close, true); assert.equal(c.hits.length, 1);
});
