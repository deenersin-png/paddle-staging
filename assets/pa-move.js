// The OLD address (deenersin-png.github.io/septa-scheduler) is closed: every
// page still opens, but shows only a full-screen "Paddle App has moved" notice
// with a button to the Paddles page on paddleapp.github.io (deen: not to the
// page they were on). Only a shared swap offer's link still opens that offer.
// No way past the notice.
// Loaded first in the <head> of every page, so the old page never shows. The
// mirror workflow (.github/workflows/mirror.yml) replaces this file with an
// empty one on paddleapp.github.io, so the new site never runs it. Data files
// stay up.
//
// The passenger page (ride.html, from the QR codes) goes straight over: its
// readers are not drivers and have nothing to move.
//
// Preview on staging: ?move=1 as in a browser, ?move=icon as from the old
// home-screen icon on a phone that gets alerts.
(function () {
  'use strict';
  var NEW = 'https://paddleapp.github.io/';
  var DEVICE = 'pa_push_device';            // pa-push.js: this phone gets alerts
  var OFF = 'pa_move_alerts_off';           // turned off here with the notice's button

  var m = location.pathname.match(/^\/(septa-scheduler|paddle-staging)(?:\/(.*))?$/);
  if (location.hostname !== 'deenersin-png.github.io' || !m) return;
  var staging = m[1] === 'paddle-staging';
  var preview = (location.search.match(/[?&]move=(1|icon)(?:&|$)/) || [])[1];
  if (staging && !preview) return;
  // No signal: the new address cannot open, but this one still shows its saved copy.
  if (navigator.onLine === false) return;

  function get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function drop(k) { try { localStorage.removeItem(k); } catch (_) {} }
  // A check that was running when alerts were turned off can put this back.
  if (!staging && get(OFF)) drop(DEVICE);

  function target() {
    var same = passenger || /[?&]offer=/.test(location.search);
    var u = new URL(same ? m[2] + location.search + location.hash : '', NEW);
    u.searchParams.set('utm_source', 'dk');
    return u.href;
  }
  function has(mode) { return window.matchMedia && matchMedia('(display-mode: ' + mode + ')').matches; }

  var passenger = /^ride(\.html)?$/.test(m[2] || '');       // QR code page: no account, no alerts
  var icon = navigator.standalone === true || has('standalone') || has('minimal-ui') || has('fullscreen');
  var alerts = !!get(DEVICE);
  if (staging) { icon = alerts = preview === 'icon'; }
  if (passenger) { location.replace(target()); return; }

  var ua = navigator.userAgent;
  var ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var android = /Android/i.test(ua);

  function steps() {
    var s = [];
    if (ios && icon) {
      s.push('Open <b>Safari</b> and go to <b>paddleapp.github.io</b>.');
      s.push('Tap <b>Share</b>, then <b>Add to Home Screen</b>.');
      s.push('Open the new icon. Have an account? Sign in the same way as before. Your schedule will be there.');
    } else {
      s.push('Tap the button above. Have an account? Sign in the same way as before. Your schedule will be there.');
      s.push(ios ? 'Save it: tap <b>Share</b>, then <b>Add to Home Screen</b>.'
        : android ? 'Save it: tap the browser menu <b>⋮</b>, then <b>Add to Home screen</b>.'
        : 'Bookmark the new page.');
    }
    if (alerts) s.push('Turn on phone alerts in the new app. Then come back here and tap <b>Turn off the old alerts</b>.');
    s.push(icon ? 'Delete this old icon.' : 'Delete your old bookmark.');
    return s;
  }

  var CSS =
    '.pamv,.pamv *{box-sizing:border-box}' +
    '.pamv{position:fixed;inset:0;z-index:2147483000;background:#b3151b;color:#fff;overflow-y:auto;display:flex;' +
      'padding:20px 18px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.pamv-in{margin:auto;width:100%;max-width:520px;text-align:center}' +
    '.pamv h1{font-family:inherit;font-size:34px;font-weight:800;line-height:1.12;margin:0 0 10px;color:#fff;' +
      'letter-spacing:0;text-transform:none;text-wrap:balance}' +
    '.pamv p{font-size:18px;line-height:1.4;margin:0 0 16px;color:#fff;text-wrap:balance}' +
    '.pamv-go{display:block;background:#fff;color:#0b4ea2;border-radius:14px;padding:18px 12px;text-decoration:none;' +
      'font-size:21px;font-weight:800;line-height:1.25}' +
    '.pamv-go span{display:block;font-size:19px;font-weight:700;text-decoration:underline;margin-top:4px}' +
    '.pamv ol{text-align:left;margin:18px 0;padding:14px 16px 14px 38px;background:rgba(0,0,0,.22);border-radius:12px;' +
      'font-size:17px;line-height:1.4;color:#fff}' +
    '.pamv li{margin:0 0 8px;list-style:decimal}.pamv li:last-child{margin:0}' +
    '.pamv-off{width:100%;min-height:48px;background:none;border:2px solid #fff;border-radius:12px;color:#fff;' +
      'font-family:inherit;font-size:17px;font-weight:700;padding:10px 14px;cursor:pointer}' +
    '.pamv-off:disabled{border-color:transparent;cursor:default}' +
    '.pamv a:focus-visible,.pamv button:focus-visible{outline:3px solid #ffd84d;outline-offset:3px}' +
    'html.pamv-lock{overflow:hidden!important}html.pamv-lock>body{display:none!important}';

  // Ends the old address's push subscription on this phone. The server drops
  // the phone by itself the next time a send to it fails.
  function alertsOff() {
    if (staging) return Promise.resolve();  // preview only: staging and live share saved data
    return navigator.serviceWorker.getRegistration()
      .then(function (r) { return r && r.pushManager.getSubscription(); })
      .then(function (s) { return s && s.unsubscribe(); })
      .then(function () {
        try { localStorage.setItem(OFF, '1'); } catch (_) {}
        drop(DEVICE);
      });
  }

  function show() {
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    var o = document.createElement('div');
    o.className = 'pamv';
    o.setAttribute('role', 'dialog');
    o.setAttribute('aria-modal', 'true');
    o.setAttribute('aria-labelledby', 'pamv-h');
    o.innerHTML =
      '<div class="pamv-in">' +
        '<h1 id="pamv-h">Paddle App has moved</h1>' +
        '<p>This old address is closed. Please use the new one.</p>' +
        '<a class="pamv-go">Open the new Paddle App<span>paddleapp.github.io</span></a>' +
        '<ol><li>' + steps().join('</li><li>') + '</li></ol>' +
        (alerts ? '<button type="button" class="pamv-off">Turn off the old alerts</button>' : '') +
      '</div>';
    var go = o.querySelector('.pamv-go'), off = o.querySelector('.pamv-off');
    go.href = target();
    if (off) off.addEventListener('click', function () {
      off.disabled = true;
      alertsOff().then(function () { off.textContent = 'Old alerts are off'; }, function () {
        off.disabled = false;
        off.textContent = 'That did not work. Tap to try again';
      });
    });
    // Keep the keyboard inside the notice.
    o.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      (document.activeElement === go && off && !off.disabled ? off : go).focus();
    });
    // On <html>, not <body>: the body does not exist yet, and stays hidden.
    document.documentElement.appendChild(o);
    document.documentElement.classList.add('pamv-lock');
    go.focus({ preventScroll: true });
  }
  show();
})();
