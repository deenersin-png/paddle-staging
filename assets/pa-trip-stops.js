// Trip sheet scorecards' main stops (Trip Sheets and Live in
// block-tracker.html; My Run's day list in home.html): a tap on the From / To
// lines - From stays, To moves down and the main stops with their times show in
// between, the live bus on the last stop passed and NEXT on the coming one.
// A live refresh patches the cards in place (patch()): open panels stay open,
// lists keep their scroll position, only what changed is touched.
//
// Data: septa-gtfs data/stops/<route>.json (build.js emitStops):
//   s  { stop_id: [name, lat, lng] }
//   p  [[[seq, stop_id, timepoint], …]]      stop patterns
//   o  [[minutes after the first stop, …]]
//   t  { trip_id: [p, o, start minute (GTFS clock), sv, direction] }
//   sv [[service_id, 'SMTWTFS' flags]]       d { direction_id: name }
(function () {
  'use strict';
  const GTFS = 'https://deenersin-png.github.io/septa-gtfs/data';

  // open = cards with the stops open (card keys)
  const api = { onChange: null, open: new Set() };
  const files = new Map();                  // route → data | null | Promise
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

  // The panel starts from the trip's stops and the bus.
  //   it = { route: GTFS file name, ids, s: start (display clock), live,
  //          done, note }
  function tripView(it) {
    const data = fileOf(it.route);
    if (data === undefined) return { msg: 'Loading stops…', loading: true };
    const stops = tripStops(data, it.ids);
    if (!stops) return { msg: 'No stop list for this trip yet.' };
    return { data, stops, shift: Math.round((it.s - stops[0].g) / 1440) * 1440, spot: busSpot(stops, it.live, it.ids, it.done) };
  }
  const msgHtml = t => '<div class="st-msg">' + esc(t) + '</div>';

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

  // The From / To lines, the main stops in between. A closed panel stays
  // empty. Card class while open: st-open.
  function openCls(key) { return api.open.has(key) ? ' st-open' : ''; }
  //   s, e: the trip's start and end; first, last: its terminals
  function fromToHtml(key, item, s, first, e, last) {
    const open = api.open.has(key), m = open ? marksOf(item) : { from: '', to: '' };
    const line = (k, cls, t, lbl, name, mark, chev) => '<button type="button" class="at-start ft ' + cls + '" data-k="' + k + '" data-exp="stops" aria-expanded="' + open + '">' +
      '<span class="at-end-t">' + fmtClock(t) + '</span><span class="at-start-lbl">' + lbl + '</span><span class="at-arr-txt">' + esc(name) + '</span>' +
      '<span class="ft-mark">' + mark + '</span>' + (chev ? '<span class="st-chev">▾</span>' : '') + '</button>';
    return (first ? line('ftf', 'ft-from', s, 'From', first, m.from, true) : '') +
      '<div class="st-wrap stw" data-k="stw"><div class="st-in">' + (open && item ? listHtml(item, true) : '') + '</div></div>' +
      (last ? line('ftt', 'ft-to', e, 'To', last, m.to, !first) : '');
  }
  // My Run's day list: every main stop, the terminals too; the row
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
    if (loc) h += '<div class="at-loc" data-k="loc">' + loc + '</div>';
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
    // The bus ahead (My Run): its tags.
    const l = c.lead;
    if (l && !c.done) h += '<div class="at-lead-box"><div class="at-trips at-lead">' +
      (l.pos ? '<span class="at-dir">' + posText(l.pos, l.dirShort) + '</span>' : '<span class="at-dir">' + esc(l.left) + ' ' + esc(l.dirShort || '') + '</span>') +
      (l.vid ? '<span class="at-bus">' + BUS_ICO + ' ' + esc(l.vid) + '</span>' : '<span class="at-bus unknown">' + BUS_ICO + ' Bus# pending</span>') +
      (window.PaTags ? window.PaTags.blockTag(l.route, l.blk) : '<span class="at-blk">' + esc(l.blk) + '</span>') +
      '<span class="at-lead-tag">LEADER</span></div></div>';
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
  // A tap on the From / To lines (or a My Run day list row) opens or closes the
  // main stops. Returns true when it handled the tap.
  //   itemFor(key) -> the card's item (see tripView)
  function onTap(e, itemFor) {
    const card = e.target.closest && e.target.closest('[data-stops]');
    const b = card && e.target.closest('[data-exp]');
    if (!b || !card.contains(b)) return false;
    toggle(card, itemFor);
    return true;
  }
  let revealKey = '';
  function toggle(card, itemFor) {
    const key = card.dataset.stops, inner = card.querySelector('.stw > .st-in');
    if (!key || !inner) return;
    const aria = on => card.querySelectorAll('[data-exp]').forEach(b => b.setAttribute('aria-expanded', String(on)));
    const lines = card.querySelectorAll('.ft'), mark = m => lines.forEach(l => { l.querySelector('.ft-mark').innerHTML = l.classList.contains('ft-to') ? m.to : m.from; });
    if (api.open.has(key)) {
      api.open.delete(key); listY.delete(key);
      card.classList.remove('st-open'); aria(false); mark({ from: '', to: '' });
      return;
    }
    api.open.add(key);
    const it = itemFor(key);
    if (it) { inner.innerHTML = listHtml(it, lines.length > 0); mark(marksOf(it)); }
    aria(true);
    revealKey = key;
    requestAnimationFrame(() => { if (!api.open.has(key)) return; card.classList.add('st-open'); track(card, true); });
    setTimeout(() => reveal(card), 280);
  }
  // Each open list keeps its scroll position (by card); it starts with the bus (or the next stop) in its middle.
  const listY = new Map();
  function track(card, center) {
    const list = card.querySelector('.stw .st-list');
    if (!list) return;
    const k = card.dataset.stops;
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
  function reveal(card) {
    if (!card || card.dataset.stops !== revealKey) return;
    const list = card.querySelector('.stw .st-list');
    if (!list) return;                    // still loading: done after the load
    revealKey = '';
    const bar = document.getElementById('bottomBar');
    const barTop = bar && bar.offsetHeight ? bar.getBoundingClientRect().top : window.innerHeight;
    const hdr = document.querySelector('.header, .hd, header');
    const top = hdr && getComputedStyle(hdr).position === 'sticky' ? hdr.getBoundingClientRect().bottom : 0;
    const last = card.querySelector('.ft-to') || list;   // the To line, pushed under the list
    const by = Math.min(last.getBoundingClientRect().bottom - barTop + 8, card.getBoundingClientRect().top - top - 8);
    if (by > 0) window.scrollBy({ top: by, behavior: 'smooth' });
  }
  // After `el` was drawn or patched: open lists get their scroll position
  // back; a list that just appeared (its data came in) is set up - the stop
  // list centred on the bus - and brought into view once.
  function keepScroll(el) {
    return () => {
      if (!api.open.size) return;
      el.querySelectorAll('[data-stops]').forEach(c => {
        if (!c.classList.contains('st-open') || !c.querySelector('.stw .st-list')) return;
        const fresh = !listY.has(c.dataset.stops);
        track(c, fresh);
        if (fresh) reveal(c);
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

  Object.assign(api, { load, fileOf, tripStops, busSpot, listHtml, fromToHtml, stopsHtml, openCls, cardHtml, cardsHtml, stateRoutes, onTap, toggle, keepScroll, patch, fmtClock, cleanId });
  window.PaTripStops = api;
})();
