// ==========================================================================
// Paddle App - passenger page (ride.html?b=<block>), opened from the QR code a
// driver shows on the bus. The passenger's bus drives down one vertical line;
// the routes it meets cross that line left to right and right to left, with
// their live buses, and each bus says if the passenger will likely catch it.
// Data and the catch / miss estimate: pa-ride-data.js.
// ==========================================================================
import { buildView, fetchFeed, loadStops, blockTrips, loadCalendar, nowET, clock, STALE_MIN } from './pa-ride-data.js';

const EVERY_MS = 30000;          // SEPTA's feed changes about this often
const EDGE_MIN = 20;             // a bus this many minutes away sits at the edge
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const block = (params.get('b') || '').trim().replace(/[^0-9A-Za-z-]/g, '').slice(0, 8);

const files = new Map();         // connecting route -> its stops file
let demo = null, feed = null, feedAt = 0, feedOk = null, view = null, only = '', trips = null, busy = false;
const clockNow = () => (demo ? demo.clock() : nowET());

const BUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 2h12a3 3 0 0 1 3 3v12a2 2 0 0 1-1 1.7V21a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1v-2h-9v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2.3A2 2 0 0 1 3 17V5a3 3 0 0 1 3-3z"/><path fill="#fff" d="M5.5 6h13v6h-13z"/><circle cx="7.5" cy="15.5" r="1.3" fill="#fff"/><circle cx="16.5" cy="15.5" r="1.3" fill="#fff"/></svg>';
const WORDS = { likely: ['✓', 'Likely catch'], tight: ['!', 'Close call'], miss: ['✕', 'Probably miss'] };

// ---- loading -----------------------------------------------------------------
async function refresh() {
  if (busy || !block) return;
  busy = true;
  try {
    if (demo) { feed = await demo.feed(files); feedOk = true; feedAt = Date.now(); }
    else {
      try { feed = await fetchFeed(); feedOk = true; feedAt = Date.now(); }
      catch (_) { feedOk = false; if (Date.now() - feedAt > 180000) feed = null; }    // too old to go by
    }
    await rebuild();
    await loadConnecting();
  } catch (_) {
    if (!view) message('Could not load the timetable', 'Check your connection. Trying again shortly.');
  } finally { busy = false; }
}
async function rebuild() {
  if (demo) trips = demo.trips;
  else if (!trips || trips._iso !== nowET().iso) {
    const iso = nowET().iso;
    trips = null;
    // Only needed while the bus is off the feed: it is a big download.
    if (!(feed && feed.list.some(b => b.block === block))) { trips = await blockTrips(block, await loadCalendar(), iso); trips._iso = iso; }
  }
  view = await buildView(block, { feed, feedOk, clockNow: clockNow(), trips });
  draw();
}
async function loadConnecting() {
  if (!view || !view.need) return;
  const todo = view.need.filter(r => !files.has(r));
  if (!todo.length) return;
  let timer = null;
  await Promise.all(todo.map(r => loadStops(r).then(f => {
    files.set(r, f);
    if (!timer) timer = setTimeout(() => { timer = null; draw(); }, 250);
  }, () => {})));
  clearTimeout(timer);
  if (demo) { feed = await demo.feed(files); await rebuild(); } else draw();
}

// ---- drawing --------------------------------------------------------------------
function message(title, text, form) {
  $('top').innerHTML = '';
  $('chips').innerHTML = '';
  $('main').innerHTML = '<div class="msg"><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' + (form ? '<form action="ride.html" method="get">' +
    '<label for="b">Block number</label><div class="msg-row"><input id="b" name="b" inputmode="numeric" autocomplete="off" required maxlength="8"><button>Show my bus</button></div></form>' : '') + '</div>';
}
function lateHtml(late) {
  return late > 0 ? '<span class="tag late">' + late + ' min late</span>' : late < 0 ? '<span class="tag early">' + -late + ' min early</span>' : '<span class="tag ok">On time</span>';
}
function topHtml(v) {
  const s = v.stops, n = v.next;
  let line, tag;
  if (v.state === 'live') {
    line = n === 0 ? 'At ' + s[0].name + ', leaving about ' + clock(s[0].g + v.delay) : 'Next stop: ' + s[n].name;
    tag = v.feedOk === false ? '<span class="tag old">Live data paused</span>' : v.staleMin >= STALE_MIN ? '<span class="tag old">Last seen ' + v.staleMin + ' min ago</span>'
      : '<span class="tag live"><i></i>LIVE</span>' + lateHtml(v.late);
  } else {
    line = v.startsAt > v.clockNow.min ? 'Leaves ' + s[0].name + ' at ' + clock(v.startsAt) : 'By the timetable, near ' + s[n].name;
    tag = '<span class="tag old">' + (v.feedOk === false ? 'SEPTA live data not answering' : 'Bus not live right now') + '</span><span class="tag plain">Timetable</span>';
  }
  return '<div class="rt"><span class="rt-no">' + esc(v.route) + '</span><div><div class="rt-to">to ' + esc(v.to) + '</div><div class="rt-at">' + esc(line) + '</div></div></div>' +
    '<div class="tags">' + tag + '</div>';
}
function chipsHtml(rows) {
  const all = [...new Set(rows.flatMap(r => r.routes.map(x => x.route)))];
  all.sort((a, b) => (parseInt(a) || 1e4) - (parseInt(b) || 1e4) || a.localeCompare(b));
  if (only && !all.includes(only)) all.push(only);
  if (all.length < 2 && !only) return '';
  return '<div class="chips-t" id="chips-t">Which route are you changing to?</div><div class="chips" role="group" aria-labelledby="chips-t">' +
    [''].concat(all).map(r => '<button type="button" data-only="' + esc(r) + '" aria-pressed="' + (r === only) + '">' + esc(r || 'All') + '</button>').join('') + '</div>';
}
// One crossing route: its line across ours with the buses coming, then what
// each direction's next buses mean for the passenger.
function crossHtml(x) {
  let buses = '';
  for (const d of x.dirs) for (const b of d.buses) if (b.live && b.away <= EDGE_MIN) {
    const off = 9 + 36 * Math.max(0, b.away) / EDGE_MIN;       // % from the middle
    buses += '<span class="xb ' + b.verdict + '" style="left:' + (d.right ? 50 - off : 50 + off).toFixed(1) + '%">' + BUS + '<em>' + Math.max(0, Math.round(b.away)) + 'm</em></span>';
  }
  const L = x.dirs.find(d => d.right), R = x.dirs.find(d => !d.right);
  const side = (d, cls) => {
    if (!d) return '<div class="xd ' + cls + ' none"></div>';
    return '<div class="xd ' + cls + '"><div class="xd-h">' + (d.right ? esc(x.route + ' ' + d.dir) + ' →' : '← ' + esc(x.route + ' ' + d.dir)) + '</div><div class="xd-to">to ' + esc(d.to) + '</div>' +
      d.buses.map(b => '<div class="xt ' + b.verdict + '"><b>' + clock(b.g) + '</b><span>' + WORDS[b.verdict][0] + ' ' + WORDS[b.verdict][1] + '</span><small>' +
        (b.verdict === 'miss' ? '' : b.wait ? 'wait ' + b.wait + ' min · ' : '') + (b.live ? 'live' : 'timetable') + '</small></div>').join('') + '</div>';
  };
  return '<div class="x"><div class="lane' + (L ? ' toR' : '') + (R ? ' toL' : '') + '"><span class="x-no">' + esc(x.route) + '</span>' + buses + '</div>' +
    '<div class="xds">' + side(L, 'l') + side(R, 'r') + '</div></div>';
}
function stopHtml(s, eta, cls) {
  return '<div class="stop ' + (cls || '') + '"><span><b>' + esc(s.name) + '</b><i>' + esc(clock(eta)) + '</i></span></div>';
}
function draw() {
  const v = view;
  if (!v) return;
  if (v.state === 'unknown') return message('No bus with block ' + block, 'Check the number on the sign, or type it again.', true);
  if (v.state === 'done') return message('No more trips today', 'Block ' + block + ' has no trips left on today’s timetable.');
  if (v.state === 'nostops') return message('This trip has no stop list', 'The bus is running, but its trip is not in the timetable we have. Please check septa.org for connections.');
  const rows = v.connect(files), last = v.stops.length - 1;
  $('top').innerHTML = topHtml(v);
  const chips = chipsHtml(rows);
  if ($('chips')._h !== chips) { const c = $('chips').querySelector('.chips'), x = c ? c.scrollLeft : 0; $('chips').innerHTML = $('chips')._h = chips; const n = $('chips').querySelector('.chips'); if (n) n.scrollLeft = x; }
  // Stops worth a line: the terminal, SEPTA's main stops and every crossing.
  const shown = [];
  for (let i = Math.max(v.next, 1); i <= last; i++) {
    const row = rows.find(r => r.i === i), routes = row ? row.routes.filter(x => !only || x.route === only) : [];
    if (routes.length || i === last || v.stops[i].tp) shown.push({ i, routes });
  }
  let h = '';
  // The stretch the bus is on: from the last stop to the next one listed.
  const prev = v.next > 0 ? v.next - 1 : 0, to = shown[0] ? shown[0].i : last;
  h += stopHtml(v.stops[prev], v.stops[prev].g + (v.next > 0 ? 0 : v.delay), 'past').replace(/<i>.*?<\/i>/, v.next > 0 ? '<i>passed</i>' : '$&');
  h += '<div class="run" id="run"><div class="me' + (v.state === 'live' ? '' : ' off') + '" id="me" data-a="' + v.stops[prev].g + '" data-z="' + v.stops[to].g + '" data-n="' + v.stops[v.next].g + '">' + BUS + '<span>Your bus</span></div></div>';
  for (const { i, routes } of shown) h += stopHtml(v.stops[i], v.stops[i].g + v.delay, i === last ? 'end' : routes.length ? '' : 'plain') + routes.map(crossHtml).join('');
  if (only && !rows.some(r => r.routes.some(x => x.route === only))) h = '<p class="note">No ' + esc(only) + ' connection left on this trip.</p>' + h;
  const pending = v.need.filter(r => !files.has(r)).length;
  if (pending) h += '<p class="note">Loading more connections…</p>';
  if ($('main')._h !== h) $('main').innerHTML = $('main')._h = h;
  moveMe();
}
// Between two reports the bus moves on by the timetable, never past the stop
// SEPTA says it is heading to.
function moveMe() {
  const me = $('me');
  if (!me || !view) return;
  const a = +me.dataset.a, z = +me.dataset.z, n = +me.dataset.n;
  const at = view.next === 0 ? a : Math.min(n, Math.max(a, clockNow().min - view.delay));
  me.style.top = (8 + 76 * (z > a ? Math.min(1, Math.max(0, (at - a) / (z - a))) : 0)) + '%';
}

// ---- start --------------------------------------------------------------------------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-only]');
  if (!b) return;
  only = b.dataset.only;
  draw();
});
async function start() {
  if (!block) { message('Which bus are you on?', 'Type the block number from the sign on the bus.', true); return; }
  $('blk').textContent = 'Block ' + block;
  if (params.has('demo')) {
    $('demo').hidden = false;
    try { demo = await createDemoFor(); } catch (_) {}
    if (!demo) { message('No demo for block ' + block, 'It has no trips today.', true); return; }
  }
  await refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, EVERY_MS);
  setInterval(() => { if (!document.hidden) moveMe(); }, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
const createDemoFor = () => import('./pa-ride-demo.js').then(m => m.createDemo(block));
start();
