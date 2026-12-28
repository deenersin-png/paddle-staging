// "Paddle App has moved to paddleapp.github.io" notice, for the OLD site
// (deenersin-png.github.io/septa-scheduler) only. Loaded by assets/pa-menu.js.
// The mirror workflow (.github/workflows/mirror.yml) replaces this file with
// an empty one on paddleapp.github.io, so the new site never shows it.
//
// A full-screen notice on every page open. Its big button opens the same page
// on the new address. "Stay on the old address" unlocks after WAIT_S seconds,
// and a red bar stays at the top of the page. Staging shows it only with
// ?move=1 in the address, to preview it.
(function () {
  'use strict';
  var NEW = 'https://paddleapp.github.io/';
  var WAIT_S = 10;
  var AGAIN_MS = 30 * 60 * 1000;      // a page left open: ask again after this long away

  var m = location.pathname.match(/^\/(septa-scheduler|paddle-staging)(?:\/(.*))?$/);
  if (location.hostname !== 'deenersin-png.github.io' || !m) return;
  if (m[1] === 'paddle-staging' && !/[?&]move=1(&|$)/.test(location.search)) return;

  var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var android = /Android/i.test(navigator.userAgent);
  var save = ios ? 'In Safari tap <b>Share</b>, then <b>Add to Home Screen</b>.'
    : android ? 'Tap the browser menu <b>⋮</b>, then <b>Add to Home screen</b>.'
    : 'Bookmark the new page.';
  var overlay = null, timer = null, stayedAt = 0;

  // The same page on the new address. Read at tap time: pages change their
  // own address (tabs, chosen run) while open.
  function target() {
    var u = new URL((m[2] || '') + location.search + location.hash, NEW);
    u.searchParams.delete('move');
    u.searchParams.set('utm_source', 'dk');
    return u.href;
  }
  function track(name) { try { if (window.gtag) window.gtag('event', name); } catch (_) {} }
  function wire(a) {
    a.addEventListener('click', function () { a.href = target(); track('move_open_new'); });
  }

  function css() {
    if (document.getElementById('pa-move-css')) return;
    var s = document.createElement('style');
    s.id = 'pa-move-css';
    s.textContent =
      '.pamv,.pamv-bar{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-sizing:border-box}' +
      '.pamv *{box-sizing:border-box}' +
      '.pamv{position:fixed;inset:0;z-index:2147483000;background:#b3151b;color:#fff;overflow-y:auto;' +
        'display:flex;padding:20px 18px;-webkit-overflow-scrolling:touch}' +
      '.pamv-in{margin:auto;width:100%;max-width:520px;text-align:center}' +
      '.pamv h1{font-size:34px;font-weight:800;line-height:1.12;font-family:inherit;margin:0 0 10px;color:#fff;letter-spacing:0;text-transform:none}' +
      '.pamv p{font-size:18px;line-height:1.4;margin:0 0 16px;color:#fff;text-wrap:balance}' +
      '.pamv-go{display:block;background:#fff;color:#0b4ea2;border-radius:14px;padding:18px 12px;text-decoration:none;' +
        'font-size:21px;font-weight:800;line-height:1.25}' +
      '.pamv-go span{display:block;font-size:19px;font-weight:700;text-decoration:underline;margin-top:4px}' +
      '.pamv ol{text-align:left;margin:18px 0;padding:14px 16px 14px 38px;background:rgba(0,0,0,.22);border-radius:12px;' +
        'font-size:17px;line-height:1.4;color:#fff}' +
      '.pamv li{margin:0 0 8px;list-style:decimal}.pamv li:last-child{margin:0}' +
      '.pamv-stay{min-height:44px;background:none;border:0;color:#fff;font-size:15px;font-weight:500;line-height:1.3;font-family:inherit;' +
        'text-decoration:underline;padding:10px 14px;cursor:pointer}' +
      '.pamv-stay:disabled{text-decoration:none;cursor:default}' +
      '.pamv a:focus-visible,.pamv button:focus-visible{outline:3px solid #ffd84d;outline-offset:3px}' +
      '.pamv-bar{display:block;background:#b3151b;color:#fff;padding:14px;text-align:center;text-decoration:none;' +
        'font-size:18px;font-weight:700;line-height:1.35}' +
      '.pamv-bar u{white-space:nowrap}' +
      'html.pamv-lock,html.pamv-lock body{overflow:hidden!important}';
    document.head.appendChild(s);
  }

  function bar() {
    if (document.getElementById('pa-move')) return;
    var b = document.createElement('a');
    b.id = 'pa-move';
    b.className = 'pamv-bar';
    b.href = target();
    b.innerHTML = 'You are on the OLD address. Tap to open <u>paddleapp.github.io</u>';
    wire(b);
    document.body.insertBefore(b, document.body.firstChild);
  }

  function close() {
    clearInterval(timer);
    overlay.remove();
    overlay = null;
    stayedAt = Date.now();
    document.documentElement.classList.remove('pamv-lock');
  }

  function show() {
    // No signal: the new address cannot open, but this one still shows its saved copy.
    if (overlay || navigator.onLine === false) return;
    overlay = document.createElement('div');
    overlay.className = 'pamv';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'pamv-h');
    overlay.innerHTML =
      '<div class="pamv-in">' +
        '<h1 id="pamv-h">Paddle App has moved</h1>' +
        '<p>This is the old address. Please use the new one from now on.</p>' +
        '<a class="pamv-go">Open the new Paddle App<span>paddleapp.github.io</span></a>' +
        '<ol>' +
          '<li>Open the new address.</li>' +
          '<li>Have an account? Sign in the same way as here. Your schedule will be there.</li>' +
          '<li>' + save + '</li>' +
          '<li>Use phone alerts? Turn them off here and on again there.</li>' +
          '<li>Delete the old ' + (ios || android ? 'icon or bookmark' : 'bookmark') + '.</li>' +
        '</ol>' +
        '<button type="button" class="pamv-stay" disabled></button>' +
      '</div>';
    var go = overlay.querySelector('.pamv-go'), stay = overlay.querySelector('.pamv-stay');
    go.href = target();
    wire(go);
    var left = WAIT_S;
    function tick() {
      stay.disabled = left > 0;
      stay.textContent = left > 0 ? 'Stay on the old address (wait ' + left + ')' : 'Stay on the old address for now';
      if (left-- <= 0) clearInterval(timer);
    }
    tick();
    timer = setInterval(tick, 1000);
    stay.addEventListener('click', function () { track('move_stay_old'); close(); });
    // Keep the keyboard inside the notice.
    overlay.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      (document.activeElement === go && !stay.disabled ? stay : go).focus();
    });
    document.body.appendChild(overlay);
    document.documentElement.classList.add('pamv-lock');
    go.focus({ preventScroll: true });
    track('move_notice');
  }

  function start() {
    css();
    bar();
    show();
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && Date.now() - stayedAt > AGAIN_MS) show();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
