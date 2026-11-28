// First-run interactive tour: a spotlight ring plus a ghost cursor that glides
// from your real cursor to whatever you need to press next.
// Steps: { title, text, anchor?, click?, center? }
//  - anchor: CSS selector to spotlight + park the tooltip next to.
//  - click: CSS selector the user must (really) click to advance.
//  - center: tooltip goes in the middle of the screen, no spotlight.
// The tour never blocks the app: clicks pass through, every step has
// Next / Skip step / Skip all, and a missing anchor degrades to a centered card.
const GHOST_SVG = '<svg viewBox="0 0 24 24" width="26" height="26"><polygon points="5 3 19 12 12 13.5 9.5 21 5 3" fill="#f2f2f0" stroke="#141414" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
const ICON_SKIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/></svg>';
const ICON_DONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

export function startTutorial(steps, onFinish) {
  if (!Array.isArray(steps) || steps.length === 0) return;
  if (document.getElementById('tutOverlay')) return;
  let i = 0;
  let done = false;
  const mouse = { x: window.innerWidth / 2, y: window.innerHeight - 70 };

  const overlay = document.createElement('div');
  overlay.id = 'tutOverlay';
  const ring = document.createElement('div');
  ring.className = 'tut-ring';
  ring.style.display = 'none';
  const ghost = document.createElement('div');
  ghost.className = 'tut-ghost';
  ghost.innerHTML = GHOST_SVG;
  const card = document.createElement('div');
  card.className = 'tut-card';
  overlay.appendChild(ring);
  overlay.appendChild(ghost);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  function placeGhost(x, y, instant) {
    ghost.style.transition = instant ? 'none' : '';
    ghost.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  function anchorRect(sel) {
    if (!sel) return null;
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return r;
  }

  function show(k) {
    i = k;
    const st = steps[k];
    const r = anchorRect(st.anchor || st.click);
    // ring
    if (r) {
      ring.style.display = '';
      ring.style.left = Math.max(4, r.left - 7) + 'px';
      ring.style.top = Math.max(4, r.top - 7) + 'px';
      ring.style.width = (r.width + 14) + 'px';
      ring.style.height = (r.height + 14) + 'px';
    } else {
      ring.style.display = 'none';
    }
    // card
    const total = steps.length;
    const isLast = k === total - 1;
    card.innerHTML = '';
    const counter = document.createElement('div');
    counter.className = 'tut-count';
    counter.textContent = `${k + 1} / ${total}`;
    const title = document.createElement('div');
    title.className = 'tut-title';
    title.textContent = st.title || '';
    const text = document.createElement('div');
    text.className = 'tut-text';
    text.textContent = st.text || '';
    const btns = document.createElement('div');
    btns.className = 'tut-btns';
    const mkBtn = (label, icon, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small tut-btn' + (cls ? ' ' + cls : '');
      b.innerHTML = `<span class="tut-ico">${icon}</span><span></span>`;
      b.lastChild.textContent = label;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return b;
    };
    const nextBtn = mkBtn(isLast ? 'Start writing' : 'Next', isLast ? ICON_DONE : ICON_NEXT, 'primary', () => advance());
    btns.appendChild(mkBtn('Skip step', ICON_SKIP, '', () => advance()));
    btns.appendChild(mkBtn('Skip all', ICON_DONE, '', () => finish()));
    btns.appendChild(nextBtn);
    card.appendChild(counter);
    card.appendChild(title);
    card.appendChild(text);
    card.appendChild(btns);
    // place card: under the anchor, or centered
    card.style.visibility = 'hidden';
    card.style.left = '0px';
    card.style.top = '0px';
    requestAnimationFrame(() => {
      const cw = card.offsetWidth;
      const ch = card.offsetHeight;
      let x;
      let y;
      if (r) {
        x = Math.min(Math.max(8, r.left), window.innerWidth - cw - 8);
        y = r.bottom + 14;
        if (y + ch > window.innerHeight - 8) y = Math.max(8, r.top - ch - 14);
      } else {
        x = Math.round((window.innerWidth - cw) / 2);
        y = Math.round((window.innerHeight - ch) / 2);
      }
      card.style.left = x + 'px';
      card.style.top = y + 'px';
      card.style.visibility = '';
      // glide the ghost from your cursor to what you press next:
      // the target itself on click steps, the Next button otherwise.
      const goal = st.click && r
        ? { x: r.left + r.width / 2, y: r.top + r.height / 2 }
        : (() => {
          const nb = nextBtn.getBoundingClientRect();
          return { x: nb.left + nb.width / 2 - 13, y: nb.top + nb.height / 2 - 13 };
        })();
      placeGhost(mouse.x, mouse.y, true);
      void ghost.offsetWidth;
      placeGhost(goal.x, goal.y, false);
    });
  }

  function advance() {
    if (done) return;
    if (i + 1 >= steps.length) finish();
    else show(i + 1);
  }

  function finish() {
    if (done) return;
    done = true;
    document.removeEventListener('mousemove', track, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', reposition);
    try { overlay.remove(); } catch (e) { /* already gone */ }
    try { onFinish && onFinish(); } catch (e) { /* tour cleanup only */ }
  }

  function track(e) {
    if (e && typeof e.clientX === 'number') {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    }
  }

  function onClick(e) {
    if (done) return;
    const st = steps[i];
    if (st && st.click && e.target && e.target.closest) {
      try {
        if (e.target.closest(st.click)) {
          // let the real click land first, then move on
          setTimeout(() => advance(), 60);
        }
      } catch (err) { /* bad selector — Next still works */ }
    }
  }

  function onKey(e) {
    if (done) return;
    if (e && e.key === 'Escape') finish();
  }

  function reposition() {
    if (done) return;
    show(i);
  }

  document.addEventListener('mousemove', track, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', reposition);
  placeGhost(mouse.x, mouse.y, true);
  show(0);
}
