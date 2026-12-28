// Left slide-out menu for every Paddle App page.
// Adds a hamburger button to the page header (or a floating one if the page
// has no header), and a drawer that slides in from the left.
(function () {
  'use strict';
  if (window.__paMenu) return;
  window.__paMenu = true;

  // The browser's "install this app" prompt can come early; keep it for the
  // Install app button (assets/pa-share.js) instead of losing it.
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    window.__paInstall = e;
    window.dispatchEvent(new CustomEvent('pa:installable'));
  });

  // Every page with the menu also gets the red ✕ clear button in its search
  // boxes (assets/pa-clear.js) and Share / QR code / Install app
  // (assets/pa-share.js), the Meta Pixel (assets/pa-pixel.js) and paddle PDF
  // links that open at the right page (assets/pa-pdf.js), loaded
  // from the same folder as this file.
  (function () {
    var me = document.currentScript && document.currentScript.src;
    ['pa-clear.js', 'pa-share.js', 'pa-pixel.js', 'pa-pdf.js'].forEach(function (f) {
      var s = document.createElement('script');
      s.src = me ? me.replace(/pa-menu\.js(\?.*)?$/, f) : 'assets/' + f;
      s.defer = true;
      document.head.appendChild(s);
    });
  })();

  // Pages inside the app, then the Google Site menu.
  var APP = [
    ['Trip Sheets', 'block-tracker.html?view=all'],
    ['Pull Outs & Pull Ins', 'pullouts.html'],
    ['Relief Runs', 'holdowner-fall-2026.html'],
    // [name, link, badge, kind, first day it is gone]: Comly relief runs,
    // shown 14 days (Dec 20 - Jan 2), then only the Relief Runs link stays.
    ['Comly Relief Runs', 'holdowner-fall-2026.html?district=comly', 'new', '', '2027-01-03'],
    ['Passenger QR Codes', 'qr-codes.html', 'new'],
    ['Detours',    'detours.html'],
    ['Alternates', 'index.html?alt=1'],
    ['Older Picks', 'index.html?pick=older'],
    ['Holidays',   'holidays.html'],
    ['Report a Problem / Ideas', 'report.html'],
    ['Paddle App on Facebook', 'https://www.facebook.com/profile.php?id=61597007767548', '', 'fb'],
    ['About',      'about.html']
  ];
  // Facebook "f" logo for the Facebook link.
  var FB_ICON = '<svg class="pam-fb-ico" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="12" fill="#1877f2"/>' +
    '<path fill="#fff" d="M15.1 12.9l.4-2.8h-2.7V8.3c0-.8.4-1.5 1.6-1.5h1.2V4.4s-1.1-.2-2.2-.2c-2.2 0-3.7 1.4-3.7 3.8v2.1H7.3v2.8h2.4V24h3.1V12.9z"/></svg>';
  // The pick the app is on, shown under "Paddle App". A page can name another
  // one with <html data-pa-pick="..."> (+ data-pa-pick-old for an older pick)
  // and a 'pa:pick' event when it changes. Otherwise it is the current pick
  // from the pick sheet (assets/pa-picks.js, loaded here if the page has not).
  // Upcoming picks (Spring 2027 ...) get no menu link: reach them from Paddles.
  var CURRENT_PICK = '';
  (function () {
    function fromPicks() {
      var P = window.PaPicks;
      var c = P.cached();
      if (c) CURRENT_PICK = P.current(c).label;
      P.load().then(function (picks) {
        CURRENT_PICK = P.current(picks).label;
        window.dispatchEvent(new CustomEvent('pa:pick'));
      }, function () {});
    }
    if (window.PaPicks) return fromPicks();
    var me = document.currentScript && document.currentScript.src;
    var s = document.createElement('script');
    s.src = me ? me.replace(/pa-menu\.js(\?.*)?$/, 'pa-picks.js') : 'assets/pa-picks.js';
    s.onload = fromPicks;
    document.head.appendChild(s);
  })();
  var SITE = [];
  // Other season / viewer pages count as their parent menu item.
  var ALIAS = {
    'fall-2026.html': 'index.html', 'spring2026.html': 'index.html', 'summer2026.html': 'index.html',
    'holdowner.html': 'holdowner-fall-2026.html', 'holdowner_summer.html': 'holdowner-fall-2026.html',
    'vac.html': 'holdowner-fall-2026.html', 'swap.html': 'home.html?view=swap'
  };

  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  var here = ALIAS[page] || page;
  if (page === 'home.html' && /view=swap/.test(location.search)) here = 'home.html?view=swap';
  if (page === 'block-tracker.html' && /view=all/.test(location.search)) here = 'block-tracker.html?view=all';
  var pickQ = page === 'index.html' && (location.search.match(/[?&]pick=([^&#]+)/) || [])[1];
  if (pickQ) here = 'index.html?pick=' + decodeURIComponent(pickQ).toLowerCase();
  else if (page === 'index.html' && /[?&]alt=1(&|#|$)/.test(location.search)) here = 'index.html?alt=1';

  // pa-account-ui.js sets <html data-pa-acct="in|out"> once it knows; before
  // that, go by the "was signed in last visit" flag.
  function acctLabel() {
    var s = document.documentElement.dataset.paAcct;
    if (!s) { try { s = localStorage.getItem('pa_signed_in') === '1' ? 'in' : 'out'; } catch (_) { s = 'out'; } }
    return s === 'in' ? 'Account' : 'Sign in';
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }

  function build() {
    var html = '<div class="pam-scrim" data-pam="close"></div>' +
      '<aside class="pam-drawer" id="pam-drawer" aria-label="Main menu" aria-hidden="true">' +
      '<div class="pam-top"><span class="pam-title">Paddle App</span>' +
      '<button class="pam-x" type="button" aria-label="Close menu" data-pam="close">&times;</button></div>' +
      '';
    var d0 = new Date(), today = d0.getFullYear() + '-' + ('0' + (d0.getMonth() + 1)).slice(-2) + '-' + ('0' + d0.getDate()).slice(-2);
    APP.forEach(function (it) {
      if (it[4] && today >= it[4]) return;   // time-limited link whose days are over
      if (it[3] === 'fb') {
        html += '<a class="pam-fb" href="' + esc(it[1]) + '" target="_blank" rel="noopener">' +
          '<span class="pam-fb-l">' + FB_ICON + esc(it[0]) + '</span><span class="ext" aria-hidden="true">&#8599;</span></a>';
        return;
      }
      html +='<a href="' + esc(it[1]) + '"' + (it[1] === here ? ' class="on" aria-current="page"' : '') + '>' + esc(it[0]) + (it[2] ? '<span class="pam-new">' + esc(it[2]) + '</span>' : '') + '</a>';
    });
    SITE.forEach(function (it) {
      html += '<a href="' + esc(it[1]) + '" target="_blank" rel="noopener">' + esc(it[0]) + '<span class="ext" aria-hidden="true">&#8599;</span></a>';
    });
    // Share the app (assets/pa-share.js). Install app shows only where the
    // browser offers it and the app is not installed yet.
    var SV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    html += '<div class="pam-share">' +
      '<button type="button" class="pam-act" data-pa-share="share">' + SV +
        '<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M8 11H6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-2"/></svg>' +
        '<span>Share app</span></button>' +
      '<button type="button" class="pam-act" data-pa-share="qr">' + SV +
        '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>' +
        '<path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg>' +
        '<span>Install App / QR Code</span></button>' +
      '<button type="button" class="pam-act" data-pa-share="install" hidden>' + SV +
        '<path d="M12 3v12M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19h14"/></svg>' +
        '<span>Install app</span></button>' +
      '</div>';
    // Account / Sign in sits at the bottom, apart from the pages above.
    html += '<div class="pam-acct"><button type="button" class="pam-acct-btn" data-pam="acct">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
      '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>' +
      '<span class="pam-acct-label">' + acctLabel() + '</span></button></div>';
    html += '<div class="pam-foot">Not affiliated with SEPTA.</div></aside>';
    var wrap = document.createElement('div');
    wrap.id = 'pam-root';
    wrap.innerHTML = html;
    document.body.appendChild(wrap);
    return wrap;
  }

  function init() {
    var root = build();
    var drawer = root.querySelector('.pam-drawer');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pam-btn';
    btn.setAttribute('aria-label', 'Open menu');
    btn.setAttribute('aria-controls', 'pam-drawer');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';

    // Top bar: menu button + title on the left, Paddles / Live / sign-in on the right.
    var bar = document.createElement('div');
    bar.className = 'pam-bar';
    var name = document.createElement('span');
    name.className = 'pam-bar-name';
    var title = document.createElement('span');
    title.className = 'pam-bar-title';
    title.textContent = 'Paddle App';
    var pick = document.createElement('span');
    pick.className = 'pam-bar-pick';
    function showPick() {
      var d = document.documentElement.dataset;
      // data-pa-pick-old="1" = an older pick, "new" = an upcoming one.
      var old = d.paPickOld === '1' || d.paPickOld === 'new' || d.paPickOld === 'alt';
      pick.textContent = d.paPick || CURRENT_PICK;
      if (old) {
        var tag = document.createElement('span');
        tag.className = 'pam-bar-old';
        tag.textContent = d.paPickOld === 'new' ? ' · UPCOMING PICK' : d.paPickOld === 'alt' ? ' · ALTERNATES' : ' · OLDER PICK';
        pick.appendChild(tag);
      }
      pick.classList.toggle('old', old);
    }
    showPick();
    window.addEventListener('pa:pick', showPick);
    name.appendChild(title);
    name.appendChild(pick);
    var acts = document.createElement('div');
    acts.className = 'pam-bar-acts';
    [['Paddles', 'index.html'], ['Live', 'block-tracker.html']].forEach(function (it) {
      var a = document.createElement('a');
      a.className = 'pam-link' + (it[1] === here ? ' on' : '');
      a.href = it[1];
      a.textContent = it[0];
      acts.appendChild(a);
    });
    var slot = document.getElementById('pa-slot');
    if (!slot) { slot = document.createElement('div'); slot.id = 'pa-slot'; }
    acts.appendChild(slot);
    var icon = document.createElement('img');
    icon.className = 'pam-bar-icon';
    icon.src = 'assets/icon-192.png';
    icon.alt = '';
    icon.width = 30; icon.height = 30;
    bar.appendChild(btn);
    bar.appendChild(icon);
    bar.appendChild(name);
    bar.appendChild(acts);
    document.body.insertBefore(bar, document.body.firstChild);

    function set(open) {
      document.documentElement.classList.toggle('pam-open', open);
      document.body.classList.toggle('pam-lock', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
      if (open) { var a = drawer.querySelector('a.on') || drawer.querySelector('a'); if (a) a.focus({ preventScroll: true }); }
      else btn.focus({ preventScroll: true });
    }
    btn.addEventListener('click', function () { set(true); });
    root.addEventListener('click', function (e) {
      if (e.target.closest('[data-pam="close"]') || e.target.closest('[data-pa-share]')) set(false);
      if (e.target.closest('[data-pam="acct"]')) {
        set(false);
        window.dispatchEvent(new CustomEvent('pa:open-account'));
      }
    });
    var acctLbl = root.querySelector('.pam-acct-label');
    window.addEventListener('pa:acct', function () { acctLbl.textContent = acctLabel(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.documentElement.classList.contains('pam-open')) set(false);
    });
    // Swipe left on the open drawer closes it.
    var sx = null;
    drawer.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; }, { passive: true });
    drawer.addEventListener('touchend', function (e) {
      if (sx !== null && sx - e.changedTouches[0].clientX > 60) set(false);
      sx = null;
    }, { passive: true });
    // Same-page link (e.g. My run -> Swap tab): let the page handle it, close the menu.
    drawer.addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (a && a.classList.contains('on')) set(false);
    });
  }

  // CSS for the open state keys off <html class="pam-open">.
  var st = document.createElement('style');
  st.textContent = '.pam-open .pam-scrim{opacity:1;pointer-events:auto}.pam-open .pam-drawer{transform:none;visibility:visible}';
  document.head.appendChild(st);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Old-site-only banner ("Paddle App is moving"), in its own file
  // assets/pa-move.js. The mirror replaces that file with an empty one, so
  // paddleapp.github.io never gets the banner.
  (function () {
    var me = document.currentScript && document.currentScript.src;
    var s = document.createElement('script');
    s.src = me ? me.replace(/pa-menu\.js(\?.*)?$/, 'pa-move.js') : 'assets/pa-move.js';
    s.defer = true;
    document.head.appendChild(s);
  })();
})();
