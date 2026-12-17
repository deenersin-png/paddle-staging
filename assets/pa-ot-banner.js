// ==========================================================================
// "Open Runs for Overtime on Christmas Day" - the gold holiday overtime
// button of the Paddles page, for other pages (home.html, My Run: the
// signed-in operator's own depot). Global PaOtBanner. Needs pa-holiday.js
// and pa-overtime.js; styles in pa-ot-banner.css. Same text and link as
// index.html's renderOvertime() - keep the two in step.
//
//   PaOtBanner.html(data, depotLabel)   the buttons' HTML ('' = none open)
//   PaOtBanner.mount(el, getLabel)      fill el now, every 5 minutes, and on
//                                       coming back to the page; getLabel()
//                                       -> the depot label ('' = hide)
// ==========================================================================
(function () {
  'use strict';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clock = m => { const h = Math.floor(m / 60) % 24; return (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };

  function html(data, label) {
    const H = window.PaHoliday, OT = window.PaOvertime;
    if (!data || !label || !H || !OT) return '';
    const when = iso => { const x = H.dateOf(iso); return DW[x.getDay()] + ' ' + MON[x.getMonth()] + ' ' + x.getDate(); };
    const prev = OT.preview();
    const mine = data.entries.filter(e => OT.depotMatches(e.depot, label) && (prev || OT.published(e.holiday)));
    const byIso = new Map();
    mine.forEach(e => { if (!byIso.has(e.iso)) byIso.set(e.iso, []); byIso.get(e.iso).push(e); });
    return [...byIso.keys()].sort().map(iso => {
      const list = byIso.get(iso), e = list[0];
      const name = e.name || H.holidayName(iso) || when(iso);
      const by = e.pickIso ? 'Sign up by ' + when(e.pickIso) + (e.pickMin != null ? ' ' + clock(e.pickMin) : '') + ' · ' : '';
      return '<a class="pa-ot-btn" href="overtime.html' + (prev ? '?preview=1' : '') + '#d-' + iso + '"><b>Open Runs for Overtime on ' + esc(name) + '</b>'
        + '<small>' + esc(by + list.length + (list.length === 1 ? ' run' : ' runs') + ' · ' + when(iso)) + '</small></a>';
    }).join('');
  }

  function mount(el, getLabel) {
    if (!el || !window.PaOvertime) return;
    let data = null;
    const draw = () => { const h = html(data, getLabel()); if (el.innerHTML !== h) el.innerHTML = h; };
    const load = force => window.PaOvertime.load({ force }).then(d => { data = d; draw(); }).catch(() => {});
    // PaHoliday's names (Christmas Day) come with its data.
    if (window.PaHoliday && window.PaHoliday.load) window.PaHoliday.load().then(draw).catch(() => {});
    load(false);
    setInterval(() => load(true), 5 * 60000);
    setInterval(draw, 60000);                    // a holiday comes down at its pick time
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(true); });
    return { draw };
  }

  window.PaOtBanner = { html, mount };
})();
