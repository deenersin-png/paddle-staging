// ==========================================================================
// Paddle App — Live "both directions" page: two vertical lines next to each
// other, one per direction, with every bus tag of the EB / WB pages placed
// along its line (same tags, same colours: green / red / yellow by leader-
// follower order, gray for a bus that should be out but isn't on the feed
// (black when a bus logged in on the block but is off the feed now),
// purple on layover with the countdown to its next trip), each with its block
// number; the tag's # is 1, 2, 3… in trip sheet order (seq: earliest trip = 1,
// renumbered as buses finish), not the trip sheet number. Tap a tag for run,
// bus and where it is. Between the two lines: the route's main stops (SEPTA's
// timepoints, bold on the paddle) at their height, so a bus's place on the
// street can be read off the line. The floating round button changes what
// every tag shows next to its #: block, bus number, departure time, OTP (on
// time / late), then block again; it is labelled with what a tap brings next.
//
// Both lines share ONE ruler, so the same street sits at the same height in
// both columns: west / north at the top, east / south at the bottom.
//   WB / NB buses travel UP their line: the left one, its direction and
//     destination in the strip on top, left;
//   EB / SB buses travel DOWN their line: the right one, its direction and
//     destination in the strip at the bottom, right.
// Both strips stay on screen (deen): only the lines slide between them.
// A bus's height = where it is on the route: its live position, else (gray)
// where the timetable says it should be, else (layover) the stop it waits at.
// No shapes file for the route → the buses keep the cards' order, evenly
// spaced, and no stops are shown.
//
//   bothLinesHtml({ shapes, cols: [left, right], nowMin, stopFile, show })
//   col: { dir, label, up, items: [{ cls, nth, seq, blk, tip, dueMs, dueTxt,
//          lat, lng, s, e, layStop, layover, pos, pat,
//          tags: { blk, bus, dep, late: [css class, text] } }] }   (items in the cards' order)
//   stopFile: septa-gtfs data/stops/<route>.json (null = none, undefined = loading)
//   show: which of SHOWS the tags carry
// ==========================================================================

import { dirOf, project } from './pa-lf.js';
import { placeInOrder } from './pa-live-order.js';
export { loadShapes } from './pa-lf-feed.js';
export { dirOf, project };   // block-tracker: where a bus is along its line (pass check)

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normName = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const DOT = { green: '#1f8a4c', red: '#c8102e', yellow: '#f2b705', lay: '#6a3fc1', from: '#1565c0', gray: '#8a909f', black: '#1b1b1f',
              'green-0': '#156b37', 'green-1': '#1f8a4c', 'green-2': '#3fa766', 'green-3': '#6cc18a', 'green-4': '#98d8ad', 'green-5': '#c3ecd0',
              'red-0': '#f7b3ba', 'red-1': '#f08893', 'red-2': '#e2566a', 'red-3': '#c8102e', 'red-4': '#a00c25', 'red-5': '#75061a' };
const clamp01 = x => Math.max(0, Math.min(1, x));

const PILL_H = 24;   // px, one row of a tag
const LAY_H = 44;    // px, a layover tag (second row: countdown)
const SEP = 6;       // px between two tags
const PAD = 16;      // px kept free at both ends of a line
const TRACK = 22;    // px width of the line strip (line + dots + stems)
const STOP_SP = 54;  // px at least between two stop names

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

function stopNamed(shapes, name) {
  const n = normName(name);
  if (!shapes || !n) return null;
  for (const d of Object.values(shapes.dirs)) {
    const s = d.stops.find(x => normName(x.name) === n);
    if (s) return [s.lat, s.lng];
  }
  return null;
}

// The shared ruler: the down direction's line top → bottom, else the up
// direction's line read backwards.
function rulerOf(shapes, cols) {
  if (!shapes) return null;
  const down = cols.find(c => !c.up), up = cols.find(c => c.up);
  const dd = down && dirOf(shapes, down.dir), du = up && dirOf(shapes, up.dir);
  if (dd && dd.main && dd.main.len) return { line: dd.main, flip: false, dir: dd };
  if (du && du.main && du.main.len) return { line: du.main, flip: true, dir: du };
  return null;
}

// 0 = top of the lines, 1 = bottom; null = can't place it.
function fracOf(it, col, ruler, shapes, nowMin) {
  const onRuler = ll => {
    if (!ll) return null;
    const p = project(ruler.line, ll[0], ll[1]);
    if (!p) return null;
    const f = clamp01(p.d / ruler.line.len);
    return ruler.flip ? 1 - f : f;
  };
  const lat = parseFloat(it.lat), lng = parseFloat(it.lng);
  if (isFinite(lat) && isFinite(lng) && lat && lng) return onRuler([lat, lng]);
  const own = dirOf(shapes, col.dir);
  const line = own && own.main;
  if (it.layover) {
    const at = onRuler(stopNamed(shapes, it.layStop));
    if (at != null) return at;
    return col.up ? 1 : 0;   // the start of its next trip
  }
  if (line && it.s != null && it.e != null && it.e > it.s) {
    const f = clamp01((nowMin - it.s) / (it.e - it.s));
    return onRuler(pointAt(line, f * line.len));
  }
  return null;
}

// Wanted tops → tops where no two tags overlap, kept inside the line.
function spread(want, hs, H) {
  const idx = want.map((y, i) => i).sort((a, b) => want[a] - want[b]);
  const out = want.slice();
  let prevEnd = -Infinity;
  for (const i of idx) { out[i] = Math.max(out[i], prevEnd + SEP, 4); prevEnd = out[i] + hs[i]; }
  let nextTop = Infinity;
  for (let k = idx.length - 1; k >= 0; k--) { const i = idx[k]; out[i] = Math.min(out[i], nextTop - SEP - hs[i], H - 4 - hs[i]); nextTop = out[i]; }
  return out;
}

// ── Stops ────────────────────────────────────────────────────
// "Chestnut St & 55th St" on a Chestnut St route reads "55th St"; a name
// without a cross street ("69th St Transit Center") stays whole.
function shortNames(stops) {
  const clean = n => String(n || '').replace(/\s+-\s+.*$/, '').trim();
  const count = {};
  stops.forEach(s => clean(s.name).split(/\s*&\s*/).forEach(p => { if (p) count[p] = (count[p] || 0) + 1; }));
  return stops.map(s => {
    const n = clean(s.name), parts = n.split(/\s*&\s*/);
    if (parts.length !== 2) return n;
    const [a, b] = parts, ca = count[a] || 0, cb = count[b] || 0;
    if (ca >= 3 && ca > cb) return b;
    if (cb >= 3 && cb > ca) return a;
    return n;
  });
}
// How "major" a stop is: transit centers, stations, loops, Broad St, City
// Hall, then the round-numbered streets (40th, 30th…), then the 5s.
function stopScore(name) {
  if (/transit|station|terminal|loop|plaza|city hall|center|ctr|mall|hospital|broad st|airport|bridge/i.test(name)) return 3;
  const m = name.match(/\b(\d+)(st|nd|rd|th)\b/i);
  if (m) { const n = +m[1]; if (n % 10 === 0) return 2; if (n % 5 === 0) return 1; }
  return 0;
}
// SEPTA's main stops: the timepoints of the route's regular trips, both
// directions. Returns [{ name, y, tick }] - one entry per name; y in px, tick =
// { left, right } heights of the marks on each line. A stop whose neighbour
// street is the other direction's timepoint (21: 23rd St EB, 22nd St WB)
// shares its line with it. null = no timepoints known for this route.
const REG_SHARE = 0.1;     // a pattern counts from this share of its direction's trips
const OFF_LINE = 0.35;     // miles; further from the line = on a branch, not shown
const PAIR_MI = 0.2;       // miles; two directions' neighbour streets share a label
const END_MI = 0.12;       // miles; this close to an end = that terminal
const LABEL_SP = 30;       // px between two names
const dirKey = d => String(d || '').trim().charAt(0).toUpperCase();
function timepoints(file, ruler, col) {
  const id = Object.keys(file.d || {}).find(k => dirKey(file.d[k]) === dirKey(col.dir));
  if (id == null) return [];
  const trips = new Map();
  let total = 0;
  for (const t of Object.values(file.t)) if (String(t[4]) === id) { trips.set(t[0], (trips.get(t[0]) || 0) + 1); total++; }
  const all = new Map(), flagged = new Set();
  for (const [pi, n] of trips) for (const [, sid, tp] of file.p[pi]) {
    const x = file.s[sid];
    if (!x) continue;
    all.set(sid, { name: x[0], lat: x[1], lng: x[2] });
    if (tp && n >= total * REG_SHARE) flagged.add(sid);
  }
  const ids = [...all.keys()], names = shortNames([...all.values()]), out = [];
  ids.forEach((sid, i) => {
    if (!flagged.has(sid)) return;
    const s = all.get(sid), p = project(ruler.line, s.lat, s.lng);
    if (!p || p.off > OFF_LINE || p.d < END_MI || p.d > ruler.line.len - END_MI) return;
    if (!out.some(o => o.name === names[i])) out.push({ name: names[i], d: ruler.flip ? ruler.line.len - p.d : p.d });
  });
  return out.sort((a, b) => a.d - b.d);
}
// "23rd St" + "22nd St" → "23rd / 22nd St"
function pairName(a, b) {
  const end = a.match(/ \S+$/), short = end && !/&/.test(a) && b.endsWith(end[0]) ? a.slice(0, -end[0].length) : a;
  return short + ' / ' + b;
}
function mainStops(file, ruler, cols) {
  const [L, R] = cols.map(c => timepoints(file, ruler, c));
  if (!L.length && !R.length) return null;
  const rows = L.map(l => ({ l, r: R.find(r => r.name === l.name) || null }));
  const free = R.filter(r => !rows.some(x => x.r === r));
  for (const r of free) {
    const near = rows.filter(x => !x.r && Math.abs(x.l.d - r.d) <= PAIR_MI).sort((a, b) => Math.abs(a.l.d - r.d) - Math.abs(b.l.d - r.d))[0];
    if (near) near.r = r; else rows.push({ l: null, r });
  }
  return rows.map(({ l, r }) => ({
    name: l && r && l.name !== r.name ? pairName(l.name, r.name) : (l || r).name,
    d: l && r ? (l.d + r.d) / 2 : (l || r).d, left: l && l.d, right: r && r.d,
  })).sort((a, b) => a.d - b.d);
}
// Names at their stops' heights, moved apart just enough not to overlap.
function placeStops(rows, len, H) {
  const y = d => PAD + clamp01(d / len) * (H - 2 * PAD);
  const tops = spread(rows.map(r => y(r.d) - LABEL_SP / 2 + SEP / 2), rows.map(() => LABEL_SP - SEP), H);
  return rows.map((r, i) => ({ name: r.name, y: tops[i] + (LABEL_SP - SEP) / 2,
    tick: { left: r.left == null ? null : y(r.left), right: r.right == null ? null : y(r.right) } }));
}

// Routes without timepoints in the timetable: a guess from the names. The
// stops worth a name between the lines: major ones first, each at least
// STOP_SP from the next, none on top of the end terminals' names.
function majorStops(ruler, H) {
  const st = ruler.dir.stops.filter(s => s.d != null);
  const names = shortNames(st);
  const cand = st.map((s, i) => {
    const f = clamp01(s.d / ruler.line.len);
    return { name: names[i], y: PAD + (ruler.flip ? 1 - f : f) * (H - 2 * PAD), score: stopScore(s.name) };
  }).filter(c => c.y > PAD + 30 && c.y < H - PAD - 30);
  cand.sort((a, b) => b.score - a.score || a.y - b.y);
  const out = [], seen = new Set();
  for (const c of cand) {
    if (seen.has(c.name)) continue;
    if (out.some(o => Math.abs(o.y - c.y) < STOP_SP)) continue;
    out.push(c); seen.add(c.name);
  }
  return out.sort((a, b) => a.y - b.y).map(o => ({ name: o.name, y: o.y, tick: { left: o.y, right: o.y } }));
}

// ── What the tags show ───────────────────────────────────────
// In the button's order; the label is what the button says when a tap shows it.
export const SHOWS = [['blk', 'Block #'], ['bus', 'Bus #'], ['dep', 'Departs'], ['late', 'OTP']];
// One floating button for the page: stays on screen while the lines scroll,
// and can be dragged anywhere (kept on this phone, as a share of the free
// area so it fits any screen). A tap calls onPick with the next choice.
const POS_KEY = 'bt_both_btn';
let btn = null, btnPos = null, pick = null;
// Between the two pinned strips.
function btnArea() {
  const bar = document.getElementById('bottomBar'), hdr = document.querySelector('.header, header');
  const strip = document.querySelector('.bl-ends'), sh = strip ? strip.offsetHeight : 0;
  const top = (hdr && getComputedStyle(hdr).position === 'sticky' ? (parseFloat(getComputedStyle(hdr).top) || 0) + hdr.offsetHeight : 0) + sh;
  const end = (bar && bar.offsetHeight ? bar.getBoundingClientRect().top : window.innerHeight) - sh;
  const page = document.body.getBoundingClientRect(), x0 = page.left + 6;   // on a computer the app is a column
  return { x0, x1: Math.max(x0, page.right - btn.offsetWidth - 6), y0: top + 6, y1: Math.max(top + 6, end - btn.offsetHeight - 8) };
}
function placeBtn() {
  if (!btn || btn.hidden) return;
  const a = btnArea(), p = btnPos || { x: 1, y: 1 };       // bottom right until it is moved
  btn.style.left = a.x0 + clamp01(p.x) * (a.x1 - a.x0) + 'px';
  btn.style.top = a.y0 + clamp01(p.y) * (a.y1 - a.y0) + 'px';
}
function makeBtn() {
  btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'bl-btn';
  try { const p = JSON.parse(localStorage.getItem(POS_KEY)); if (p && isFinite(p.x) && isFinite(p.y)) btnPos = p; } catch (_) {}
  let from = null, moved = false;
  btn.addEventListener('pointerdown', e => {
    const r = btn.getBoundingClientRect();
    from = { x: e.clientX, y: e.clientY, l: r.left, t: r.top }; moved = false;
    try { btn.setPointerCapture(e.pointerId); } catch (_) {}
  });
  btn.addEventListener('pointermove', e => {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    if (!moved && Math.hypot(dx, dy) < 8) return;          // a shaky tap is still a tap
    moved = true;
    const a = btnArea();
    btnPos = { x: clamp01((from.l + dx - a.x0) / ((a.x1 - a.x0) || 1)), y: clamp01((from.t + dy - a.y0) / ((a.y1 - a.y0) || 1)) };
    placeBtn();
  });
  const end = () => {
    if (from && moved) try { localStorage.setItem(POS_KEY, JSON.stringify(btnPos)); } catch (_) {}
    from = null;
  };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('click', () => { if (moved) { moved = false; return; } if (pick) pick(btn.dataset.next); });
  window.addEventListener('resize', placeBtn);
  document.body.appendChild(btn);
}
export function showButton(visible, show, onPick) {
  if (!btn) { if (!visible) return; makeBtn(); }
  pick = onPick;
  btn.hidden = !visible;
  if (!visible) return;
  const [k, label] = SHOWS[(SHOWS.findIndex(x => x[0] === show) + 1) % SHOWS.length];
  btn.dataset.next = k;
  btn.setAttribute('aria-label', 'Show ' + (k === 'late' ? 'on-time performance' : label) + ' on every bus');
  btn.textContent = label;
  placeBtn();
  requestAnimationFrame(placeBtn);   // again once the strips are drawn
}
function valueHtml(it, show) {
  const t = it.tags || {};
  if (show === 'bus') return '<span class="bl-val bl-bus' + (t.bus ? '' : ' none') + '">' + esc(t.bus || 'Pending') + '</span>';
  if (show === 'dep') return '<span class="bl-val bl-dep">' + esc(t.dep || '—') + '</span>';
  if (show === 'late') { const [cls, txt] = t.late || ['none', '—']; return '<span class="bl-val bl-late ' + esc(cls) + '">' + esc(txt) + '</span>'; }
  return '<span class="bl-blk' + (it.blk ? '' : ' none') + '">' + esc(it.blk || '—') + '</span>';
}

// ── One direction's line ─────────────────────────────────────
function columnHtml(col, ruler, shapes, nowMin, H, side, stops, show) {
  const n = col.items.length;
  // Wanted centre of each tag's dot on the line.
  let fr = ruler ? col.items.map(it => fracOf(it, col, ruler, shapes, nowMin)) : col.items.map(() => null);
  // Drawn in the real order (pa-live-order.js): live buses by the stop they
  // are heading to (a tie: the lower number leads), a black / gray bus at its
  // timetable spot but in its number's slot.
  const ord = col.items.map((it, i) => it.layover || fr[i] == null ? null : {
    i, seq: it.seq || it.nth, p: col.up ? 1 - fr[i] : fr[i], timed: !(isFinite(parseFloat(it.lat)) && parseFloat(it.lat)),
    pos: it.pos || 0, pat: it.pat || null });
  placeInOrder(ord);
  ord.forEach(o => { if (o) fr[o.i] = col.up ? 1 - o.p : o.p; });
  // Unplaced buses (and every bus without a shapes file) keep the cards'
  // order: top → bottom for an up line, bottom → top for a down line.
  if (fr.some(f => f == null)) {
    const even = i => (col.up ? i + 0.5 : n - i - 0.5) / n;
    fr = fr.map((f, i) => f == null ? even(i) : f);
  }
  const want = fr.map(f => PAD + f * (H - 2 * PAD));
  const hs = col.items.map(it => it.layover ? LAY_H : PILL_H);
  const tops = spread(want.map(y => y - PILL_H / 2), hs, H);
  const x = side === 'left' ? TRACK - 8 : 8;       // the line, toward the middle
  const edge = side === 'left' ? 0 : TRACK;        // where the tags start
  let svg = '<svg class="bl-svg" width="' + TRACK + '" height="' + H + '" viewBox="0 0 ' + TRACK + ' ' + H + '" aria-hidden="true">';
  svg += '<line class="bl-line" x1="' + x + '" y1="0" x2="' + x + '" y2="' + H + '"/>';
  // A tick on the line at each named stop.
  const ticks = stops.map(s => s.tick[side]).filter(y => y != null);
  for (const y of ticks) svg += '<line class="bl-tick" x1="' + (x - 5) + '" y1="' + y.toFixed(1) + '" x2="' + (x + 5) + '" y2="' + y.toFixed(1) + '"/>';
  // Arrows on the line: which way its buses go (between the stop ticks).
  for (let y = 40; y < H - 30; y += 110) {
    if (ticks.some(t => Math.abs(t - y) < 12)) continue;
    svg += col.up ? '<path class="bl-chev" d="M' + (x - 4) + ' ' + (y + 3) + ' L' + x + ' ' + (y - 2) + ' L' + (x + 4) + ' ' + (y + 3) + '"/>'
                  : '<path class="bl-chev" d="M' + (x - 4) + ' ' + (y - 3) + ' L' + x + ' ' + (y + 2) + ' L' + (x + 4) + ' ' + (y - 3) + '"/>';
  }
  let pills = '';
  col.items.forEach((it, i) => {
    const c = DOT[it.cls] || DOT.green, yDot = want[i], yTag = tops[i] + PILL_H / 2;
    svg += '<line class="bl-stem" stroke="' + c + '" x1="' + x + '" y1="' + yDot.toFixed(1) + '" x2="' + edge + '" y2="' + yTag.toFixed(1) + '"/>';
    svg += '<circle class="bl-dot" fill="' + c + '" cx="' + x + '" cy="' + yDot.toFixed(1) + '" r="5"/>';
    // 1, 2, 3… in trip sheet order per direction (seq), not the trip sheet number.
    const tag = '<span class="at-nth ' + esc(it.cls) + '">#' + esc(it.seq || it.nth || '?') + '</span>';
    // What the round button picked (run, bus and place: tap the tag).
    const val = valueHtml(it, show);
    const row = '<span class="bl-row1">' + (side === 'left' ? val + tag : tag + val) + '</span>';
    // Came over from another route: its departure time here, no countdown.
    const due = it.depTxt && show === 'dep' ? '' : it.depTxt ? '<span class="bl-due">' + esc(it.depTxt) + '</span>'
      : it.layover ? '<span class="bl-due">⚓ <span data-due-ms="' + esc(it.dueMs) + '">' + esc(it.dueTxt) + '</span></span>' : '';
    pills += '<button type="button" class="bl-pill bl-' + esc(it.cls) + '" style="top:' + tops[i].toFixed(1) + 'px" data-tip="' + esc(it.tip) + '">' + row + due + '</button>';
  });
  svg += '</svg>';
  const tags = '<div class="bl-tags">' + pills + '</div>';
  return '<div class="bl-col bl-' + side + '" style="height:' + H + 'px">' + (side === 'left' ? tags + svg : svg + tags) + '</div>';
}

export function bothLinesHtml({ shapes, cols, nowMin, stopFile, show }) {
  if (!SHOWS.some(([k]) => k === show)) show = 'blk';
  const ruler = rulerOf(shapes, cols);
  const need = c => c.items.reduce((s, it) => s + (it.layover ? LAY_H : PILL_H) + SEP, 0);
  const main = ruler && stopFile && stopFile.t ? mainStops(stopFile, ruler, cols) : null;
  const H = Math.max(640, Math.max(...cols.map(need)) + 2 * PAD + 20, main ? main.length * LABEL_SP + 2 * PAD : 0);
  // The two ends of the route (the ruler's first and last stop).
  let topStop = '', botStop = '';
  // While the timepoints load: no names rather than guessed ones.
  const stops = main ? placeStops(main, ruler.line.len, H) : ruler && stopFile !== undefined ? majorStops(ruler, H) : [];
  if (ruler) {
    const st = ruler.dir.stops.filter(s => s.d != null).sort((a, b) => a.d - b.d);
    if (st.length) { topStop = st[0].name; botStop = st[st.length - 1].name; }
    if (ruler.flip) [topStop, botStop] = [botStop, topStop];
  }
  // Each direction's own last stop is its destination; else the route's end.
  const destOf = (col, end) => {
    const own = col && dirOf(shapes, col.dir);
    const st = own && own.stops ? own.stops.filter(s => s.d != null) : [];
    return st.length ? st.reduce((a, b) => (b.d > a.d ? b : a)).name : end;
  };
  // "Chelten Av & Germantown Av - FS", "Wissahickon Transit Center dropoff": the place only.
  const place = n => String(n || '').replace(/\s+-\s+.*$/, '').replace(/\s+(dropoff|drop off)$/i, '').trim();
  const up = cols.find(c => c.up), down = cols.find(c => !c.up);
  const arrow = d => '<svg class="bl-arr" viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  // The arrow sits between the direction and its terminal, next to both.
  const strip = (col, where) => {
    const dir = '<span class="bl-lbl">' + esc(col ? col.label : '') + '</span>';
    const end = '<span class="bl-end">' + esc(place(destOf(col, where === 'top' ? topStop : botStop))) + '</span>';
    return '<div class="bl-ends ' + where + '">' + (where === 'top' ? dir + arrow('M12 20V5M5 12l7-7 7 7') + end : end + arrow('M12 4v15M5 12l7 7 7-7') + dir) + '</div>';
  };
  const mid = '<div class="bl-mid" style="height:' + H + 'px">' +
    stops.map(s => '<span class="bl-stop" style="top:' + s.y.toFixed(1) + 'px">' + esc(s.name) + '</span>').join('') + '</div>';
  const [L, R] = cols;
  let h = '<div class="bl">';
  h += strip(up, 'top');
  h += '<div class="bl-cols">' + columnHtml(L, ruler, shapes, nowMin, H, 'left', stops, show) + mid + columnHtml(R, ruler, shapes, nowMin, H, 'right', stops, show) + '</div>';
  h += strip(down, 'bot');
  return h + '</div>';
}
