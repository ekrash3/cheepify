// Discover: picks articles from the source catalog (data/sources.json) that fit what the person
// reads. Pure and unit-tested. The phone fetches and parses the feeds and scores closeness in
// meaning (CheepifyDiscover.swift); this turns that into a short, varied list with reasons.

const DAY = 864e5;
const STOP = new Set(('a an and are as at be been but by can could did do does for from get had has have he her his how i if in into is it its just like make makes may more most my new no not now of off on one or our out over say says she should so some than that the their them then there these they this those to too two up us was we were what when where which who why will with would you your after all about also any back before being between both during each even ever first last many much must never next only other own part people really same still such take through under until very want way week well while year years day days part chapter article reading notes summary introduction conclusion case').split(' '));
const stem = w => w.replace(/(ies)$/, 'y').replace(/(sses)$/, 'ss').replace(/([^su])s$/, '$1').replace(/(ing|ed)$/, m => (w.length > 6 ? '' : m));
export function terms(text) {
  const out = new Set();
  for (const w of String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’]s\b/g, '').match(/[a-z][a-z0-9]{2,}/g) || []) if (!STOP.has(w)) out.add(stem(w));
  return out;
}

// Not good listening: live pages, video, podcasts, puzzles, shopping, and lists of links.
const NOT_READING = /\b(live updates?|live blog|as it happened|watch:|video:|podcast|crossword|wordle|connections (hint|answer)s?|spelling bee|sudoku|quiz|horoscope|coupons?|promo codes?|best deals|deals? of the|gift guide|on sale|% off|lottery|in pictures|photos of the (day|week)|cartoons?|newsletter|corrections?:|obituaries)\b|^(live|watch|listen)\b/i;
const NOT_PATH = /\/(live|video|videos|podcasts?|games|crosswords|gallery|shopping|coupons|av|sounds|iplayer)\//i;
export const listenable = it => !!(it.title && /^https?:\/\//.test(it.url || '')) && it.title.length >= 12 && !NOT_READING.test(it.title) && !NOT_PATH.test(it.url);

// One address for one article: no tracking, no fragment.
export function cleanUrl(u) {
  try {
    const x = new URL(u); x.hash = '';
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|at_|ns_|cmp|smid|mod$|ref$|rss|partner|emc|fbclid|gclid|traffic_source|taid|ito)/i.test(k)) x.searchParams.delete(k);
    return x.toString().replace(/\?$/, '');
  } catch { return u; }
}
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// What the person likes, newest first: a finished reading counts most, one left at the start least.
export function likesFrom(readings, now, max = 60) {
  return readings.filter(r => r.source !== 'sample' && r.source !== 'summary' && r.title).slice()
    .sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, max)
    .map(r => {
      const part = (r.pos || 0) / Math.max(1, (r.n || 1) - 1), age = (now - (r.updated || now)) / DAY;
      const weight = (r.done || part > 0.9 ? 1 : part > 0.1 ? 0.85 : age > 14 ? 0.45 : 0.7) * (0.6 + 0.4 * Math.exp(-age / 60));
      const heads = (r.outline || []).map(o => o.title).filter(t => t && t.length > 8).slice(0, 6).join('. ');
      return { id: r.id, title: r.title, text: `${r.title}. ${heads}`.slice(0, 400), weight };
    });
}

// Sources move with use: finishing or opening their articles raises them, dismissing lowers them.
export function sourceLean(source, state, readings) {
  const s = (state.src || {})[source.id] || {};
  const done = readings.filter(r => r.url && (host(r.url) === source.site || host(r.url).endsWith('.' + source.site)) && (r.done || (r.pos || 0) > 0.9 * (r.n || 1e9))).length;
  return Math.max(-1, Math.min(1, 0.25 * done + 0.12 * (s.opened || 0) - 0.2 * (s.no || 0)));
}

const jaccard = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n / Math.max(1, a.size + b.size - n); };
const percentile = values => { const s = values.slice().sort((a, b) => a - b); return v => { let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < v) lo = m + 1; else hi = m; } return s.length > 1 ? lo / (s.length - 1) : 0.5; }; };

// Everything worth ranking: newest first, one copy of each, nothing already handled.
export function candidates(items, state, now, perFeed = 15) {
  const seen = state.seen || {}, urls = new Set(), count = {}, out = [];
  for (const it of items.slice().sort((a, b) => (b.time || 0) - (a.time || 0))) {
    const url = cleanUrl(it.url), age = it.time ? (now - it.time) / DAY : 5, s = seen[url];
    if (!listenable(it) || age > 30 || age < -1 || urls.has(url)) continue;
    if (s && (s.out || s.days >= 3)) continue;
    const k = it.source + '|' + it.topic;
    if ((count[k] = (count[k] || 0) + 1) > perFeed) continue;
    urls.add(url); out.push({ ...it, url, age: Math.max(0, age) });
  }
  return out;
}

// closeness: per item { i: index into likes, c: cosine } from the phone, or null without it.
// { picks, pool }: the short list, and everything else worth showing, best first, for browsing by topic.
export const pick = (items, likes, opts) => plan(items, likes, opts).picks;
export function plan(items, likes, { closeness = null, sources, topics = {}, state = {}, readings = [], count = 10, wild = 2, wants = () => true } = {}) {
  if (!items.length) return { picks: [], pool: [] };
  const itemTerms = items.map(it => terms(it.title + ' ' + (it.summary || ''))), titleTerms = items.map(it => terms(it.title));
  const likeTerms = likes.map(l => terms(l.text));
  const df = new Map();
  for (const s of itemTerms) for (const w of s) df.set(w, (df.get(w) || 0) + 1);
  const idf = w => Math.log(1 + items.length / (1 + (df.get(w) || 0)));
  const src = new Map(sources.map(s => [s.id, s])), lean = new Map(sources.map(s => [s.id, sourceLean(s, state, readings)]));
  const close = closeness && closeness.length === items.length ? closeness : null;
  const pct = close ? percentile(close.map(x => x.c)) : null;
  const scored = items.map((it, n) => {
    let word = 0, wi = -1, shared = 0;
    likeTerms.forEach((lt, i) => {
      let s = 0, k = 0;
      for (const w of lt) if (itemTerms[n].has(w)) { s += idf(w); k++; }
      s = likes[i].weight * s / 12;
      if (s > word) { word = s; wi = i; shared = k; }
    });
    word = Math.min(1, word);
    const mean = close ? pct(close[n].c) ** 3 * (likes[close[n].i] ? likes[close[n].i].weight : 0) : 0;
    const fit = likes.length ? (close ? 0.55 * mean + 0.45 * word : word) : 0;
    // The reason names a reading only when the match is plain: shared words, or among the closest few.
    const why = shared >= 2 ? wi : close && pct(close[n].c) > 0.97 && likes[close[n].i] ? close[n].i : -1;
    const fresh = Math.exp(-it.age / 6);
    return { ...it, fit, why, terms: titleTerms[n], score: fit + (wants(it.topic) ? 0 : -0.3) + ((src.get(it.source) || {}).pay === 'paid' ? 0.08 : 0) + 0.22 * fresh + 0.2 * (lean.get(it.source) || 0) + ((it.summary || '').length > 80 ? 0.03 : 0) };
  }).sort((a, b) => b.score - a.score);
  const out = [], per = {}, per2 = {}, whys = {};
  const take = (it, reason, srcCap, topicCap) => {
    if ((per[it.source] || 0) >= srcCap || (per2[it.topic] || 0) >= topicCap) return false;
    if (it.why >= 0 && (whys[it.why] || 0) >= 3) return false;
    if (out.some(o => o.url === it.url || jaccard(o.terms, it.terms) > 0.45)) return false;
    per[it.source] = (per[it.source] || 0) + 1; per2[it.topic] = (per2[it.topic] || 0) + 1;
    if (it.why >= 0) whys[it.why] = (whys[it.why] || 0) + 1;
    out.push({ ...it, reason }); return true;
  };
  const main = Math.max(1, count - wild);
  for (const it of scored) { if (out.length >= main) break; take(it, it.why >= 0 ? `Because you read ${likes[it.why].title}` : `New in ${topics[it.topic] || it.topic}`, 2, likes.length ? 4 : 2); }
  // Wildcards: fresh, from topics the list doesn't have yet.
  const have = new Set(out.map(o => o.topic));
  for (const it of scored.filter(x => !have.has(x.topic)).sort((a, b) => a.age - b.age)) {
    if (out.length >= count) break;
    if (!have.has(it.topic) && take({ ...it, why: -1 }, 'Something different', 1, 1)) have.add(it.topic);
  }
  for (const it of scored) { if (out.length >= count) break; take({ ...it, why: -1 }, `New in ${topics[it.topic] || it.topic}`, 2, 5); }
  // Wildcards sit inside the list, not at the bottom where nobody looks.
  const wilds = out.filter(o => o.reason === 'Something different'), rest = out.filter(o => o.reason !== 'Something different');
  wilds.forEach((w, i) => rest.splice(Math.min(rest.length, 3 + i * 4), 0, w));
  const dress = ({ terms: _t, fit: _f, why: _w, summary, age: _a, ...o }) => ({ ...o, sum: (summary || '').slice(0, 160), score: Math.round(o.score * 1000) / 1000, name: (src.get(o.source) || {}).name || '', pay: (src.get(o.source) || {}).pay || 'free' });
  // The pool: up to 200 a topic, at most 15 from one publication, each story once.
  const pool = [], byTopic = {}, bySource = {}, taken = new Set(rest.map(o => o.url));
  for (const it of scored) {
    const t = byTopic[it.topic] ||= [], k = it.topic + '|' + it.source;
    if (taken.has(it.url) || t.length >= 200 || (bySource[k] || 0) >= 15) continue;
    if (t.some(o => jaccard(o.terms, it.terms) > 0.45) || rest.some(o => jaccard(o.terms, it.terms) > 0.45)) continue;
    bySource[k] = (bySource[k] || 0) + 1; t.push(it); pool.push(it);
  }
  return { picks: rest.map(dress), pool: pool.map(dress) };
}

// Search as you type: every word must start a word in the headline, summary, publication or topic.
// Headline matches come first. When no article has every word, `close` marks the nearest ones.
const plainWords = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || [];
export function search(items, query, topics = {}, max = 60) {
  const all = plainWords(query), some = all.filter(w => w.length > 1 && !STOP.has(w)), q = some.length ? some : all.filter(w => w.length > 1);
  if (!q.length) return { hits: [], close: false };
  // Short words match whole (AI isn't air); longer ones match from the start, in any number or tense.
  const has = (words, w) => { const s = w.length > 4 ? stem(w) : w; return words.some(x => (w.length < 4 ? x === w || x === w + 's' : x.startsWith(s))); };
  const found = [];
  for (const it of items) {
    const title = plainWords(it.title), rest = plainWords(`${it.sum || ''} ${it.name} ${topics[it.topic] || ''}`);
    let n = 0, inTitle = 0;
    for (const w of q) { const t = has(title, w); if (t) inTitle++; if (t || has(rest, w)) n++; }
    if (n) found.push({ it, n, rank: inTitle * 2 + (it.score || 0) });
  }
  const best = Math.max(0, ...found.map(f => f.n));
  return { hits: found.filter(f => f.n === best).sort((a, b) => b.rank - a.rank).slice(0, max).map(f => f.it), close: best > 0 && best < q.length };
}

// Which articles can be played. A subscription the person hasn't signed in to still has free
// articles: those are kept once the publisher's own label says so. `free` is url -> { f, w }.
// A mixed site whose checked articles are nearly all locked shows only the ones known to be free.
export function mostlyLocked(items, free) {
  const n = {}, out = new Set();
  for (const it of items) { const f = (free[it.url] || {}).f; if (f == null) continue; const c = n[it.source] ||= [0, 0]; c[0]++; if (f === 'no') c[1]++; }
  for (const [s, [all, no]] of Object.entries(n)) if (all >= 4 && no / all >= 0.75) out.add(s);
  return out;
}
export const playable = (it, src, free, full, locked = new Set()) => { const f = (free[it.url] || {}).f; return full(src) || src.pay === 'free' || (src.pay === 'paid' || locked.has(src.id) ? f === 'yes' : f !== 'no'); };
// The articles whose label is worth reading: the newest few per publication that aren't known yet.
export function toCheck(items, byId, free, full, max = 320) {
  const n = {}, out = [];
  for (const it of items) {
    const s = byId.get(it.source); if (!s || s.pay === 'free' || full(s)) continue;
    n[s.id] = (n[s.id] || 0) + 1;
    if (n[s.id] <= (s.pay === 'paid' ? 20 : 8) && !free[it.url]) out.push(it.url);
  }
  return out.slice(0, max);
}

// Notes that these were shown today. After three days on the list unopened, an article goes.
export function markShown(state, picks, now) {
  const day = Math.floor(now / DAY), seen = { ...(state.seen || {}) };
  for (const p of picks) { const s = seen[p.url] || { days: 0 }; if (s.last !== day) seen[p.url] = { ...s, days: s.days + 1, last: day }; }
  for (const k of Object.keys(seen)) if (day - (seen[k].last || 0) > 45) delete seen[k];
  return { ...state, seen };
}
export function markOut(state, item, how, now) {
  const seen = { ...(state.seen || {}) }, src = { ...(state.src || {}) }, s = src[item.source] || {};
  seen[item.url] = { ...(seen[item.url] || { days: 1 }), out: true, last: Math.floor(now / DAY) };
  src[item.source] = { ...s, [how]: (s[how] || 0) + 1 };
  return { ...state, seen, src };
}
