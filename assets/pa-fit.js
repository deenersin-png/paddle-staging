// ==========================================================================
// pa-fit.js — My Run's countdown box: every line stays one line. Text too long
// for the phone gets smaller letters (down to 9 px), never a second line. The
// departure / arrival rows shrink together, so they keep one size. Watches the
// page, so a box drawn later is fitted too, and again when the screen turns.
// ==========================================================================
(function () {
  'use strict';
  const MIN = 9;
  const SEL = '.prc-cd-status, .prc-cd-trip';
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
