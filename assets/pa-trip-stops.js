// Trip stop lists for the Paddle App's trip sheet scorecards (Trip Sheets in
// block-tracker.html and My Run in home.html): every stop of a trip with its
// scheduled time, the live bus on the last stop passed and NEXT on the coming
// one, and under each stop the other routes' buses that connect there.
//
// Data: septa-gtfs data/stops/<route>.json (build.js emitStops):
//   s  { stop_id: [name, lat, lng] }
//   p  [[[seq, stop_id, timepoint], …]]      stop patterns
//   o  [[minutes after the first stop, …]]
//   t  { trip_id: [p, o, start minute (GTFS clock), sv, direction] }
//   sv [[service_id, 'SMTWTFS' flags]]       d { direction_id: name }
//   x  { stop_id: [[route, stop_id, metres], …] } routes at / within 100 m
// plus calendar-days.json (services per date) and SEPTA's all-routes live
// feed (one call: every bus with its trip id and minutes late).
//
// Connections are information only. Times are measured from the operator's
// SCHEDULED time at the stop; a connecting bus uses its live time (scheduled
// + minutes late) while it is on the feed, else its scheduled time ("sched").
(function () {
  'use strict';
  const GTFS = 'https://deenersin-png.github.io/septa-gtfs/data';
  const LIVE_ALL = [
    'https://www3.septa.org/api/TransitViewAll/index.php?callback=',
    'https://www3.septa.org/hackathon/TransitViewAll/?callback=',
  ];
  const LIVE_EVERY_MS = 30000;
  const BEFORE_MIN = 30, AFTER_MIN = 75, AFTER_N = 3;

  const api = { onChange: null, open: new Set() };
  const files = new Map();                  // route → data | null | Promise
  let calDays = null, calLoading = false;   // calendar-days.json
  const live = { at: 0, loading: false, byTrip: new Map() };
  let changeTimer = null;
  function changed() { clearTimeout(changeTimer); changeTimer = setTimeout(() => { if (api.onChange) api.onChange(); }, 120); }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function fmtClock(min) {
    min = ((Math.round(min) % 1440) + 1440) % 1440;
    let h = Math.floor(min / 60); const m = min % 60, ap = h >= 12 ? 'PM' : 'AM';
    h %= 12; if (h === 0) h = 12;
    return h + ':' + String(m).padStart(2, '0') + ' ' + ap;
  }
  const cleanId = id => String(id).replace(/~.*$/, '');
  const BUS_ICO = '<img class="bus-ico" src="assets/icon-192.png" alt="" width="14" height="14">';

  // ---- data -------------------------------------------------------------
  function load(route) {
    if (!route || files.has(route)) return files.get(route);
    const p = fetch(GTFS + '/stops/' + encodeURIComponent(route) + '.json')
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(d => { files.set(route, d); changed(); return d; });
    files.set(route, p);
    return p;
  }
  // The route's file: data, null (none), or undefined while it loads.
  function fileOf(route) {
    const f = files.get(route);
    if (f === undefined) { load(route); return undefined; }
    return f && typeof f.then === 'function' ? undefined : f;
  }
  function loadCalendar() {
    if (calDays || calLoading) return;
    calLoading = true;
    fetch(GTFS + '/calendar-days.json').then(r => (r.ok ? r.json() : {})).catch(() => ({}))
      .then(d => { calDays = d || {}; calLoading = false; changed(); });
  }
  // Services (sv indexes) running on `iso`: calendar-days.json when it has the
  // date, else calendar.txt's weekday flags.
  function activeSv(data, iso) {
    loadCalendar();
    const key = iso + (calDays ? '|c' : '');
    data._act = data._act || {};
    if (data._act[key]) return data._act[key];
    const out = new Set(), day = calDays && calDays[iso];
    const dow = new Date(iso + 'T12:00:00').getDay();
    (data.sv || []).forEach(([id, flags], i) => {
      if (day ? day.services.includes(String(id)) : (flags || '')[dow] === '1') out.add(i);
    });
    return (data._act[key] = out);
  }
  // stop_id → [[pattern, index]] and pattern → trip ids, once per file.
  function index(data) {
    if (data._at) return;
    data._at = new Map(); data._trips = data.p.map(() => []);
    data.p.forEach((pat, pi) => pat.forEach((r, k) => {
      if (!data._at.has(r[1])) data._at.set(r[1], []);
      data._at.get(r[1]).push([pi, k]);
    }));
    for (const [id, v] of Object.entries(data.t)) data._trips[v[0]].push(id);
  }

  // SEPTA's all-routes feed, by trip id; at most every 30 s.
  function ensureLive() {
    if (live.loading || Date.now() - live.at < LIVE_EVERY_MS) return;
    live.loading = true;
    jsonp(0, raw => {
      const m = new Map();
      for (const group of (raw && raw.routes) || []) for (const list of Object.values(group)) for (const b of list || []) {
        if (b && b.trip != null && parseFloat(String(b.Offset || '')) < 500) m.set(String(b.trip), b);
      }
      live.byTrip = m; live.at = Date.now(); live.loading = false; changed();
    }, () => { live.at = Date.now(); live.loading = false; });
  }
  function jsonp(i, ok, fail) {
    if (i >= LIVE_ALL.length) { fail(); return; }
    const cb = 'paStops_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const el = document.createElement('script');
    let done = false;
    const end = () => { done = true; try { delete window[cb]; } catch (_) { window[cb] = undefined; } el.remove(); };
    const timer = setTimeout(() => { if (!done) { end(); jsonp(i + 1, ok, fail); } }, 12000);
    window[cb] = d => { clearTimeout(timer); if (done) return; end(); ok(d); };
    el.onerror = () => { clearTimeout(timer); if (!done) { end(); jsonp(i + 1, ok, fail); } };
    el.src = LIVE_ALL[i] + cb;
    document.head.appendChild(el);
  }

  // ---- one trip ----------------------------------------------------------
  // [{ seq, id, name, lat, lng, tp, g }] in order; g = minute on the GTFS clock.
  function tripStops(data, ids) {
    if (!data || !data.t) return null;
    const id = (ids || []).map(cleanId).find(x => data.t[x]);
    if (!id) return null;
    const [pi, oi, st] = data.t[id], pat = data.p[pi], off = data.o[oi];
    if (!pat || !off) return null;
    return pat.map((r, i) => {
      const s = data.s[r[1]] || [];
      return { seq: r[0], id: r[1], name: s[0] || '', lat: s[1], lng: s[2], tp: r[2], g: st + off[i] };
    });
  }
  function dist2(x, lat, lng) {
    if (x.lat == null || !isFinite(lat)) return Infinity;
    const dy = x.lat - lat, dx = (x.lng - lng) * Math.cos(lat * Math.PI / 180);
    return dx * dx + dy * dy;
  }
  // Where the live bus is: { last, next } (-1 = none). The feed's
  // next_stop_sequence on the bus's own trip is exact; else its next_stop_id;
  // else the stop nearest its GPS position.
  function busSpot(stops, lv, ids, done) {
    if (!lv || done || !stops || !stops.length) return null;
    const lat = parseFloat(lv.lat), lng = parseFloat(lv.lng);
    const onTrip = lv.trip != null && (ids || []).map(cleanId).includes(cleanId(lv.trip));
    const seq = parseInt(lv.next_stop_sequence) || 0;
    let n = onTrip && seq ? stops.findIndex(x => x.seq === seq) : -1;
    if (n < 0 && lv.next_stop_id) {
      const hits = stops.map((x, i) => (x.id === String(lv.next_stop_id) ? i : -1)).filter(i => i >= 0);
      if (hits.length) n = hits.reduce((a, b) => (dist2(stops[b], lat, lng) < dist2(stops[a], lat, lng) ? b : a));
    }
    if (n >= 0) return { last: n - 1, next: n };
    if (!isFinite(lat) || !isFinite(lng)) return null;
    let best = -1, bd = Infinity;
    stops.forEach((x, i) => { const d = dist2(x, lat, lng); if (d < bd) { bd = d; best = i; } });
    return best < 0 ? null : { last: best, next: best + 1 < stops.length ? best + 1 : -1 };
  }

  // Connecting buses at stop i: [{ route, dir, times: [{ g, live, rel }] }]
  // plus pending (some routes still loading). A route that also stops at the
  // stops before AND after this one runs alongside: shown only where it joins
  // or leaves.
  function connections(data, stops, i, ctx) {
    const T = stops[i].g, ent = (data.x && data.x[stops[i].id]) || [];
    const at = j => new Set(((j >= 0 && j < stops.length && data.x && data.x[stops[j].id]) || []).map(e => e[0]));
    const prev = at(i - 1), next = at(i + 1);
    const groups = new Map(), seen = new Set();
    let pending = false;
    for (const [route, sid] of ent) {
      if (i > 0 && i < stops.length - 1 && prev.has(route) && next.has(route)) continue;
      const q = fileOf(route);
      if (q === undefined) { pending = true; continue; }
      if (!q) continue;
      index(q);
      const act = activeSv(q, ctx.date);
      for (const [pi, k] of q._at.get(sid) || []) for (const trip of q._trips[pi]) {
        const v = q.t[trip];
        if (!act.has(v[3]) || seen.has(route + '|' + trip)) continue;
        const g = v[2] + q.o[v[1]][k];
        if (g < T - BEFORE_MIN - 30 || g > T + AFTER_MIN + 30) continue;
        seen.add(route + '|' + trip);
        let eff = g, isLive = false;
        const bus = ctx.liveOk ? live.byTrip.get(trip) : null;
        if (bus) { eff = g + (parseInt(bus.late) || 0); isLive = true; }
        const key = route + '|' + v[4];
        if (!groups.has(key)) groups.set(key, { route, dir: (q.d && q.d[v[4]]) || ('Direction ' + v[4]), list: [] });
        groups.get(key).list.push({ g: eff, live: isLive });
      }
    }
    const out = [];
    for (const gr of groups.values()) {
      const l = gr.list.sort((a, b) => a.g - b.g);
      const before = l.filter(x => x.g < T && x.g >= T - BEFORE_MIN).slice(-1);
      const after = l.filter(x => x.g >= T && x.g <= T + AFTER_MIN).slice(0, AFTER_N);
      const times = before.concat(after).map(x => ({ ...x, rel: Math.round(x.g - T) }));
      if (times.length) out.push({ route: gr.route, dir: gr.dir, times });
    }
    const num = r => { const m = /^\d+/.exec(r); return m ? +m[0] : 1e4; };
    out.sort((a, b) => num(a.route) - num(b.route) || a.route.localeCompare(b.route) || a.dir.localeCompare(b.dir));
    return { list: out, pending };
  }
  function cxHtml(c, shift) {
    let h = '<div class="cx">';
    for (const g of c.list) {
      h += '<div class="cx-row"><span class="cx-rt">' + esc(g.route) + '</span><span class="cx-dir">' + esc(g.dir) + '</span><span class="cx-times">' +
        g.times.map(t => '<span class="cx-t' + (t.rel < 0 ? ' before' : '') + (t.live ? ' live' : ' sched') + '">' +
          '<b>' + fmtClock(t.g + shift) + '</b> ' + (t.rel === 0 ? 'at arrival' : Math.abs(t.rel) + ' min ' + (t.rel < 0 ? 'before' : 'after')) +
          (t.live ? '' : '<i>sched</i>') + '</span>').join('') + '</span></div>';
    }
    if (c.pending) h += '<div class="cx-wait">Loading connections…</div>';
    return h + '</div>';
  }

  // The open card's list.
  //   it = { route: GTFS file name, ids, s: start (display clock), live,
  //          done, date: service date ISO, liveOk: live times apply }
  function listHtml(it) {
    const data = fileOf(it.route);
    if (data === undefined) return '<div class="st-msg">Loading stops…</div>';
    const stops = tripStops(data, it.ids);
    if (!stops) return '<div class="st-msg">No stop list for this trip yet.</div>';
    const shift = Math.round((it.s - stops[0].g) / 1440) * 1440;
    const spot = busSpot(stops, it.live, it.ids, it.done);
    if (it.liveOk) ensureLive();
    const ctx = { date: it.date, liveOk: !!it.liveOk };
    let h = '<ol class="st-list">';
    stops.forEach((x, i) => {
      const cls = spot ? (i === spot.last ? ' st-last' : i === spot.next ? ' st-next'
        : (spot.next >= 0 ? i < spot.next : i < spot.last) ? ' st-past' : '') : '';
      const term = i === 0 || i === stops.length - 1 ? ' st-term' : '';
      // Connections at the stops still ahead (all of them before it leaves).
      const ahead = !spot || i >= (spot.next >= 0 ? spot.next : spot.last);
      const c = ahead && it.date ? connections(data, stops, i, ctx) : null;
      h += '<li class="st' + cls + term + (x.tp ? ' st-tp' : '') + '"><div class="st-row"><span class="st-t">' + fmtClock(x.g + shift) + '</span><span class="st-dot">' +
        (spot && i === spot.last ? BUS_ICO : '') + '</span><span class="st-n">' + esc(x.name || x.id) + '</span>' +
        (spot && i === spot.next ? '<span class="st-tag">NEXT</span>' : '') + '</div>' +
        (c && (c.list.length || c.pending) ? cxHtml(c, shift) : '') + '</li>';
    });
    return h + '</ol>';
  }

  // ---- card (My Run) -------------------------------------------------------
  // The Trip Sheets scorecard: head (trip number / label, run button, times,
  // routes), From / To lines with Stops, the stop list, the live line, then
  // trips left · bus · block · load.
  //   c = { key, label, labelCls, runNo, runLink, day, s, e, route, routes,
  //         first, last, inService, done, live, vid, blk, dirShort, left, note, item }
  const LOAD = { EMPTY: ['Empty', 'empty'], MANY_SEATS_AVAILABLE: ['Many', 'many', ' Seats'], FEW_SEATS_AVAILABLE: ['Few', 'few', ' Seats'],
    STANDING_ROOM_ONLY: ['Standing', 'standing'], CRUSHED_STANDING_ROOM_ONLY: ['Crowded', 'full'], FULL: ['Full', 'full'] };
  function cardHtml(c) {
    const open = api.open.has(c.key);
    const day = c.day || 'Weekday';
    const lv = c.live;
    let h = '<div class="prc day-' + esc(day) + ' at-tap' + (c.inService ? ' at-now' : '') + (c.done ? ' at-done' : '') + (open ? ' st-open' : '') + '" data-stops="' + esc(c.key) + '">';
    const inner = '<span class="prc-num">' + esc(c.runNo || '—') + '</span><span class="prc-day">' + esc(day) + '</span>';
    const runBtn = c.runLink ? '<a class="at-runbtn" href="' + esc(c.runLink) + '" target="_blank" rel="noopener">' + inner + '</a>'
                             : '<span class="at-runbtn nolink">' + inner + '</span>';
    h += '<div class="prc-head"><div class="prc-head-top">' + (c.label ? '<span class="at-nth' + (c.labelCls ? ' ' + c.labelCls : '') + '">' + esc(c.label) + '</span>' : '') + runBtn + '</div>';
    const routes = window.PaTags ? window.PaTags.routeList(c.routes || [c.route], c.route, !!lv && !c.done) : esc(c.route);
    h += '<div class="prc-head-bottom"><span class="at-time">' + (c.inService ? '<span class="at-tag now">IN SERVICE</span>' : '') +
      fmtClock(c.s) + ' – ' + fmtClock(c.e) + '</span><div class="prc-routes">' + routes + '</div></div></div>';
    if (c.first) h += '<div class="at-start"><span class="at-end-t">' + fmtClock(c.s) + '</span><span class="at-start-lbl">From</span> ' + esc(c.first) + '</div>';
    h += '<div class="at-start at-arr"><span class="at-end-t">' + fmtClock(c.e) + '</span><span class="at-start-lbl">To</span> <span class="at-arr-txt">' + esc(c.last || '') + '</span>' +
      '<span class="st-tog" aria-hidden="true">Stops<span class="st-chev">▾</span></span></div>';
    h += '<div class="st-wrap"><div class="st-in">' + (open && c.item ? listHtml(c.item) : '') + '</div></div>';
    if (lv && !c.done && lv.next_stop_name) {
      const late = parseInt(lv.late) || 0;
      const lt = late === 0 ? ['ontime', 'On Time'] : late < 0 ? ['early', Math.abs(late) + 'm early'] : [late < 6 ? 'mild' : 'bad', '+' + late + 'm late'];
      h += '<div class="at-loc"><span class="at-loc-txt"><span class="at-ico">➜</span> ' + esc(lv.next_stop_name) + '</span><span class="late-tag ' + lt[0] + '">' + lt[1] + '</span></div>';
    }
    h += '<div class="at-trips">' + (c.done ? '<span class="at-dir done">DONE</span>'
      : '<span class="at-dir' + (c.inService ? ' cur' : '') + '">' + (c.left || 1) + ' ' + esc(c.dirShort || '') + '</span>');
    h += c.vid ? '<span class="at-bus">' + BUS_ICO + ' ' + esc(c.vid) + '</span>' : '<span class="at-bus unknown">' + BUS_ICO + ' Bus# pending</span>';
    h += window.PaTags ? window.PaTags.blockTag(c.route, c.blk) : '<span class="at-blk">' + esc(c.blk) + '</span>';
    const ld = lv && !c.done && LOAD[lv.estimated_seat_availability];
    if (ld) h += '<span class="at-load ' + ld[1] + '" title="Passenger load">' + ld[0] + (ld[2] ? '<span class="ld-x">' + ld[2] + '</span>' : '') + '</span>';
    h += '</div>';
    if (c.note) h += '<div class="at-note">' + esc(c.note) + '</div>';
    return h + '</div>';
  }

  // ---- open / close ---------------------------------------------------------
  // Tap a card: open / close its list. Not a tap on a link, button, tip or
  // inside the list. Returns true when it handled the tap.
  //   itemFor(key) → the listHtml item for that card
  function onTap(e, itemFor) {
    const card = e.target.closest && e.target.closest('.prc[data-stops]');
    if (!card || e.target.closest('a, button, [data-tip], .st-list')) return false;
    if (window.getSelection && String(window.getSelection())) return false;
    toggle(card, itemFor);
    return true;
  }
  let revealKey = '';
  function toggle(card, itemFor) {
    const key = card.dataset.stops, inner = card.querySelector('.st-in');
    if (!key || !inner) return;
    if (api.open.has(key)) { api.open.delete(key); listY.delete(key); card.classList.remove('st-open'); return; }
    api.open.add(key);
    const it = itemFor(key);
    if (it) inner.innerHTML = listHtml(it);
    revealKey = key;
    requestAnimationFrame(() => { card.classList.add('st-open'); centerBus(card); });
    setTimeout(() => reveal(card), 280);
  }
  // Scroll a list so the bus (or the next stop) is in its middle.
  const listY = new Map();               // open card → its list's scroll position
  function centerBus(card) {
    const list = card.querySelector('.st-list');
    if (!list) return;
    const at = list.querySelector('.st-last') || list.querySelector('.st-next');
    if (at) {
      const y = at.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      list.scrollTop = Math.max(0, y - list.clientHeight / 2 + at.offsetHeight / 2);
    }
    listY.set(card.dataset.stops, list.scrollTop);
    if (!list._paY) { list._paY = true; list.addEventListener('scroll', () => listY.set(card.dataset.stops, list.scrollTop), { passive: true }); }
  }
  // Once per tap: bring the opened list above the bottom bar, the card's head
  // staying in view.
  function reveal(card) {
    if (!card || card.dataset.stops !== revealKey) return;
    const list = card.querySelector('.st-list');
    if (!list) return;                    // still loading: done after the load
    revealKey = '';
    const bar = document.getElementById('bottomBar');
    const barTop = bar && bar.offsetHeight ? bar.getBoundingClientRect().top : window.innerHeight;
    const hdr = document.querySelector('.header, .hd, header');
    const top = hdr && getComputedStyle(hdr).position === 'sticky' ? hdr.getBoundingClientRect().bottom : 0;
    const by = Math.min(list.getBoundingClientRect().bottom - barTop + 8, card.getBoundingClientRect().top - top - 8);
    if (by > 0) window.scrollBy({ top: by, behavior: 'smooth' });
  }
  // Around a redraw of `el`: open lists keep their own scroll position; a
  // list that just appeared is centred on the bus.
  function keepScroll(el) {
    return () => {
      if (!api.open.size) return;
      const apply = () => el.querySelectorAll('.prc.st-open[data-stops]').forEach(c => {
        const l = c.querySelector('.st-list');
        if (!l) return;
        if (listY.has(c.dataset.stops)) {
          l.scrollTop = listY.get(c.dataset.stops);
          if (!l._paY) { l._paY = true; l.addEventListener('scroll', () => listY.set(c.dataset.stops, l.scrollTop), { passive: true }); }
        } else { centerBus(c); reveal(c); }
      });
      apply();                              // before the next paint: no jump
    };
  }

  Object.assign(api, { load, fileOf, tripStops, busSpot, connections, listHtml, cardHtml, onTap, toggle, keepScroll, fmtClock, cleanId });
  window.PaTripStops = api;
})();
