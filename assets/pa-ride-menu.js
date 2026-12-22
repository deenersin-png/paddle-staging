// Passenger page's own side menu (ride.html): find a bus, install, share.
// It shares and installs this page only, never the drivers' app: the page has
// its own manifest (ride.webmanifest) and home-screen icon.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, root = document.documentElement, prompt = null, timer = 0;

  function set(open) {
    root.classList.toggle('open', open);
    $('menu-b').setAttribute('aria-expanded', String(open));
    (open ? document.querySelector('.m-x') : $('menu-b')).focus({ preventScroll: true });
  }
  function toast(t) { $('toast').textContent = t; clearTimeout(timer); timer = setTimeout(function () { $('toast').textContent = ''; }, 2600); }

  // ---- install ----
  var installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (installed) $('m-install').remove();
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); prompt = e; });
  window.addEventListener('appinstalled', function () { prompt = null; toast('Installed'); });
  function install() {
    if (prompt) { var p = prompt; prompt = null; set(false); p.prompt(); return; }      // a prompt works once
    var ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var h = $('m-help');
    h.innerHTML = ios ? '<ol><li>Tap the <b>Share</b> button in Safari.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>'
      : '<ol><li>Open your browser’s menu (<b>&#8942;</b> or <b>&#9776;</b>).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>';
    h.hidden = !h.hidden;
  }

  // ---- share ----
  // The bus on screen (its block), or the empty page when none is.
  function link() {
    var b = new URLSearchParams(location.search).get('b');
    return new URL('ride.html' + (b ? '?b=' + encodeURIComponent(b) : ''), location.href).href;
  }
  function copy(url) {
    function byHand() { window.prompt('Copy this link', url); }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('Link copied'); }, byHand);
    else byHand();
  }
  function share() {
    var url = link();
    set(false);
    if (!navigator.share) return copy(url);
    navigator.share({ title: 'My Bus', text: 'See this bus live and which connections you can catch.', url: url })
      .catch(function (e) { if (e.name !== 'AbortError') copy(url); });
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest('#menu-b')) return set(true);
    if (e.target.closest('[data-close]')) return set(false);
    var m = e.target.closest('[data-m]');
    if (!m) return;
    if (m.dataset.m === 'find') { set(false); $('q').focus(); $('q').select(); }
    if (m.dataset.m === 'install') install();
    if (m.dataset.m === 'share') share();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && root.classList.contains('open')) set(false); });
})();
