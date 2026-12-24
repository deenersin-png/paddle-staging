// Paddle PDF links on a computer.
//
// Adobe's browser add-on takes over PDFs opened in a tab and ignores the
// "#page=7" at the end of the link, so every run opened at page 1. On a
// computer the links therefore open paddle.html, which shows only that run's
// pages in the browser's own PDF viewer, ready to print. Phones and tablets
// keep the direct link. Loaded on every page by assets/pa-menu.js.
(function () {
  'use strict';
  if (window.__paPdf) return;
  window.__paPdf = true;

  var ua = navigator.userAgent;
  var tablet = /Android|iPhone|iPad|iPod|Mobile/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (tablet) return;

  var me = document.currentScript && document.currentScript.src;
  var VIEWER = new URL('../paddle.html', me || new URL('assets/', location.href)).href;

  // .../weekday-paddles.pdf#page=7 or .../weekday-paddles#page=7.pdf
  var LINK = /^https:\/\/www4\.septa\.org\/(picking\/[^?#]+?)(?:\.pdf)?#page=(\d+)(?:\.pdf)?$/;

  function fix(e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('data-direct')) return;
    var m = LINK.exec(a.href);
    if (m) a.href = VIEWER + '?file=' + encodeURIComponent(m[1] + '.pdf') + '&page=' + m[2];
  }
  // Just before the browser follows the link: click, middle click, right click menu.
  ['click', 'auxclick', 'contextmenu'].forEach(function (t) { document.addEventListener(t, fix, true); });
})();
