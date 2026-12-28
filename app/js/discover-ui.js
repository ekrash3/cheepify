// The For you tab (iPhone app): choose topics and publications, scan, rank, show, add on a tap.
// The ranking itself is discover.js.
import { candidates, likesFrom, pick, markShown, markOut, cleanUrl } from './discover.js';

const KEY = 'cheepify-discover', STALE = 4 * 36e5;
export async function createDiscover({ plugin, box, readings, add, addPage, esc, buzz = () => {} }) {
  const { sources, topics } = await (await fetch('data/sources.json')).json();
  const byId = new Map(sources.map(s => [s.id, s]));
  let st = {}; try { st = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* the list still shows */ } };
  let busy = false, view = st.ready ? 'list' : 'setup', note = '', bad = false, adding = '', stuck = null;
  // Free publications start on. Subscriptions start off: there's no point picking what can't be opened.
  const on = s => ((st.use || {})[s.id] ?? s.pay !== 'paid');
  const wants = t => !Object.keys(st.topics || {}).length || !!st.topics[t];
  const signed = id => !!(st.signed || {})[id];
  const PAY = { free: '', some: 'Some free', paid: 'Subscription' };
  const age = t => { if (!t) return ''; const h = (Date.now() - t) / 36e5; return h < 1 ? 'just now' : h < 24 ? `${Math.round(h)}h ago` : h < 48 ? 'yesterday' : `${Math.round(h / 24)} days ago`; };
  const groups = () => Object.entries(topics).map(([t, label]) => [t, label, sources.filter(s => s.feeds[0].topic === t)]).filter(g => g[2].length);

  const row = it => `<li class="r"><button class="open" data-dgo="${esc(it.url)}"${adding ? ' disabled' : ''}><span class="why">${esc(it.reason)}</span><span class="t">${esc(it.title)}</span><span class="m">${[esc(it.name), age(it.time), it.pay === 'paid' && !signed(it.source) ? PAY.paid : ''].filter(Boolean).join(' · ')}</span>${adding === it.url ? '<span class="m">Getting the article…</span>' : ''}</button><button class="more" data-dno="${esc(it.url)}" aria-label="Not for me: ${esc(it.title)}">×</button></li>`;
  const setupView = () => `<h2>For you</h2><p>Articles worth hearing, matched to what you read. Your phone checks the publications directly, and what you read stays on it.</p>`
    + `<h3>What interests you?</h3><div class="chips">${Object.entries(topics).map(([t, l]) => `<button class="chip" data-dtop="${t}" aria-pressed="${!!(st.topics || {})[t]}">${esc(l)}</button>`).join('')}</div>`
    + `<h3>Publications</h3><p class="note">Free ones are on. Tap any you subscribe to; you can sign in after.</p>`
    + groups().map(([, l, list]) => `<h3>${esc(l)}</h3><div class="chips">${list.map(s => `<button class="chip" data-duse="${esc(s.id)}" aria-pressed="${on(s)}">${esc(s.name)}${s.pay === 'paid' ? ' <small>Subscription</small>' : ''}</button>`).join('')}</div>`).join('')
    + `<div class="go"><button class="pill" data-don="1">Find articles</button></div>`;
  function sourcesView() {
    const err = st.errors || {};
    return `<div class="libhead"><h2>Sources</h2><button class="pill sm" data-dback="1">Done</button></div><p class="note">Sign in once to hear articles from your subscriptions. Your sign-in stays on this phone.</p>`
      + `<h3>Topics</h3><div class="chips">${Object.entries(topics).map(([t, l]) => `<button class="chip" data-dtop="${t}" aria-pressed="${!!(st.topics || {})[t]}">${esc(l)}</button>`).join('')}</div>`
      + groups().map(([, l, list]) => `<h3>${esc(l)}</h3>` + list.map(s => {
        const down = s.feeds.filter(f => err[f.url]);
        const status = !on(s) ? '' : down.length === s.feeds.length ? `Not working: ${err[down[0].url]}` : down.length ? `${down.length} of ${s.feeds.length} feeds not working` : '';
        return `<div class="srow"><label class="ck"><input type="checkbox" data-dsrc="${esc(s.id)}"${on(s) ? ' checked' : ''}><span>${esc(s.name)}<span class="note">${[signed(s.id) ? 'Signed in' : PAY[s.pay], esc(status)].filter(Boolean).join(' · ')}</span></span></label>`
          + (s.pay !== 'free' && on(s) ? (signed(s.id) ? `<button class="x" data-dout="${esc(s.id)}">Sign out</button>` : `<button class="ghost sm" data-din="${esc(s.id)}">Sign in</button>`) : '') + `</div>`;
      }).join('')).join('');
  }
  const listView = () => `<div class="libhead"><h2>For you</h2><button class="ghost sm" data-dscan="1"${busy ? ' disabled' : ''}>${busy ? 'Looking…' : 'Refresh'}</button><button class="ghost sm" data-dpick="1">Sources</button></div>`
    + `<p class="note${bad ? ' err' : ''}" role="status"${note ? '' : ' hidden'}>${note}</p>`
    + (stuck ? `<div class="card"><p><b>${esc(stuck.title)}</b></p><p>${esc(stuck.name)} only sent the start of this article. ${stuck.pay === 'free' ? '' : signed(stuck.source) ? 'You may need to sign in again. ' : 'If you subscribe, sign in and it will play. '}</p><div class="row">${stuck.pay === 'free' ? '' : `<button class="pill sm" data-din="${esc(stuck.source)}">Sign in</button>`}<button class="ghost sm" data-dopen="1">Open the page</button><button class="ghost sm" data-dskip="1">Skip it</button></div></div>` : '')
    + `<ul class="lib">${(st.list || []).map(row).join('')}</ul>`;
  function render() {
    box.hidden = false;
    box.innerHTML = view === 'setup' ? setupView() : view === 'sources' ? sourcesView() : listView();
  }
  const say = (t, err) => { note = t; bad = !!err; render(); };

  async function scan() {
    if (busy) return;
    busy = true; stuck = null; say(st.list && st.list.length ? '' : 'Checking your publications…');
    try {
      const now = Date.now(), feeds = sources.filter(on).flatMap(s => s.feeds.map(f => ({ ...f, source: s.id })));
      if (!feeds.length) { say('Pick at least one publication under Sources.', true); return; }
      const got = await plugin.scanFeeds({ urls: feeds.map(f => f.url) });
      const items = got.feeds.flatMap((r, i) => (r.items || []).map(it => ({ ...it, source: feeds[i].source, topic: feeds[i].topic })));
      if (!items.length) { say("Couldn't reach any publications. Check your connection, then tap Refresh.", true); return; }
      st.errors = Object.fromEntries(got.feeds.filter(r => r.error).map(r => [r.url, r.error]));
      const lib = await readings(), have = new Set(lib.map(r => r.url && cleanUrl(r.url)).filter(Boolean));
      const fresh = candidates(items, st, now).filter(it => !have.has(it.url)), likes = likesFrom(lib, now);
      let close = null, closeMs = 0;
      if (likes.length && fresh.length) {
        const c = await plugin.closeness({ items: fresh.map(it => `${it.title}. ${it.summary || ''}`.slice(0, 260)), likes: likes.map(l => l.text) }).catch(() => null);
        if (c && c.matches && c.matches.length === fresh.length) { close = c.matches; closeMs = c.ms; }
      }
      const list = pick(fresh, likes, { closeness: close, sources, topics, state: st, readings: lib, wants });
      const ok = new Set(got.feeds.map((r, i) => (r.error ? '' : feeds[i].source)).filter(Boolean)).size;
      st = markShown({ ...st, list, at: now, stats: { feeds: feeds.length, failed: Object.keys(st.errors).length, items: items.length, ranked: fresh.length, scanMs: got.ms, closeMs, meaning: !!close } }, list, now);
      save();
      say(list.length ? `Picked from ${fresh.length.toLocaleString()} recent articles at ${ok} publications.` : 'Nothing new right now. Try again later.');
    } catch (e) { console.error(e); say("Couldn't look for articles. Tap Refresh to try again.", true); }
    finally { busy = false; if (view === 'list') render(); }
  }
  function drop(it, how) { st = markOut(st, it, how, Date.now()); st.list = st.list.filter(x => x.url !== it.url); save(); }
  async function take(it, get) {
    adding = it.url; note = ''; stuck = null; render();
    try {
      const got = await get();
      adding = '';
      if (got === 'short') { stuck = it; buzz('warning'); render(); scrollTo(0, 0); }
      else { drop(it, 'opened'); buzz('success'); render(); }
    } catch (err) { adding = ''; stuck = null; buzz('error'); say(`${esc(err.message || 'Could not get the article.')} Try again, or tap × to skip it.`, true); }
  }
  const flip = (k, id, v) => { st[k] = { ...(st[k] || {}) }; if (v == null) delete st[k][id]; else st[k][id] = v; save(); };

  box.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset, find = u => (st.list || []).find(x => x.url === u);
    if (d.dtop || d.duse) {
      if (d.dtop) flip('topics', d.dtop, (st.topics || {})[d.dtop] ? null : true); else flip('use', d.duse, !on(byId.get(d.duse)));
      b.setAttribute('aria-pressed', d.dtop ? !!(st.topics || {})[d.dtop] : on(byId.get(d.duse)));
      return;
    }
    if (d.don) { st.ready = true; save(); view = 'list'; scrollTo(0, 0); return scan(); }
    if (d.dscan) return scan();
    if (d.dpick) { view = 'sources'; render(); return scrollTo(0, 0); }
    if (d.dback) { view = 'list'; render(); scrollTo(0, 0); return scan(); }
    if (d.dskip && stuck) { const it = stuck; stuck = null; drop(it, 'skip'); return render(); }
    if (d.dno) { const it = find(d.dno); if (it) { if (stuck && stuck.url === it.url) stuck = null; drop(it, 'no'); render(); } return; }
    if (d.dout) { await plugin.forgetSite({ site: byId.get(d.dout).site }); flip('signed', d.dout, null); return render(); }
    // The site opens in the app. Whatever they tap Add on there is added; closing it counts as signed in.
    if (d.din || d.dopen) {
      const it = stuck, s = byId.get(d.din || it.source);
      const page = await plugin.openSite({ url: d.dopen ? it.url : `https://${/^[^.]+\.([^.]+|co\.uk)$/.test(s.site) ? 'www.' : ''}${s.site}`, title: s.name }).catch(() => null);
      if (!page) return;
      if (d.din) flip('signed', s.id, true);
      if (page.added) return take(d.dopen ? it : { url: cleanUrl(page.url), source: s.id, title: '', name: s.name, pay: s.pay }, () => addPage({ url: cleanUrl(page.url), title: '', pay: s.pay }, page));
      if (d.din && it) return take(it, () => add(it, true));
      return render();
    }
    if (d.dgo && !adding) { const it = find(d.dgo); if (it) take(it, () => add(it, signed(it.source))); }
  });
  box.addEventListener('change', e => { const id = e.target.dataset && e.target.dataset.dsrc; if (id) { flip('use', id, e.target.checked); render(); } });
  render();
  return { wake() { if (st.ready && !busy && view === 'list' && Date.now() - (st.at || 0) > STALE) scan(); }, stats: () => st.stats };
}
