// Trip sheet scorecards' two expanders (Trip Sheets in block-tracker.html and
// My Run in home.html), each opened on its own:
//   Stops        a tap on the From / To lines: From stays, To moves down and
//                the main stops with their times show in between, the live bus
//                on the last stop passed and NEXT on the coming one.
//   Connections  the stops still ahead where other routes connect, in trip
//                order, one short line per route and direction ("23 SB 8:01,
//                8:15, 8:29"). None at the first terminal (pulling out) nor
//                at the last (the bus turns around there). Opened by the
//                location line under From / To.
// A live refresh patches the cards in place (patch()): open panels stay open,
// lists keep their scroll position, only what changed is touched.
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
// SCHEDULED time at the stop: the window opens 2 minutes before it (operators
// may run up to 2 minutes early); the first bus in it (or the first after),
// then the next ones - 2 at least, 3 at most. A connecting bus uses its live
// time (scheduled + minutes late) while it is on the feed and has not passed
// the stop yet, else its scheduled time, marked "sched".
(function () {
  'use strict';
  const GTFS = 'https://deenersin-png.github.io/septa-gtfs/data';
  const LIVE_ALL = [
    'https://www3.septa.org/api/TransitViewAll/index.php?callback=',
    'https://www3.septa.org/hackathon/TransitViewAll/?callback=',
  ];
  const LIVE_EVERY_MS = 30000;
  const EARLY_MIN = 2;                      // window opens this long before arrival
  const MIN_N = 2, MAX_N = 3;               // times per route and direction
  const SPAN_MIN = 180, SPAN_MAX = 60;      // 2nd time within 3 h, 3rd within 1 h
  const DIR_SHORT = { Eastbound: 'EB', Westbound: 'WB', Northbound: 'NB', Southbound: 'SB', Inbound: 'IB', Outbound: 'OB', Loop: 'Loop' };

  // open = cards with Stops open, openCx = with Connections open (card keys)
  const api = { onChange: null, open: new Set(), openCx: new Set() };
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
  function fmtShort(min) {                  // "8:01", for connection times
    min = ((Math.round(min) % 1440) + 1440) % 1440;
    const h = Math.floor(min / 60) % 12 || 12;
    return h + ':' + String(min % 60).padStart(2, '0');
  }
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

  // Connecting buses at stop i: { list: [{ route, dir, times: [{ g, live }] }],
  // pending } (pending: some routes still loading). A route that also stops
  // at the stops before AND after this one runs alongside: shown only where
  // it joins or leaves.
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
        if (g < T - 90 || g > T + SPAN_MIN + 30) continue;
        seen.add(route + '|' + trip);
        let eff = g, isLive = false;
        const bus = ctx.liveOk ? live.byTrip.get(trip) : null;
        if (bus) {
          // On the feed: past this stop already -> gone; else its live time.
          const ns = parseInt(bus.next_stop_sequence) || 0;
          if (ns && ns > q.p[pi][k][0]) continue;
          eff = g + (parseInt(bus.late) || 0); isLive = true;
        }
        const key = route + '|' + v[4];
        if (!groups.has(key)) {
          const name = (q.d && q.d[v[4]]) || '';
          groups.set(key, { route, dir: DIR_SHORT[name] || name || ('Dir ' + v[4]), list: [] });
        }
        groups.get(key).list.push({ g: eff, live: isLive });
      }
    }
    const out = [];
    for (const gr of groups.values()) {
      const times = [];
      for (const x of gr.list.filter(x => x.g >= T - EARLY_MIN).sort((a, b) => a.g - b.g)) {
        if (times.length >= MAX_N || x.g - T > (times.length < MIN_N ? SPAN_MIN : SPAN_MAX)) break;
        times.push(x);
      }
      if (times.length) out.push({ route: gr.route, dir: gr.dir, times });
    }
    const num = r => { const m = /^\d+/.exec(r); return m ? +m[0] : 1e4; };
    out.sort((a, b) => num(a.route) - num(b.route) || a.route.localeCompare(b.route) || a.dir.localeCompare(b.dir));
    return { list: out, pending };
  }
  // "23 SB 8:01, 8:15, 8:29": live times green, timetable times plain and
  // the line then ends in "sched".
  function cxRowHtml(g, shift) {
    const t = g.times.map(x => '<b' + (x.live ? ' class="lv"' : '') + '>' + fmtShort(x.g + shift) + '</b>').join(', ');
    return '<div class="cx-row" data-k="' + esc(g.route + '|' + g.dir) + '"><span class="cx-rt">' + esc(g.route) + '</span>' +
      '<span class="cx-dir">' + esc(g.dir) + '</span><span class="cx-times">' + t + (g.times.some(x => !x.live) ? '<i>sched</i>' : '') + '</span></div>';
  }

  // Both panels start from the trip's stops and the bus.
  //   it = { route: GTFS file name, ids, s: start (display clock), live,
  //          done, date: service date ISO, liveOk: live times apply }
  function tripView(it) {
    const data = fileOf(it.route);
    if (data === undefined) return { msg: 'Loading stops…', loading: true };
    const stops = tripStops(data, it.ids);
    if (!stops) return { msg: 'No stop list for this trip yet.' };
    return { data, stops, shift: Math.round((it.s - stops[0].g) / 1440) * 1440, spot: busSpot(stops, it.live, it.ids, it.done) };
  }
  const msgHtml = t => '<div class="st-msg">' + esc(t) + '</div>';

  // Connections panel: the stops still ahead (never the two terminals) where
  // other routes connect, in trip order.
  function cxListHtml(it) {
    const v = tripView(it);
    if (v.msg) return msgHtml(v.loading ? 'Loading connections…' : v.msg);
    if (!it.date) return msgHtml('No connections for this day.');
    if (it.liveOk) ensureLive();
    const { data, stops, shift, spot } = v, ctx = { date: it.date, liveOk: !!it.liveOk };
    const from = Math.max(1, spot ? (spot.next >= 0 ? spot.next : stops.length) : 1);
    // Stops in a row with the same name (both sides of a corner) are one
    // block: the first one's time, each route and direction once.
    const blocks = [];
    let pending = false;
    for (let i = from; i < stops.length; i++) {
      const c = connections(data, stops, i, ctx);
      if (c.pending) pending = true;
      if (!c.list.length) continue;
      const last = blocks[blocks.length - 1], name = stops[i].name || stops[i].id;
      if (last && last.name === name && last.end === i - 1) {
        const have = new Set(last.list.map(g => g.route + '|' + g.dir));
        last.list = last.list.concat(c.list.filter(g => !have.has(g.route + '|' + g.dir)));
        last.end = i;
      } else blocks.push({ i, end: i, name, list: c.list });
    }
    let h = blocks.map(b => '<div class="cxs" data-k="c' + b.i + '"><div class="cxs-h"><span class="st-t">' + fmtClock(stops[b.i].g + shift) + '</span>' +
      '<span class="cxs-n">' + esc(b.name) + '</span></div>' + b.list.map(g => cxRowHtml(g, shift)).join('') + '</div>').join('');
    if (pending) h += '<div class="cx-wait" data-k="wait">Loading connections…</div>';
    else if (!h) h = msgHtml(from >= stops.length ? 'No stops left with connections.' : 'No connecting routes on this trip.');
    if (h.indexOf('class="cxs"') >= 0)
      h = '<div class="cx-key" data-k="key"><b class="cx-ttl">Connections</b> Buses from 2 min before your scheduled time · <b class="lv">green</b> = live · other times <i>sched</i> = timetable</div>' + h;
    return '<div class="cx-list">' + h + '</div>';
  }

  // Stops panel: this trip's own main stops only - the terminals and the
  // timepoints (bold on the paddle). A route with no timepoints shows every
  // stop. A live bus between two main stops gets its own row there,
  // "At <the stop it is at / last passed>"; the next main stop is NEXT.
  // mid: only what lies between the terminals (the card's From / To lines are
  // the terminals; marksOf puts the bus / NEXT on them).
  function listHtml(it, mid) {
    const v = tripView(it);
    if (v.msg) return msgHtml(v.msg);
    const { stops, shift, spot } = v;
    const end = stops.length - 1;
    const anyTp = stops.some((x, i) => i > 0 && i < end && x.tp);
    const keep = i => !anyTp || i === 0 || i === end || !!stops[i].tp;
    const at = spot ? spot.last : -1;
    let nextMain = -1;
    if (spot && spot.next >= 0) for (let i = spot.next; i <= end; i++) if (keep(i)) { nextMain = i; break; }
    const busRow = at >= 0 && !keep(at);
    let h = '';
    for (let i = 0; i <= end; i++) {
      if (busRow && i === nextMain) h += busHtml(stops[at], shift);
      if (!keep(i) || (mid && (i === 0 || i === end))) continue;
      const x = stops[i];
      const cls = !spot ? '' : i === at ? ' st-last' : i === nextMain ? ' st-next' : i < at ? ' st-past' : '';
      const term = i === 0 || i === end ? ' st-term' : '';
      h += '<li class="st' + cls + term + (x.tp ? ' st-tp' : '') + '" data-k="s' + i + '"><div class="st-row"><span class="st-t">' + fmtClock(x.g + shift) + '</span><span class="st-dot">' +
        (i === at ? BUS_ICO : '') + '</span><span class="st-n">' + esc(x.name || x.id) + '</span>' +
        (i === nextMain ? '<span class="st-tag">NEXT</span>' : '') + '</div></li>';
    }
    if (busRow && nextMain < 0) h += busHtml(stops[at], shift);
    if (!h) return msgHtml('No main stops in between.');
    return (mid && it.note ? '<div class="st-msg st-note" data-k="note">' + esc(it.note) + '</div>' : '') + '<ol class="st-list' + (mid ? ' st-mid' : '') + '">' + h + '</ol>';
  }
  // What an open card's From / To lines carry: the bus standing at that
  // terminal, NEXT when the last terminal is the next main stop.
  function marksOf(it) {
    const v = it ? tripView(it) : { msg: 1 };
    if (v.msg || !v.spot) return { from: '', to: '' };
    const { stops, spot } = v, end = stops.length - 1;
    const anyTp = stops.some((x, i) => i > 0 && i < end && x.tp);
    const endNext = spot.next === end || (spot.next > 0 && anyTp && !stops.slice(spot.next, end).some(x => x.tp));
    return { from: spot.last === 0 ? BUS_ICO : '', to: spot.last === end ? BUS_ICO : endNext ? '<span class="st-tag">NEXT</span>' : '' };
  }
  function busHtml(x, shift) {
    return '<li class="st st-last st-bus" data-k="bus"><div class="st-row"><span class="st-t">' + fmtClock(x.g + shift) + '</span><span class="st-dot">' + BUS_ICO +
      '</span><span class="st-n"><span class="st-at">At</span> ' + esc(x.name || x.id) + '</span></div></li>';
  }

  // Two parts that open on their own: the From / To lines (main stops in
  // between) and, under them, the location line (where the bus is, or
  // "Connections" while it isn't live) with the connections. A closed panel
  // stays empty. Card classes: st-open (stops), cx-open (connections).
  const PANELS = {
    stops: { set: () => api.open, cls: 'st-open', wrap: 'stw', y: '|s', list: '.st-list', html: (it, mid) => listHtml(it, mid) },
    cx:    { set: () => api.openCx, cls: 'cx-open', wrap: 'cxw', y: '|c', list: '.cx-list', html: it => cxListHtml(it) },
  };
  function openCls(key) { return (api.open.has(key) ? ' st-open' : '') + (api.openCx.has(key) ? ' cx-open' : ''); }
  const wrapHtml = (w, html) => '<div class="st-wrap ' + PANELS[w].wrap + '" data-k="' + PANELS[w].wrap + '"><div class="st-in">' + html + '</div></div>';
  //   s, e: the trip's start and end; first, last: its terminals
  function fromToHtml(key, item, s, first, e, last) {
    const open = api.open.has(key), m = open ? marksOf(item) : { from: '', to: '' };
    const line = (k, cls, t, lbl, name, mark, chev) => '<button type="button" class="at-start ft ' + cls + '" data-k="' + k + '" data-exp="stops" aria-expanded="' + open + '">' +
      '<span class="at-end-t">' + fmtClock(t) + '</span><span class="at-start-lbl">' + lbl + '</span><span class="at-arr-txt">' + esc(name) + '</span>' +
      '<span class="ft-mark">' + mark + '</span>' + (chev ? '<span class="st-chev">▾</span>' : '') + '</button>';
    return (first ? line('ftf', 'ft-from', s, 'From', first, m.from, true) : '') +
      wrapHtml('stops', open && item ? listHtml(item, true) : '') +
      (last ? line('ftt', 'ft-to', e, 'To', last, m.to, !first) : '');
  }
  //   loc: the line's inside (".at-loc-txt" + its tag), '' when not live
  function expandHtml(key, item, loc) {
    const open = api.openCx.has(key);
    return '<button type="button" class="at-loc st-loc" data-k="loc" data-exp="cx" aria-expanded="' + open + '">' +
      (loc || '<span class="at-loc-txt st-loc-idle">Connections</span>') + '<span class="st-chev">▾</span></button>' +
      wrapHtml('cx', open && item ? cxListHtml(item) : '');
  }
  // My Run's day list: the Stops panel alone, no Connections (deen); the row
  // itself is the opener.
  function stopsHtml(key, item) {
    return '<div class="st-wrap stw"><div class="st-in">' + (api.open.has(key) && item ? listHtml(item) : '') + '</div></div>';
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
    const day = c.day || 'Weekday';
    const lv = c.live;
    let h = '<div class="prc day-' + esc(day) + ' at-tap' + (c.inService ? ' at-now' : '') + (c.done ? ' at-done' : '') + openCls(c.key) + '" data-stops="' + esc(c.key) + '">';
    const inner = '<span class="prc-num">' + esc(c.runNo || '—') + '</span><span class="prc-day">' + esc(day) + '</span>';
    const runBtn = c.runLink ? '<a class="at-runbtn" href="' + esc(c.runLink) + '" target="_blank" rel="noopener">' + inner + '</a>'
                             : '<span class="at-runbtn nolink">' + inner + '</span>';
    // Top left the trip's number in its direction for the day ("#1 EB", as
    // on the Trip Sheets page), coloured as on the Live pages; the route
    // while the number isn't known. The times are on the From / To lines.
    const routes = c.num ? '<span class="pa-rt-cur ' + (c.stateCls ? 'at-nth ' + esc(c.stateCls) : 'ts-idle') + '">#' + esc(c.num) + ' ' + esc(c.dirShort || '') + '</span>'
      : window.PaTags ? stateRoutes(window.PaTags.routeList(c.routes || [c.route], c.route, false), c.stateCls) : esc(c.route);
    // My Run: the trip's place in the run that way ("2nd EB"), far right.
    const ordTag = c.runOrd ? '<div class="prc-routes ts-rt ts-num ts-ord"><span class="pa-rt-cur ' + (c.stateCls ? 'at-nth ' + esc(c.stateCls) : 'ts-idle') + '">' + esc(c.runOrd) + '</span></div>' : '';
    h += '<div class="prc-head"><div class="prc-head-top">' + (c.runOrd ? '' : '<div class="prc-routes ts-rt' + (c.num ? ' ts-num' : '') + '">' + routes + '</div>') +
      (c.label ? '<span class="at-nth' + (c.labelCls ? ' ' + c.labelCls : '') + '">' + esc(c.label) + '</span>' : '') + runBtn + ordTag + '</div></div>';
    h += fromToHtml(c.key, c.item, c.s, c.first, c.e, c.last);
    let loc = '';
    if (lv && !c.done && lv.next_stop_name) {
      const late = parseInt(lv.late) || 0;
      const lt = late === 0 ? ['ontime', 'On Time'] : late < 0 ? ['early', Math.abs(late) + 'm early'] : [late < 6 ? 'mild' : 'bad', '+' + late + 'm late'];
      loc = '<span class="at-loc-txt"><span class="at-ico">➜</span> ' + esc(lv.next_stop_name) + '</span><span class="late-tag ' + lt[0] + '">' + lt[1] + '</span>';
    }
    h += expandHtml(c.key, c.item, loc);
    // First tab: the trip's place among its block's trips that way ("2/4 WB").
    h += '<div class="at-trips">' + (c.pos ? '<span class="at-dir' + (c.done ? ' done' : c.inService ? ' cur' : '') + '">' + posText(c.pos, c.dirShort) + '</span>'
      : c.done ? '<span class="at-dir done">DONE</span>'
      : '<span class="at-dir' + (c.inService ? ' cur' : '') + '">' + (c.left || 1) + ' ' + esc(c.dirShort || '') + '</span>');
    h += c.vid ? '<span class="at-bus">' + BUS_ICO + ' ' + esc(c.vid) + '</span>' : '<span class="at-bus unknown">' + BUS_ICO + ' Bus# pending</span>';
    // Route tag; when the run also drives other routes it carries "+2 ▾" and
    // a tap shows the run's routes in paddle order, this one marked.
    const blk = window.PaTags ? window.PaTags.blockTag(c.route, c.blk) : '<span class="at-blk">' + esc(c.blk) + '</span>';
    const others = (c.runRoutes || []).filter(r => !sameRoute(r, c.route));
    h += others.length
      ? '<button type="button" class="ts-blk-btn" data-k="rtbtn" data-rt-toggle="' + esc(c.key) + '" aria-expanded="' + !!c.rtOpen + '" aria-label="Routes of this run">' +
          blk + '<span class="ts-more">+' + others.length + '<span class="st-chev">▾</span></span></button>'
      : blk;
    const ld = lv && !c.done && LOAD[lv.estimated_seat_availability];
    if (ld) h += '<span class="at-load ' + ld[1] + '" title="Passenger load">' + ld[0] + (ld[2] ? '<span class="ld-x">' + ld[2] + '</span>' : '') + '</span>';
    h += '</div>';
    if (others.length && c.rtOpen) h += '<div class="ts-rts" data-k="rts"><div class="ts-rts-run"><span class="ts-rts-lbl">Run ' + esc(c.runNo || '') + '</span>' +
      '<span class="ts-rts-list">' + (window.PaTags ? stateRoutes(window.PaTags.routeList(c.runRoutes, c.route, false, sameRoute), c.stateCls) : esc(c.runRoutes.join(' | '))) + '</span></div></div>';
    // The bus ahead (My Run): its tags, then its own From / To lines.
    const l = c.lead;
    if (l && !c.done) h += '<div class="at-lead-box"><div class="at-trips at-lead">' +
      (l.pos ? '<span class="at-dir">' + posText(l.pos, l.dirShort) + '</span>' : '<span class="at-dir">' + esc(l.left) + ' ' + esc(l.dirShort || '') + '</span>') +
      (l.vid ? '<span class="at-bus">' + BUS_ICO + ' ' + esc(l.vid) + '</span>' : '<span class="at-bus unknown">' + BUS_ICO + ' Bus# pending</span>') +
      (window.PaTags ? window.PaTags.blockTag(l.route, l.blk) : '<span class="at-blk">' + esc(l.blk) + '</span>') +
      '<span class="at-lead-tag">LEADER</span></div>' +
      '<div class="at-start"><span class="at-end-t">' + fmtClock(l.s) + '</span><span class="at-start-lbl">From</span> ' + esc(l.first || '') + '</div>' +
      '<div class="at-start at-arr"><span class="at-end-t">' + fmtClock(l.e) + '</span><span class="at-start-lbl">To</span> <span class="at-arr-txt">' + esc(l.last || '') + '</span></div></div>';
    if (c.note) h += '<div class="at-note">' + esc(c.note) + '</div>';
    return h + '</div>';
  }
  // The trip's own route in the route list, coloured as on the Live pages:
  // green = in service (lighter = later), red = its follower passed it,
  // yellow = it passed its leader, purple = at the terminal before it,
  // blue = coming over from another route, gray / black = should be out but
  // not on the live feed. No colour: not running now (outlined).
  // "2/4 WB"
  const posText = (p, dir) => esc(p[0]) + '/' + esc(p[1]) + ' ' + esc(dir || '');
  // One route, paddle or GTFS spelling ("L1 OWL" / "L1", "21").
  const routeBase = r => String(r || '').trim().toUpperCase().split(/\s+/)[0];
  const sameRoute = (a, b) => routeBase(a) === routeBase(b);
  function stateRoutes(html, cls) {
    return html.replace('class="pa-rt-cur sched"', 'class="pa-rt-cur ' + (cls ? 'at-nth ' + esc(cls) : 'ts-idle') + '"');
  }
  // A list of cards with the finished ones folded behind one bar on top.
  function cardsHtml(cards, showDone) {
    const done = cards.filter(c => c.done), rest = cards.filter(c => !c.done);
    let h = '';
    if (done.length) h += '<button type="button" class="ts-done-bar" data-k="donebar" data-done-toggle aria-expanded="' + !!showDone + '">' +
      'Finished trips (' + done.length + ')<span class="st-chev">▾</span></button>' + (showDone ? done.map(cardHtml).join('') : '');
    return h + rest.map(cardHtml).join('');
  }

  // ---- open / close ---------------------------------------------------------
  // A tap on the From / To lines opens or closes the main stops, a tap on the
  // location line the connections. Returns true when it handled the tap.
  //   itemFor(key) -> the card's item (see tripView)
  function onTap(e, itemFor) {
    const card = e.target.closest && e.target.closest('[data-stops]');
    if (!card) return false;
    const b = e.target.closest('[data-exp]');
    if (!b || !card.contains(b)) return false;
    toggle(card, b.dataset.exp, itemFor);
    return true;
  }
  let revealKey = '';
  function toggle(card, which, itemFor) {
    if (typeof which === 'function') { itemFor = which; which = 'stops'; }
    if (which === 'loc') which = 'stops';     // My Run's day list row
    const P = PANELS[which], key = card.dataset.stops;
    const inner = P && card.querySelector('.' + P.wrap + ' > .st-in');
    if (!key || !inner) return;
    const aria = on => card.querySelectorAll('[data-exp="' + which + '"],.dl-main[data-exp]').forEach(b => b.setAttribute('aria-expanded', String(on)));
    const lines = card.querySelectorAll('.ft'), mark = m => lines.forEach(l => { l.querySelector('.ft-mark').innerHTML = l.classList.contains('ft-to') ? m.to : m.from; });
    if (P.set().has(key)) {
      P.set().delete(key); listY.delete(key + P.y);
      card.classList.remove(P.cls); aria(false);
      if (which === 'stops') mark({ from: '', to: '' });
      return;
    }
    P.set().add(key);
    const it = itemFor(key);
    if (it) inner.innerHTML = P.html(it, lines.length > 0);
    if (it && which === 'stops') mark(marksOf(it));
    aria(true);
    revealKey = key + P.y;
    requestAnimationFrame(() => { if (!P.set().has(key)) return; card.classList.add(P.cls); track(card, which, which === 'stops'); });
    setTimeout(() => reveal(card, which), 280);
  }
  // Each open panel's list keeps its scroll position (by card + panel); the
  // stop list starts with the bus (or the next stop) in its middle.
  const listY = new Map();
  function track(card, which, center) {
    const P = PANELS[which], list = card.querySelector('.' + P.wrap + ' ' + P.list);
    if (!list) return;
    const k = card.dataset.stops + P.y;
    if (center) {
      const at = list.querySelector('.st-last') || list.querySelector('.st-next');
      if (at) {
        const y = at.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
        list.scrollTop = Math.max(0, y - list.clientHeight / 2 + at.offsetHeight / 2);
      }
    } else if (listY.has(k) && list.scrollTop !== listY.get(k)) list.scrollTop = listY.get(k);
    listY.set(k, list.scrollTop);
    if (!list._paY) { list._paY = true; list.addEventListener('scroll', () => listY.set(k, list.scrollTop), { passive: true }); }
  }
  // Once per tap: bring the opened panel above the bottom bar, the card's head
  // staying in view.
  function reveal(card, which) {
    const P = PANELS[which || 'stops'];
    if (!card || card.dataset.stops + P.y !== revealKey) return;
    const list = card.querySelector('.' + P.wrap + ' ' + P.list);
    if (!list) return;                    // still loading: done after the load
    revealKey = '';
    const bar = document.getElementById('bottomBar');
    const barTop = bar && bar.offsetHeight ? bar.getBoundingClientRect().top : window.innerHeight;
    const hdr = document.querySelector('.header, .hd, header');
    const top = hdr && getComputedStyle(hdr).position === 'sticky' ? hdr.getBoundingClientRect().bottom : 0;
    const last = (which !== 'cx' && card.querySelector('.ft-to')) || list;   // the To line, pushed under the list
    const by = Math.min(last.getBoundingClientRect().bottom - barTop + 8, card.getBoundingClientRect().top - top - 8);
    if (by > 0) window.scrollBy({ top: by, behavior: 'smooth' });
  }
  // After `el` was drawn or patched: open lists get their scroll position
  // back; a list that just appeared (its data came in) is set up - the stop
  // list centred on the bus - and brought into view once.
  function keepScroll(el) {
    return () => {
      if (!api.open.size && !api.openCx.size) return;
      el.querySelectorAll('[data-stops]').forEach(c => {
        for (const w of Object.keys(PANELS)) {
          const P = PANELS[w];
          if (!c.classList.contains(P.cls)) continue;
          const l = c.querySelector('.' + P.wrap + ' ' + P.list);
          if (!l) continue;
          const fresh = !listY.has(c.dataset.stops + P.y);
          track(c, w, fresh && w === 'stops');
          if (fresh) reveal(c, w);
        }
      });
    };
  }

  // ---- in-place update ------------------------------------------------------
  // Turn `el`'s children into `html` touching only what changed: elements are
  // matched by data-k / data-stops / id, else by position and tag; attributes
  // and text are updated in place; an element marked data-keep keeps its
  // children (the live map). So nothing open closes, no list loses its
  // scroll position and the page does not jump.
  const keyOf = n => (n.nodeType === 1 ? n.getAttribute('data-k') || n.getAttribute('data-stops') || n.id || '' : '');
  function morph(a, b) {
    if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
    for (const at of b.attributes) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    if (!a.hasAttribute('data-keep')) kids(a, b);
  }
  function kids(a, b) {
    const old = [...a.childNodes], byKey = new Map(), used = new Set();
    old.forEach(n => { const k = keyOf(n); if (k) byKey.set(n.nodeName + '#' + k, n); });
    let p = 0, i = 0;
    for (const nb of [...b.childNodes]) {
      const k = keyOf(nb);
      let m = null;
      if (k) { m = byKey.get(nb.nodeName + '#' + k) || null; if (m && used.has(m)) m = null; }
      else {
        while (p < old.length && (used.has(old[p]) || keyOf(old[p]))) p++;
        if (p < old.length && old[p].nodeType === nb.nodeType && old[p].nodeName === nb.nodeName) m = old[p++];
      }
      if (m) { used.add(m); morph(m, nb); } else m = nb;
      if (a.childNodes[i] !== m) a.insertBefore(m, a.childNodes[i] || null);
      i++;
    }
    for (const n of old) if (!used.has(n) && n.parentNode === a) a.removeChild(n);
  }
  function patch(el, html) {
    if (!el) return;
    const t = document.createElement('template');
    t.innerHTML = html;
    kids(el, t.content);
  }

  Object.assign(api, { load, fileOf, tripStops, busSpot, connections, listHtml, cxListHtml, fromToHtml, expandHtml, stopsHtml, openCls, cardHtml, cardsHtml, stateRoutes, onTap, toggle, keepScroll, patch, fmtClock, cleanId });
  window.PaTripStops = api;
})();
