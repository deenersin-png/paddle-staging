// ==========================================================================
// Paddle App — live direction map for the Block Tracker's EB / WB pages.
// Every bus on the page as a small bus icon, labelled "#11-9652" (its trip
// number in that direction, then its block), in the same colour as its tag
// on the cards: green / red / yellow by leader-follower order, purple on
// layover, gray for a bus that should be out but isn't on the live feed.
//
// Public page: no account needed. Informational only, like the cards.
//
//   const m = createLiveMap();          // m.el is the map's own element
//   m.attach(slotEl);                   // (re)place it after the page redraws
//   m.update({ route, dir, items });    // items: see markerOf() below
// ==========================================================================

import { loadLeaflet, TILES, TILES_ATTR } from './pa-lf-view.js';
import { loadShapes } from './pa-lf-feed.js';
import { dirOf, project } from './pa-lf.js';
import { placeInOrder } from './pa-live-order.js';

const DOT = { green: '#1f8a4c', red: '#c8102e', yellow: '#f2b705', lay: '#6a3fc1', from: '#1565c0', gray: '#8a909f', black: '#1b1b1f',
              'green-0': '#156b37', 'green-1': '#1f8a4c', 'green-2': '#3fa766', 'green-3': '#6cc18a', 'green-4': '#98d8ad', 'green-5': '#c3ecd0',
              'red-0': '#f7b3ba', 'red-1': '#f08893', 'red-2': '#e2566a', 'red-3': '#c8102e', 'red-4': '#a00c25', 'red-5': '#75061a' };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normName = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
// The app's own bus (the picture next to the menu button).
const BUS_SVG = '<img class="bus-ico" src="' + new URL('./icon-192.png', import.meta.url).href + '" alt="" width="14" height="14">';

// A point `d` miles along a prepared line.
function pointAt(line, d) {
  const { pts, cum } = line;
  if (!pts.length) return null;
  if (d <= 0) return pts[0];
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] >= d) {
      const f = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
    }
  }
  return pts[pts.length - 1];
}

// A stop by name in any direction of the route ("Dock St & Front St").
function stopNamed(shapes, name) {
  const n = normName(name);
  if (!shapes || !n) return null;
  for (const d of Object.values(shapes.dirs)) {
    const s = d.stops.find(x => normName(x.name) === n);
    if (s) return [s.lat, s.lng];
  }
  return null;
}

/**
 * Where an item goes and how it looks, or null if it can't be placed.
 * item: { nth, blk, cls: 'green'|'red'|'yellow'|'gray'|'lay', lat, lng,
 *         layStop (layover: stop name), s, e (ghost: scheduled minutes),
 *         nowMin, vid, title }
 */
function markerOf(it, line, shapes) {
  let ll = null, est = false;
  const lat = parseFloat(it.lat), lng = parseFloat(it.lng);
  if (isFinite(lat) && isFinite(lng) && lat && lng) ll = [lat, lng];
  else if (it.cls === 'lay' || it.cls === 'from') { ll = stopNamed(shapes, it.layStop) || (line && line.pts[0]); est = true; }
  else if ((it.cls === 'gray' || it.cls === 'black') && line && it.s != null && it.e != null && it.e > it.s) {
    // Not on the feed: where the timetable says it should be (kept in
    // number order behind the bus ahead: it._f, see draw()).
    const f = it._f != null ? it._f : Math.max(0, Math.min(1, (it.nowMin - it.s) / (it.e - it.s)));
    ll = pointAt(line, f * line.len); est = true;
  }
  if (!ll) return null;
  return { ll, est, label: '#' + (it.nth || '?') + '-' + it.blk, cls: it.cls || 'green', title: it.title || '' };
}

export function createLiveMap() {
  const el = document.createElement('div');
  el.className = 'lm';
  el.innerHTML = '<div class="lm-map"></div><div class="lm-note"></div>';
  const mapEl = el.querySelector('.lm-map'), noteEl = el.querySelector('.lm-note');
  let map = null, lineLayer = null, busLayer = null, fitKey = '', touched = false, last = null, seq = 0, marks = [];

  async function ensureMap() {
    if (map) return map;
    const Lf = await loadLeaflet();
    if (map) return map;
    // Half-level zoom steps so a pinch or a +/- tap doesn't jump too far.
    map = Lf.map(mapEl, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, zoomSnap: 0.5, zoomDelta: 0.5 });
    Lf.tileLayer(TILES, { maxZoom: 19, attribution: TILES_ATTR }).addTo(map);
    lineLayer = Lf.layerGroup().addTo(map);
    busLayer = Lf.layerGroup().addTo(map);
    map.on('dragstart zoomstart', e => { if (!e.hard) touched = true; });
    map.on('zoomend', layout);
    return map;
  }

  // Place the icons for the current zoom: each label is a box from its bus
  // to the right; one that overlaps an earlier box goes up 20 px until free.
  function layout() {
    if (!map || !busLayer) return;
    const Lf = window.L;
    busLayer.clearLayers();
    const boxes = [];
    for (const m of marks) {
      const p = map.latLngToContainerPoint(m.ll);
      const w = 26 + m.label.length * 6.4;
      let k = 0;
      const hit = y => boxes.some(b => p.x + 5 < b.x + b.w && b.x < p.x + 5 + w && Math.abs(b.y - y) < 19);
      while (k < 12 && hit(p.y - 13 - k * 20)) k++;
      boxes.push({ x: p.x + 5, y: p.y - 13 - k * 20, w });
      const html = '<div class="lm-bus lm-' + m.cls + (m.est ? ' lm-est' : '') + '">' + (k ? '<i class="lm-stem" style="height:' + (k * 20 + 4) + 'px"></i>' : '') + BUS_SVG + '<b>' + esc(m.label) + '</b></div>';
      // The bus's real spot, so a label pushed up still points home.
      Lf.circleMarker(m.ll, { radius: 4, weight: 1.5, color: '#fff', fillColor: DOT[m.cls] || DOT.green, fillOpacity: 1, interactive: false }).addTo(busLayer);
      Lf.marker(m.ll, {
        icon: Lf.divIcon({ className: 'lm-wrap', html, iconSize: null, iconAnchor: [-5, 22 + k * 20] }),
        keyboard: false, title: m.title, zIndexOffset: 1000 - boxes.length,
      }).addTo(busLayer);
    }
  }

  async function draw() {
    const my = ++seq;
    const { route, dir, items, nowMin } = last;
    let shapes = null;
    try { shapes = await loadShapes(route); } catch (_) { shapes = null; }
    let Lf;
    try { await ensureMap(); Lf = window.L; } catch (_) { noteEl.textContent = 'Map could not load (no connection to the map server).'; return; }
    if (my !== seq || !el.isConnected) return;
    map.invalidateSize();
    const ds = dirOf(shapes, dir);
    const line = ds ? ds.mostUsed || ds.main : null;

    // Route line, only when the direction changes.
    const key = route + '|' + dir;
    if (key !== fitKey) {
      lineLayer.clearLayers();
      if (ds) for (const l of Object.values(ds.lines)) Lf.polyline(l.pts, { className: 'lm-route', weight: 4, opacity: 0.75, interactive: false }).addTo(lineLayer);
    }

    // Buses: live ones first so they sit on their real spot; a label that
    // would cover another moves up a row (layover buses at one terminal stack).
    marks = [];
    let missing = 0;
    // Black / gray buses: timetable spot, but in their number's slot behind
    // the bus ahead (pa-live-order.js). Live buses stay on their GPS spot.
    const toDraw = items.map(it => ({ ...it, nowMin }));
    if (line && line.len) {
      placeInOrder(toDraw.map(it => {
        const lat = parseFloat(it.lat), lng = parseFloat(it.lng);
        if (isFinite(lat) && isFinite(lng) && lat && lng) {
          const pr = project(line, lat, lng);
          return pr ? { seq: it.seq || it.nth, p: pr.d / line.len, timed: false, pos: it.pos || 0, pat: it.pat || null } : null;
        }
        if ((it.cls === 'gray' || it.cls === 'black') && it.s != null && it.e != null && it.e > it.s) {
          const o = { seq: it.seq || it.nth, p: Math.max(0, Math.min(1, (nowMin - it.s) / (it.e - it.s))), timed: true, it };
          return o;
        }
        return null;
      })).forEach(o => { if (o && o.timed) o.it._f = o.p; });
    }
    for (const it of toDraw) {
      const m = markerOf(it, line, shapes);
      if (m) marks.push(m); else missing++;
    }
    marks.sort((a, b) => a.est - b.est);
    const placed = marks.map(m => m.ll);
    if (key !== fitKey || (!touched && placed.length && !line)) {
      const pts = line ? line.pts : placed;
      if (pts.length) map.fitBounds(Lf.latLngBounds(pts), { padding: [18, 18] });
      fitKey = key; touched = false;
    }
    layout();
    const nGray = items.filter(x => x.cls === 'gray').length, nBlack = items.filter(x => x.cls === 'black').length;
    const shades = [items.some(x => /^green-[1-5]$/.test(x.cls)) && 'lighter green = later',
                    items.some(x => /^red-/.test(x.cls)) && 'red = passed by its follower, darker = later'].filter(Boolean);
    noteEl.textContent = (shades.length ? shades.join(', ').replace(/^./, c => c.toUpperCase()) + '. ' : '') + (nBlack ? 'Black = bus logged in but not on the live feed now, shown where the timetable puts it. ' : '') +
      (nGray ? 'Gray = no bus on the live feed yet, shown where the timetable puts it. ' : '') +
      'Purple = layover at the terminal.' +
      (items.some(x => x.cls === 'from') ? ' Blue = done on another route, waiting at its first stop here.' : '') + (missing ? ' ' + missing + ' bus' + (missing > 1 ? 'es' : '') + ' without a position not shown.' : '');
  }

  return {
    el,
    attach(slot) {
      if (!slot) return;
      if (el.parentNode !== slot) slot.appendChild(el);
      if (map) map.invalidateSize();
    },
    update(state) {
      last = state;
      draw().catch(e => console.error('[live map]', e));
    },
  };
}
