// ==========================================================================
// pa-fit.js — one-line detour headers: direction · route · reason on one
// line; a reason too long for it gets smaller letters (down to 9 px), never
// a second line. Watches the page, so any detour card drawn later (Detours,
// Live's Detours view, My Run) is fitted too, and again when the screen turns.
// The same for the lines in My Run's countdown box: the status line, and the
// departure / arrival rows together, so those keep one size.
// ==========================================================================
(function () {
  'use strict';
  const MIN = 9;
  const SEL = '.detour-title, .prc-cd-status, .prc-cd-trip';
  const over = el => el.scrollWidth > el.clientWidth + 1;
  function fit(el) {
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize) || 14;
    const lines = el.matches('.prc-cd-trip') ? [...el.querySelectorAll('.v')] : [el];
    while (lines.some(over) && size > MIN) {
      size = Math.max(MIN, size - 0.5);
      el.style.fontSize = size + 'px';
    }
  }
  function fitAll() { document.querySelectorAll(SEL).forEach(fit); }
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fitAll(); }); };
  function start() {
    new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes)
        if (n.nodeType === 1 && (n.matches(SEL) || n.querySelector(SEL))) { later(); return; }
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', later);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(later);
    later();
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
