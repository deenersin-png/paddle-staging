// Which page the app opens on (deen, Jan 2 2027):
//   no account (signed out)  ->  Paddles (index.html)
//   signed in                ->  My Run (home.html)
// The home-screen icon always starts at home.html (manifest.json) and a shared
// link at the bare site address, so those two are sorted out here. Loaded in
// the <head> of both pages, before analytics, so the other page never shows
// and is not counted.
//
// Only when the app is being OPENED: a tap on My Run or Paddles inside the app
// (the page before is ours), a reload and Back stay where they are. A link that
// asks for something (?view=, ?signin, ?alt=1, a swap offer ...) is left alone,
// and so is a link to index.html by name: that one means Paddles.
(function () {
  'use strict';
  try {
    var path = location.pathname, home = /\/home(\.html)?$/.test(path), root = /\/$/.test(path);
    if (!home && !root) return;
    if (location.hash) return;
    var asks = false;
    new URLSearchParams(location.search).forEach(function (v, k) {
      if (!/^(utm_\w+|fbclid|gclid)$/.test(k)) asks = true;      // where a visitor came from asks for nothing
    });
    if (asks) return;
    if (document.referrer && new URL(document.referrer).origin === location.origin) return;
    var nav = performance.getEntriesByType('navigation')[0];
    if (nav && nav.type !== 'navigate') return;
    var signedIn = localStorage.getItem('pa_signed_in') === '1';  // kept by pa-auth.js
    if (home && signedIn || root && !signedIn) return;
    // A swap offer opened before signing up waits on My Run (pa-swap.js PENDING_KEY).
    if (home && localStorage.getItem('pa_swap_pending')) return;
    location.replace((home ? 'index.html' : 'home.html') + location.search);
  } catch (_) {}                                                  // storage blocked: stay here
})();
