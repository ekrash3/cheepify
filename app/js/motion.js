// Movement and touch feedback for the iPhone app. The reader pushes and pops (View
// Transitions), lists close up around what changed, sheets follow the finger. All of it is off
// with Reduce Motion, and outside the app every function just makes the change.
const EASE = 'cubic-bezier(.32,.72,0,1)', BOUNCE = 'cubic-bezier(.34,1.56,.64,1)';
const still = matchMedia('(prefers-reduced-motion:reduce)');
let active = false;
export const startMotion = () => { active = true; };
const moving = () => active && !still.matches && !document.hidden;

// ---- screens ----
// The reader pushes in over the list (or rises from the mini player) and goes back the way it came:
// push | pop | rise | fall. The change runs on the next frame, once the old screen is captured.
let ready = false, run = 0;
setTimeout(() => { ready = true; }, 600);   // no movement while the app is still opening
export function nav(kind, change) {
  if (!moving() || !ready || !document.startViewTransition) { change(); return; }
  const root = document.documentElement, me = ++run;
  root.dataset.nav = kind;
  const t = document.startViewTransition(change);
  t.ready.catch(() => {});
  t.finished.catch(() => {}).finally(() => { if (me === run) delete root.dataset.nav; });
}
// Neighbours (tabs, topics, Sources): only the content moves, from the side it lives on; the bars hold still.
export function slide(el, from, change) {
  change();
  if (!moving() || !ready) return;
  const e = typeof el === 'function' ? el() : el;
  if (e) e.animate([{ opacity: 0, transform: `translateX(${from === 'left' ? -28 : 28}px)` }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' });
}

// ---- lists ----
const ROWS = 'li.r,.fhead,.dsec,.dsecw>h3,li.newf,.linkish';
const keyOf = el => {
  const d = el.dataset, b = el.querySelector('[data-dgo],[data-tog],[data-dpub],[data-dgrp]');
  return d.r || (b && (b.dataset.dgo || b.dataset.dpub || b.dataset.dgrp || 'f' + b.dataset.tog)) || el.className + el.textContent.slice(0, 40);
};
function spots(box) {
  const at = new Map();
  for (const el of box.querySelectorAll(ROWS)) {
    const r = el.getBoundingClientRect();
    if (r.top > innerHeight + 240) break;
    if (r.bottom > -240 && r.height) { const k = keyOf(el); if (!at.has(k)) at.set(k, { el, r }); }
  }
  return at;
}
// Makes the change, then moves each row from where it was. New rows fade in; one or two that left slide away.
export function flip(box, change) {
  if (!moving() || !box.offsetParent || document.documentElement.dataset.nav) { change(); return; }
  const was = spots(box), y = scrollY;
  change();
  if (scrollY !== y) return;
  const now = spots(box);
  let fresh = 0;
  for (const [k, { el, r }] of now) {
    const old = was.get(k);
    if (!old) {
      if (fresh < 14) el.animate([{ opacity: 0, transform: `translateY(${was.size ? -6 : 14}px)` }, { opacity: 1, transform: 'none' }], { duration: 280, delay: Math.min(fresh, 9) * 22, easing: EASE, fill: 'backwards' });
      fresh++;
    } else if (Math.abs(old.r.top - r.top) > 1) el.animate([{ transform: `translateY(${old.r.top - r.top}px)` }, { transform: 'none' }], { duration: 320, easing: EASE });
  }
  const gone = [...was].filter(([k, o]) => !now.has(k) && o.el.matches('li.r') && o.r.bottom > 0 && o.r.top < innerHeight);
  if (gone.length > 2) return;   // a folder closing, not a row leaving
  for (const [, { el, r }] of gone) {
    const ul = document.createElement('ul'); ul.className = 'lib leaving'; ul.setAttribute('aria-hidden', 'true');
    ul.style.cssText = `top:${r.top}px;left:${r.left}px;width:${r.width}px`;
    const li = el.cloneNode(true); li.querySelectorAll('[id]').forEach(x => x.removeAttribute('id')); ul.append(li); box.append(ul);
    ul.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-32px)' }], { duration: 150, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {}).finally(() => ul.remove());
  }
}

// ---- small things ----
export const pop = (el, from = 0.72) => { if (el && moving()) el.animate([{ transform: `scale(${from})` }, { transform: 'scale(1)' }], { duration: 300, easing: BOUNCE }); };
// Play and pause: the icon springs when it changes, whatever changed it.
export function popOnChange(path) { new MutationObserver(() => { if (path.getAttribute('d') !== path.dataset.d) { path.dataset.d = path.getAttribute('d'); pop(path.closest('svg')); } }).observe(path, { attributes: true, attributeFilter: ['d'] }); path.dataset.d = path.getAttribute('d'); }
// "No": a short shake.
export const shake = el => { if (el && moving()) el.animate([0, -7, 6, -4, 2, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 320, easing: 'ease-out' }); };

// ---- sheets ----
// Drag a sheet down to close it. `close(sheet)` does it and says whether it could.
export function dragSheets(close, buzz) {
  for (const sh of document.querySelectorAll('.sheet')) {
    const box = sh.querySelector('.sin'); let d = null;
    const settle = () => { box.style.transition = ''; box.style.transform = ''; sh.style.removeProperty('--dim'); };
    box.addEventListener('touchstart', e => {
      d = e.touches.length === 1 && box.scrollTop <= 0 && !e.target.closest('input,textarea,select') ? { y: e.touches[0].clientY, x: e.touches[0].clientX, t: e.timeStamp, dy: 0, on: false, past: false, inner: e.target.closest('.sktext,.toc') } : null;
      if (d && d.inner && d.inner.scrollTop > 0) d = null;
    }, { passive: true });
    box.addEventListener('touchmove', e => {
      if (!d) return;
      const dy = e.touches[0].clientY - d.y, dx = e.touches[0].clientX - d.x;
      if (!d.on) { if (dy < -6 || Math.abs(dx) > 14) { d = null; return; } if (dy < 8) return; d.on = true; d.y += 8; box.style.transition = 'none'; }
      if (e.cancelable) e.preventDefault();
      d.v = (dy - d.dy) / Math.max(1, e.timeStamp - d.t); d.t = e.timeStamp; d.dy = Math.max(0, dy);
      const past = d.dy > Math.min(140, box.offsetHeight * 0.35);
      if (past !== d.past) { d.past = past; buzz('soft'); }
      box.style.transform = `translateY(${d.dy}px)`;
      sh.style.setProperty('--dim', String(Math.max(0, 1 - d.dy / box.offsetHeight)));
    }, { passive: false });
    const end = () => {
      if (!d) return;
      const go = d.on && (d.past || d.v > 0.6), was = d.on; d = null;
      if (!was) return;
      if (go && !close(sh)) buzz('warning');
      settle();
    };
    box.addEventListener('touchend', end); box.addEventListener('touchcancel', () => { d = null; settle(); });
  }
}
