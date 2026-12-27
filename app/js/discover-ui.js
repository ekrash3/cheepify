// The For you list on the home screen (iPhone app): scan the sources, rank, show, add on a tap.
// The ranking itself is discover.js.
import { candidates, likesFrom, pick, markShown, markOut, cleanUrl } from './discover.js';

const KEY = 'cheepify-discover', STALE = 4 * 36e5;
export async function createDiscover({ plugin, box, readings, add, esc }) {
  const { sources, topics } = await (await fetch('data/sources.json')).json();
  let st = {}; try { st = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* the list still shows */ } };
  let busy = false, all = false, picking = false, note = '', bad = false, adding = '';
  const off = id => !!(st.off || {})[id];
  const PAY = { free: '', some: 'Some free', paid: 'Subscription' };
  const age = t => { if (!t) return ''; const h = (Date.now() - t) / 36e5; return h < 1 ? 'just now' : h < 24 ? `${Math.round(h)}h ago` : h < 48 ? 'yesterday' : `${Math.round(h / 24)} days ago`; };

  const row = it => `<li class="r"><button class="open" data-dgo="${esc(it.url)}"${adding ? ' disabled' : ''}><span class="why">${esc(it.reason)}</span><span class="t">${esc(it.title)}</span><span class="m">${[esc(it.name), age(it.time), PAY[it.pay]].filter(Boolean).join(' · ')}</span>${adding === it.url ? '<span class="m">Getting the article…</span>' : ''}</button><button class="more" data-dno="${esc(it.url)}" aria-label="Not for me: ${esc(it.title)}" title="Not for me">×</button></li>`;
  function sourceList() {
    const err = st.errors || {};
    return Object.entries(topics).map(([t, label]) => {
      const list = sources.filter(s => s.feeds[0].topic === t);
      return list.length ? `<h3>${esc(label)}</h3>` + list.map(s => {
        const down = s.feeds.filter(f => err[f.url]);
        const status = down.length === s.feeds.length ? `Not working: ${err[down[0].url]}` : down.length ? `${down.length} of ${s.feeds.length} feeds not working` : '';
        return `<label class="ck"><input type="checkbox" data-dsrc="${esc(s.id)}"${off(s.id) ? '' : ' checked'}> ${esc(s.name)} <span class="note">${[PAY[s.pay], esc(status)].filter(Boolean).join(' · ')}</span></label>`;
      }).join('') : '';
    }).join('');
  }
  function render() {
    const list = st.list || [], shown = all ? list : list.slice(0, 3);
    box.hidden = false;
    if (!st.on) {
      box.innerHTML = `<div class="card"><h2>For you</h2><p>Find articles worth hearing, picked to match what you read, from ${sources.length} publications like The Economist, The Atlantic and Quanta.</p><p class="note">Your phone checks their public headlines directly. What you read stays on this phone.</p><button class="pill" data-don="1">Find articles</button></div>`;
      return;
    }
    box.innerHTML = `<div class="libhead"><h2>For you</h2><button class="ghost sm" data-dscan="1"${busy ? ' disabled' : ''}>${busy ? 'Looking…' : 'Refresh'}</button><button class="ghost sm" data-dpick="1" aria-expanded="${picking}">Sources</button></div>`
      + `<p class="note${bad ? ' err' : ''}" role="status"${note ? '' : ' hidden'}>${note}</p>`
      + (picking ? `<div class="card dsrc"><p class="note">Untick any you don't want. Changes apply at the next refresh.</p>${sourceList()}</div>` : '')
      + `<ul class="lib">${shown.map(row).join('')}</ul>`
      + (list.length > 3 ? `<button class="linkish dall" data-dall="1" aria-expanded="${all}">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : '');
  }
  const say = (t, err) => { note = t; bad = !!err; render(); };

  async function scan() {
    if (busy) return;
    busy = true; say(st.list && st.list.length ? '' : 'Checking your sources…');
    try {
      const now = Date.now(), feeds = sources.filter(s => !off(s.id)).flatMap(s => s.feeds.map(f => ({ ...f, source: s.id })));
      if (!feeds.length) { say('Pick at least one source.', true); return; }
      const got = await plugin.scanFeeds({ urls: feeds.map(f => f.url) });
      const items = got.feeds.flatMap((r, i) => (r.items || []).map(it => ({ ...it, source: feeds[i].source, topic: feeds[i].topic })));
      if (!items.length) { say("Couldn't reach any sources. Check your connection, then tap Refresh.", true); return; }
      st.errors = Object.fromEntries(got.feeds.filter(r => r.error).map(r => [r.url, r.error]));
      const lib = await readings(), have = new Set(lib.map(r => r.url && cleanUrl(r.url)).filter(Boolean));
      const fresh = candidates(items, st, now).filter(it => !have.has(it.url)), likes = likesFrom(lib, now);
      let close = null, closeMs = 0;
      if (likes.length && fresh.length) {
        const c = await plugin.closeness({ items: fresh.map(it => `${it.title}. ${it.summary || ''}`.slice(0, 260)), likes: likes.map(l => l.text) }).catch(() => null);
        if (c && c.matches && c.matches.length === fresh.length) { close = c.matches; closeMs = c.ms; }
      }
      const list = pick(fresh, likes, { closeness: close, sources, topics, state: st, readings: lib });
      const ok = new Set(got.feeds.map((r, i) => (r.error ? '' : feeds[i].source)).filter(Boolean)).size;
      st = markShown({ ...st, list, at: now, stats: { feeds: feeds.length, failed: Object.keys(st.errors).length, items: items.length, ranked: fresh.length, scanMs: got.ms, closeMs, meaning: !!close } }, list, now);
      save();
      say(list.length ? `Picked from ${fresh.length.toLocaleString()} recent articles at ${ok} publications.` : 'Nothing new right now. Try again later.');
    } catch (e) { console.error(e); say("Couldn't look for articles. Tap Refresh to try again.", true); }
    finally { busy = false; render(); }
  }
  function drop(it, how) { st = markOut(st, it, how, Date.now()); st.list = st.list.filter(x => x.url !== it.url); save(); }

  box.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset, find = u => (st.list || []).find(x => x.url === u);
    if (d.don) { st.on = true; save(); return scan(); }
    if (d.dscan) return scan();
    if (d.dpick) { picking = !picking; return render(); }
    if (d.dall) { all = !all; return render(); }
    if (d.dno) { const it = find(d.dno); if (it) { drop(it, 'no'); render(); } return; }
    if (d.dgo && !adding) {
      const it = find(d.dgo); if (!it) return;
      adding = it.url; note = ''; render();
      try {
        const got = await add(it);
        adding = '';
        if (got === 'short') say(`${esc(it.name)} only sent the start of this article. Playing it with your subscription is the next step. <a href="${esc(it.url)}" target="_blank" rel="noopener">Open it on the web</a>`);
        else { drop(it, 'opened'); render(); }
      } catch (err) { adding = ''; say(`${esc(err.message || 'Could not get the article.')} <a href="${esc(it.url)}" target="_blank" rel="noopener">Open it on the web</a>`, true); }
    }
  });
  box.addEventListener('change', e => {
    const id = e.target.dataset && e.target.dataset.dsrc; if (!id) return;
    st.off = { ...(st.off || {}) }; if (e.target.checked) delete st.off[id]; else st.off[id] = true;
    save();
  });
  render();
  return { wake() { if (st.on && !busy && Date.now() - (st.at || 0) > STALE) scan(); }, stats: () => st.stats };
}
