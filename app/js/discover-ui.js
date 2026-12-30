// The Discover tab (iPhone app). Top picks, then a few articles per topic; a topic opens in full,
// sorted by match, newest or publication. The ranking itself is discover.js.
import { candidates, likesFrom, plan, markShown, markOut, cleanUrl, playable, toCheck, mostlyLocked, search } from './discover.js';

const KEY = 'cheepify-discover', STALE = 4 * 36e5;
export async function createDiscover({ plugin, box, readings, add, addPage, esc, buzz = () => {}, slide = (el, k, f) => f(), flip: glide = (b, f) => f() }) {
  const { sources, topics, version } = await (await fetch('data/sources.json')).json();
  const byId = new Map(sources.map(s => [s.id, s]));
  let st = {}; try { st = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* the list still shows */ } };
  let busy = false, freeing = false, view = st.ready ? 'list' : 'setup1', note = '', bad = false, adding = '', stuck = null;
  let q = '', topic = '', sort = 'pub', allPicks = false, more = '';                       // the list
  let find = '', show = 'all', changed = false; const open = new Set();             // the sources
  const openPub = new Set();                                                        // publications opened in a topic
  // Everything starts on. A subscription the person doesn't have shows only its free articles.
  if (st.use && !st.subs) { st.subs = {}; for (const s of sources) if (s.pay === 'paid' && st.use[s.id]) { st.subs[s.id] = true; delete st.use[s.id]; } }
  const on = s => (st.use || {})[s.id] ?? true;
  const full = s => signed(s.id) || !!(st.subs || {})[s.id];
  const mine = () => Object.keys(st.topics || {});
  const wants = t => !mine().length || !!st.topics[t];
  const signed = id => !!(st.signed || {})[id];
  const topicOrder = () => Object.keys(topics).sort((a, b) => (mine().length ? wants(b) - wants(a) : 0));
  const az = (a, b) => a.name.replace(/^The /, '').localeCompare(b.name.replace(/^The /, ''));
  const age = t => { if (!t) return ''; const h = (Date.now() - t) / 36e5; return h < 1 ? 'just now' : h < 24 ? `${Math.round(h)}h ago` : h < 48 ? 'yesterday' : `${Math.round(h / 24)} days ago`; };
  const every = () => [...(st.list || []), ...(st.pool || [])];

  // ---- the list ----
  const row = (it, { why = false, pub = true } = {}) => {
    const u = esc(it.url), isMore = more === it.url;
    const bits = [pub ? esc(it.name) : '', age(it.time), it.words > 200 ? `${Math.max(1, Math.round(it.words / 175))} min` : '', it.pay === 'paid' && !full(byId.get(it.source)) ? 'Free article' : ''].filter(Boolean).join(' · ');
    return `<li class="r"><button class="open" data-dgo="${u}"${adding ? ' disabled' : ''}>${why ? `<span class="why">${esc(it.reason)}</span>` : ''}<span class="t">${esc(it.title)}</span><span class="m">${adding === it.url ? 'Getting the article…' : bits}</span></button>`
      + `<button class="more" data-dmore="${u}" aria-expanded="${isMore}" aria-label="More for ${esc(it.title)}">⋯</button>`
      + (isMore ? `<span class="act"><button class="x" data-dlater="${u}">Add for later</button><button class="x" data-dno="${u}">Not for me</button><button class="x" data-dhide="${esc(it.source)}">Hide ${esc(it.name)}</button></span>` : '') + `</li>`;
  };
  const ul = (list, o) => `<ul class="lib">${list.map(it => row(it, o)).join('')}</ul>`;
  const inTopic = t => every().filter(it => it.topic === t).sort((a, b) => b.score - a.score);
  function results() {
    const { hits, close } = search(every(), q, topics);
    return (note ? `<p class="note${bad ? ' err' : ''}" role="status">${note}</p>` : '') + `<p class="dmeta" role="status">${hits.length ? close ? 'Nothing has every word. Closest matches:' : `${hits.length}${hits.length === 60 ? '+' : ''} article${hits.length === 1 ? '' : 's'}` : ''}</p>`
      + (hits.length ? ul(hits) : `<p class="empty">No recent articles on "${esc(q.trim())}". Try a broader word.</p>`);
  }
  const listView = () => `<div class="libhead"><h2>Discover</h2><button class="ghost sm" data-dpick="1">Sources</button></div>`
    + `<input class="field dfind" id="dq" type="search" enterkeyhint="search" placeholder="Search any topic" aria-label="Search articles" autocomplete="off" value="${esc(q)}"><div id="dl">${listBody()}</div>`;
  const stuckCard = () => (stuck ? `<div class="card" id="dstuck"><p><b>${esc(stuck.title)}</b></p><p>${esc(stuck.name)} only sent the start of this article. ${stuck.pay === 'free' ? '' : signed(stuck.source) ? 'You may need to sign in again.' : 'If you subscribe, sign in and it will play.'}</p><div class="row">${stuck.pay === 'free' ? '' : `<button class="pill sm" data-din="${esc(stuck.source)}">Sign in</button>`}<button class="ghost sm" data-dopen="1">Open the page</button><button class="ghost sm" data-dskip="1">Skip it</button></div></div>` : '');
  function listBody() {
    if (q.trim().length > 1) return stuckCard() + results();
    const picks = st.list || [], pool = st.pool || [], ts = topicOrder().filter(t => every().some(it => it.topic === t));
    if (topic && !ts.includes(topic)) topic = '';
    const chip = (t, l) => `<button class="chip" data-dt="${t}" aria-pressed="${topic === t}">${esc(l)}</button>`;
    let body;
    if (!topic) {
      const top = allPicks ? picks : picks.slice(0, 5);
      body = (picks.length ? `<div class="dsecw"><h3>Top picks</h3>${ul(top, { why: true })}${picks.length > 5 ? `<button class="linkish" data-dallp="1" aria-expanded="${allPicks}">${allPicks ? 'Show fewer' : `Show all ${picks.length}`}</button>` : ''}</div>` : '')
        + ts.map(t => { const l = pool.filter(it => it.topic === t); return l.length ? `<div class="dsecw"><button class="dsec" data-dt="${t}"><h3>${esc(topics[t])}</h3><span>See all ${inTopic(t).length} ›</span></button>${ul(l.slice(0, 3))}</div>` : ''; }).join('');
    } else {
      const l = inTopic(topic);
      body = `<div class="seg" role="group" aria-label="Sort by">${[['pub', 'Publication'], ['best', 'Best match'], ['new', 'Newest']].map(([k, n]) => `<button data-dsort="${k}" aria-pressed="${sort === k}">${n}</button>`).join('')}</div>`
        + (sort === 'pub' ? [...new Map(l.map(it => [it.source, byId.get(it.source)])).values()].filter(Boolean).sort(az).map(s => { const g = l.filter(it => it.source === s.id).sort((a, b) => b.time - a.time), k = topic + '|' + s.id, o = openPub.has(k); return `<div class="dgrp lib"><div class="fhead"><button class="caret" data-dpub="${k}" aria-expanded="${o}"><span class="tri" aria-hidden="true"${o ? ' style="transform:rotate(90deg)"' : ''}>›</span><span class="pub">${esc(s.name)}</span><span class="c">${g.length}</span></button></div>${o ? ul(g, { pub: false }) : ''}</div>`; }).join('')
          : ul(sort === 'new' ? l.sort((a, b) => b.time - a.time) : l));
    }
    return (ts.length ? `<nav class="dnav" aria-label="Topics"><div class="chips">${chip('', 'For you')}${ts.map(t => chip(t, topics[t])).join('')}</div></nav>` : '')
      + `<div class="dmeta"><span role="status" class="${bad ? 'err' : ''}">${busy ? 'Checking your publications…' : freeing ? 'Improving your picks…' : note || (st.at ? `Updated ${age(st.at)}` : '')}</span><button class="linkish" data-dscan="1"${busy ? ' disabled' : ''}>Refresh</button></div>`
      + stuckCard() + (busy && !every().length ? `<ul class="lib skel" aria-hidden="true">${'<li><i></i><i></i><i></i></li>'.repeat(6)}</ul>` : '') + body;
  }

  // ---- setup: two short steps ----
  const topicChips = () => `<div class="chips big">${Object.entries(topics).map(([t, l]) => `<button class="chip" data-dtop="${t}" aria-pressed="${!!(st.topics || {})[t]}">${esc(l)}</button>`).join('')}</div>`;
  const setup1 = () => `<h2>Discover</h2><p>Articles worth hearing, matched to what you read. What do you like to hear about?</p>${topicChips()}<div class="go"><button class="pill" data-dnext="1">Next</button></div>`;
  const setup2 = () => `<h2>Any subscriptions?</h2><p>Tap the ones you pay for. The rest still show their free articles, along with ${sources.filter(s => s.pay !== 'paid').length} other publications.</p><div class="chips">${sources.filter(s => s.pay === 'paid').sort(az).map(s => `<button class="chip" data-duse="${esc(s.id)}" aria-pressed="${!!(st.subs || {})[s.id]}">${esc(s.name)}</button>`).join('')}</div>`
    + `<p class="note">Your phone checks the publications directly. What you read stays on it.</p><div class="go"><button class="pill" data-don="1">Find articles</button><button class="ghost" data-dprev="1">Back</button></div>`;

  // ---- sources ----
  const status = s => { const err = st.errors || {}, down = s.feeds.filter(f => err[f.url]); return !on(s) || !down.length ? '' : down.length === s.feeds.length ? `Not working: ${err[down[0].url]}` : `${down.length} of ${s.feeds.length} feeds not working`; };
  const srow = s => `<div class="srow"><label class="ck"><input type="checkbox" data-dsrc="${esc(s.id)}"${on(s) ? ' checked' : ''}><span>${esc(s.name)}<span class="note">${[signed(s.id) ? 'Signed in' : { free: 'Free', some: 'Some free', paid: full(s) ? 'Subscription' : 'Free articles only' }[s.pay], esc(status(s))].filter(Boolean).join(' · ')}</span></span></label>`
    + (s.pay !== 'free' && on(s) ? (signed(s.id) ? `<button class="x" data-dout="${esc(s.id)}">Sign out</button>` : `<button class="ghost sm" data-din="${esc(s.id)}">Sign in</button>`) : '') + `</div>`;
  function sourceList() {
    const q = find.trim().toLowerCase();
    const hit = sources.filter(s => (!q || s.name.toLowerCase().includes(q)) && (show === 'all' || (show === 'sub' ? s.pay !== 'free' : !!status(s)))).sort(az);
    if (show === 'sub') hit.sort((a, b) => on(b) - on(a) || (b.pay === 'paid') - (a.pay === 'paid') || az(a, b));   // the ones to sign in to, first
    if (!hit.length) return `<p class="empty">${show === 'bad' && !q ? 'Everything is working.' : 'No publication matches.'}</p>`;
    if (q || show !== 'all') return hit.map(srow).join('');
    return Object.entries(topics).map(([t, l]) => {
      const g = hit.filter(s => s.feeds[0].topic === t), o = open.has(t);
      return g.length ? `<div class="dgrp lib"><div class="fold fhead${o ? ' expanded' : ''}"><button class="caret" data-dgrp="${t}" aria-expanded="${o}"><span class="tri" aria-hidden="true"${o ? ' style="transform:rotate(90deg)"' : ''}>›</span><span>${esc(l)}</span><span class="c">${g.filter(on).length} of ${g.length} on</span></button></div>${o ? g.map(srow).join('') : ''}</div>` : '';
    }).join('');
  }
  const sourcesView = () => `<div class="libhead"><h2>Sources</h2><button class="pill sm" data-dback="1">Done</button></div>`
    + `<input class="field dfind" id="dfind" type="search" placeholder="Search publications" aria-label="Search publications" autocomplete="off" value="${esc(find)}">`
    + `<div class="seg" role="group" aria-label="Show">${[['all', 'By topic'], ['sub', 'Sign-ins'], ['bad', 'Not working']].map(([k, n]) => `<button data-dshow="${k}" aria-pressed="${show === k}">${n}</button>`).join('')}</div>`
    + `<div id="dsl">${sourceList()}</div><div class="dsecw"><h3>Your topics</h3><p class="note">These come first in Discover.</p>${topicChips().replace(' big', '')}</div>`;

  function render() {
    const x = box.querySelector('.dnav .chips'), left = x ? x.scrollLeft : 0;
    box.hidden = false;
    // The search box stays as it is, so typing and the keyboard survive a refresh.
    const dl = view === 'list' && box.querySelector('#dl');
    if (dl) glide(dl, () => { dl.innerHTML = listBody(); });
    else box.innerHTML = { setup1, setup2, sources: sourcesView, list: listView }[view]();
    const n = box.querySelector('.dnav .chips'); if (n) n.scrollLeft = left;
  }
  const go = (v, from) => slide(box, from || 'right', () => { view = v; more = ''; render(); scrollTo(0, 0); });
  const say = (t, err) => { note = t; bad = !!err; render(); };

  async function scan() {
    if (busy) return;
    busy = true; stuck = null; note = ''; bad = false; if (view === 'list') render();
    try {
      const now = Date.now(), feeds = sources.filter(on).flatMap(s => s.feeds.map(f => ({ ...f, source: s.id })));
      if (!feeds.length) { note = 'Turn on a publication under Sources.'; bad = true; return; }
      const got = await plugin.scanFeeds({ feeds: feeds.map(f => ({ urls: [f.url, ...(f.alt || [])], ...(f.links ? { links: f.links } : {}) })) });
      const items = got.feeds.flatMap((r, i) => (r.items || []).map((it, n) => ({ ...it, time: it.time || now - 36e5 * (24 + n), source: feeds[i].source, topic: feeds[i].topic })));
      if (!items.length) { note = "Couldn't reach any publications. Check your connection."; bad = true; return; }
      st.errors = Object.fromEntries(got.feeds.filter(r => r.error).map(r => [r.url, r.error]));
      const lib = await readings(), have = new Set(lib.map(r => r.url && cleanUrl(r.url)).filter(Boolean));
      const all = candidates(items, st, now).filter(it => !have.has(it.url)), likes = likesFrom(lib, now);
      let close = new Map(), closeMs = 0, engine = '';
      st.free = Object.fromEntries(Object.entries(st.free || {}).filter(([, v]) => now - v.t < 30 * 864e5));
      const words = l => l.map(it => ({ ...it, words: (st.free[it.url] || {}).w || 0 }));
      const rank = () => { const locked = mostlyLocked(all, st.free), can = all.filter(it => playable(it, byId.get(it.source), st.free, full, locked)); return plan(can, likes, { closeness: close.size ? can.map(it => close.get(it.url) || { i: 0, c: -1 }) : null, sources, topics, state: st, readings: lib, wants }); };
      const first = rank();
      st = markShown({ ...st, list: words(first.picks), pool: words(first.pool), at: now, v: version }, first.picks, now);
      st.stats = { feeds: feeds.length, failed: Object.keys(st.errors).length, items: items.length, ranked: all.length, pool: st.pool.length, scanMs: got.ms, closeMs, meaning: !!close.size, engine, likes: likes.length };
      save();
      if (!first.picks.length) note = 'Nothing new right now.';
      // Shown now. Then, behind it: closeness in meaning (slow on some phones) and which articles are
      // free, by the publishers' own labels. The list is ranked again once, when both are in.
      const urls = toCheck(all, byId, st.free, full), before = new Set([...st.list, ...st.pool].map(it => it.url));
      const report = pages => { if (got.debug) plugin.libWrite({ path: '.discover.json', text: JSON.stringify({ at: new Date(now).toISOString(), version, stats: st.stats, feeds: got.feeds.map((r, i) => ({ s: feeds[i].source, t: feeds[i].topic, url: r.url, n: (r.items || []).length, e: r.error, eg: (r.items || []).slice(0, feeds[i].links ? 6 : 1).map(x => x.title) })), shown: every().reduce((n, it) => { n[it.source] = (n[it.source] || 0) + 1; return n; }, {}), free: urls.map((u, i) => ({ u, ...((pages || [])[i] || {}) })) }, null, 1) }).catch(() => {}); };
      report();
      const pre = new Map([...first.picks, ...first.pool].map((it, i) => [it.url, i])), near = all.slice().sort((a, b) => (pre.get(a.url) ?? 1e6) - (pre.get(b.url) ?? 1e6)).slice(0, 700);
      const meaning = !likes.length || !near.length ? Promise.resolve() : plugin.closeness({ items: near.map(it => `${it.title}. ${it.summary || ''}`.slice(0, 260)), likes: likes.map(l => l.text) }).then(c => {
        engine = c.engine || ''; closeMs = c.ms || 0;
        if (c.matches && c.matches.length === near.length) close = new Map(near.map((it, i) => [it.url, c.matches[i]]));
      }).catch(e => console.error(e));
      if (urls.length || likes.length) {
        freeing = true;
        Promise.all([urls.length ? plugin.checkFree({ urls }) : { pages: [], ms: 0 }, meaning]).then(([{ pages, ms }]) => {
          if (st.at !== now) return;   // a newer scan took over
          const by = new Map(all.map(it => [it.url, byId.get(it.source)]));
          urls.forEach((u, i) => { const p = pages[i] || {}; if (p.code === 200) st.free[u] = { f: p.free === 'yes' && by.get(u).pay === 'paid' && p.words < 200 ? 'no' : p.free, w: p.words || 0, t: now }; });
          const locked = mostlyLocked(all, st.free), gone = new Set(all.filter(it => !playable(it, byId.get(it.source), st.free, full, locked)).map(it => it.url)), acted = u => (st.seen[u] || {}).out;
          st.list = words(st.list.filter(it => !gone.has(it.url)));
          const next = rank(), ok = it => !acted(it.url) && on(byId.get(it.source));
          // New picks replace the first ones only while nobody is looking at them.
          const looking = !box.hidden && box.offsetParent && view === 'list', have2 = new Set(st.list.map(it => it.url));
          st.list = words(looking ? [...st.list, ...next.picks.filter(it => !have2.has(it.url) && ok(it)).slice(0, Math.max(0, first.picks.length - st.list.length))] : next.picks.filter(ok));
          const kept = new Set(st.list.map(it => it.url));
          st.pool = words([...next.picks, ...next.pool].filter(it => !kept.has(it.url) && ok(it)).sort((a, b) => b.score - a.score));
          st.stats = { ...st.stats, closeMs, engine, meaning: !!close.size, pool: st.pool.length, checked: urls.length, freeFound: st.pool.filter(it => it.pay === 'paid' && !before.has(it.url)).length, freeMs: ms };
          st = markShown(st, st.list, now); save(); report(pages);
        }).catch(e => console.error(e)).finally(() => { freeing = false; if (view === 'list' && !adding) render(); });
      }
    } catch (e) { console.error(e); note = "Couldn't look for articles. Tap Refresh to try again."; bad = true; }
    finally { busy = false; if (view === 'list') render(); }
  }
  const cut = f => { st.list = (st.list || []).filter(f); st.pool = (st.pool || []).filter(f); };
  function drop(it, how) { st = markOut(st, it, how, Date.now()); cut(x => x.url !== it.url); more = ''; save(); }
  async function take(it, get) {
    adding = it.url; note = ''; bad = false; stuck = null; more = ''; render();
    try {
      const got = await get();
      adding = '';
      if (got === 'short') { stuck = it; buzz('warning'); render(); const c = box.querySelector('#dstuck'); if (c) c.scrollIntoView({ block: 'center' }); }
      else { drop(it, 'opened'); buzz('success'); say(it.later ? 'Added to your readings.' : ''); }
    } catch (err) { adding = ''; buzz('error'); say(`${esc(err.message || 'Could not get the article.')}`, true); }
  }
  const flip = (k, id, v) => { st[k] = { ...(st[k] || {}) }; if (v == null) delete st[k][id]; else st[k][id] = v; save(); };

  box.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset, at = u => every().find(x => x.url === u);
    if (d.dtop) { flip('topics', d.dtop, (st.topics || {})[d.dtop] ? null : true); changed = true; b.setAttribute('aria-pressed', !!(st.topics || {})[d.dtop]); return; }
    if (d.duse) { flip('subs', d.duse, (st.subs || {})[d.duse] ? null : true); b.setAttribute('aria-pressed', !!st.subs[d.duse]); return; }
    if (d.dnext) return go('setup2');
    if (d.dprev) return go('setup1', 'left');
    if (d.don) { st.ready = true; save(); return slide(box, 'right', () => { view = 'list'; render(); scrollTo(0, 0); scan(); }); }
    if (d.dt != null) {
      if (d.dt === topic) { scrollTo({ top: 0, behavior: 'smooth' }); return; }
      const ts = ['', ...topicOrder()];
      return slide(() => box.querySelector('#dl'), ts.indexOf(d.dt) > ts.indexOf(topic) ? 'right' : 'left', () => { topic = d.dt; more = ''; render(); scrollTo(0, 0); const c = box.querySelector('.dnav [aria-pressed=true]'); if (c) c.scrollIntoView({ inline: 'center', block: 'nearest' }); });
    }
    if (d.dpub) { if (!openPub.delete(d.dpub)) openPub.add(d.dpub); return render(); }
    if (d.dsort) { sort = d.dsort; return render(); }
    if (d.dallp) { allPicks = !allPicks; return render(); }
    if (d.dmore) { more = more === d.dmore ? '' : d.dmore; return render(); }
    if (d.dscan) return scan();
    if (d.dpick) { changed = false; find = ''; return go('sources'); }
    if (d.dshow) { show = d.dshow; return render(); }
    if (d.dgrp) { if (!open.delete(d.dgrp)) open.add(d.dgrp); const l = box.querySelector('#dsl'); return glide(l, () => { l.innerHTML = sourceList(); }); }
    if (d.dback) { slide(box, 'left', () => { view = 'list'; more = ''; render(); scrollTo(0, 0); if (changed) scan(); }); return; }
    if (d.dskip && stuck) { const it = stuck; stuck = null; drop(it, 'skip'); return render(); }
    if (d.dno) { const it = at(d.dno); if (it) { if (stuck && stuck.url === it.url) stuck = null; drop(it, 'no'); render(); } return; }
    if (d.dhide) { const s = byId.get(d.dhide); flip('use', s.id, false); cut(x => x.source !== s.id); more = ''; save(); return say(`${esc(s.name)} is off. Turn it back on under Sources.`); }
    if (d.dout) { await plugin.forgetSite({ site: byId.get(d.dout).site }); flip('signed', d.dout, null); changed = true; return render(); }
    // The site opens in the app. Whatever they tap Add on there is added; closing it counts as signed in.
    if (d.din || d.dopen) {
      const it = stuck, s = byId.get(d.din || it.source);
      const page = await plugin.openSite({ url: d.dopen ? it.url : `https://${/^[^.]+\.([^.]+|co\.uk)$/.test(s.site) ? 'www.' : ''}${s.site}`, title: s.name }).catch(() => null);
      if (!page) return;
      if (d.din) { flip('signed', s.id, true); changed = true; }
      if (page.added) return take(d.dopen ? it : { url: cleanUrl(page.url), source: s.id, title: '', name: s.name, pay: s.pay }, () => addPage(d.dopen ? it : { url: cleanUrl(page.url), title: '', pay: s.pay }, page));
      if (d.din && it) return take(it, () => add(it, true));
      return render();
    }
    if ((d.dgo || d.dlater) && !adding) { let it = at(d.dgo || d.dlater); if (it) { if (d.dlater) it = { ...it, later: true }; take(it, () => add(it, signed(it.source))); } }
  });
  box.addEventListener('change', e => { const id = e.target.dataset && e.target.dataset.dsrc; if (id) { flip('use', id, e.target.checked); changed = true; box.querySelector('#dsl').innerHTML = sourceList(); } });
  box.addEventListener('input', e => {
    if (e.target.id === 'dq') { const was = q; q = e.target.value; more = ''; note = ''; render(); if (!was !== !q) scrollTo(0, 0); return; }
    if (e.target.id === 'dfind') { find = e.target.value; box.querySelector('#dsl').innerHTML = sourceList(); } });
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'dq') e.target.blur(); });   // puts the keyboard away
  render();
  return { wake() { if (st.ready && !busy && view === 'list' && (!st.pool || st.v !== version || Date.now() - (st.at || 0) > STALE)) scan(); }, stats: () => st.stats };
}
