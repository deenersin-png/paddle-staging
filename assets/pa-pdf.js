// Paddle PDF links.
//
// Every PADDLE link in the app opens paddle.html, which shows only that run's
// pages and can print only that run (deen). Opening SEPTA's file itself often
// started at page 1: phones, and Adobe's browser add-on, ignore the "#page=7"
// at the end of the link. Loaded on every page by assets/pa-menu.js.
(function () {
  'use strict';
  if (window.__paPdf) return;
  window.__paPdf = true;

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
