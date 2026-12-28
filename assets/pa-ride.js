// ==========================================================================
// Paddle App - passenger page (ride.html?b=<block>), opened from the QR code a
// driver shows on the bus, or with a bus or block number typed on top
// (ride.html?q=<number>). The passenger's bus drives down one vertical line;
// the routes it meets cross that line left to right and right to left, with
// their live buses, and each bus says if the passenger will likely catch it.
// Data and the catch / miss estimate: pa-ride-data.js.
// ==========================================================================
import { buildView, fetchFeed, loadStops, blockTrips, loadCalendar, nowET, clock, lookUp, STALE_MIN } from './pa-ride-data.js?v=2';

const EVERY_MS = 30000;          // SEPTA's feed changes about this often
const EDGE_MIN = 20;             // a bus this many minutes away sits at the edge
const FIRST = 3;                 // routes listed at a stop before "+N more"
const opened = new Set();        // stops whose whole list is open
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const clean = k => (params.get(k) || '').trim().replace(/[^0-9A-Za-z-]/g, '').slice(0, 8);
let block = clean('b'), notice = '', allRoutes = false;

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
function message(title, text) {
  $('top').innerHTML = '';
  $('chips').innerHTML = $('chips')._h = ''; $('main')._h = '';
  $('main').innerHTML = '<div class="msg"><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p></div>';
}
function lateHtml(late) {
  return late > 0 ? '<span class="tag late">' + late + ' min late</span>' : late < 0 ? '<span class="tag early">' + -late + ' min early</span>' : '<span class="tag ok">On time</span>';
}
function topHtml(v) {
  const s = v.stops, n = v.next;
  let line, tag, off = '';
  const busNo = v.bus && v.bus.bus && !demo ? '<span class="tag plain">Bus ' + esc(v.bus.bus) + '</span>' : '';
  if (v.state === 'live') {
    line = n === 0 ? 'At ' + s[0].name + ', leaving about ' + clock(s[0].g + v.delay) : 'Next stop: ' + s[n].name;
    tag = v.feedOk === false ? '<span class="tag old">Live data paused</span>' : v.staleMin >= STALE_MIN ? '<span class="tag old">Last seen ' + v.staleMin + ' min ago</span>'
      : '<span class="tag live"><i></i>LIVE</span>' + lateHtml(v.late);
    tag += busNo;
  } else if (v.state === 'layover') {
    line = 'Next trip leaves ' + s[0].name + ' at ' + clock(s[0].g + v.delay);
    tag = (v.feedOk === false ? '<span class="tag old">Live data paused</span>' : '<span class="tag live"><i></i>LIVE</span>') + '<span class="tag plain">Waiting between trips</span>' + busNo;
  } else {
    // Off the feed: say so first, then where the timetable puts it.
    const due = v.startsAt > v.clockNow.min;
    line = due ? 'Leaves at ' + clock(v.startsAt) : 'Should be near ' + s[n].name;
    tag = '<span class="tag old">Not live</span><span class="tag plain">Timetable only</span>';
    // Hours before its next trip the bus isn't missing, it just isn't out.
    const later = due && v.startsAt - v.clockNow.min > 60;
    off = '<div class="nolive"><b>' + (later ? 'Block ' + esc(block) + ' is not out now.' : v.feedOk === false ? 'SEPTA’s live data is not answering.' : 'This bus is currently not live.') + '</b> ' +
      (later ? 'Its next trip leaves ' : 'By the timetable it ' + (due ? 'should leave ' : 'is supposed to be near ')) + esc(due ? s[0].name : s[n].name) + (due ? ' at ' + clock(v.startsAt) : ' now') +
      '. The connections below are timetable estimates for ' + (later ? 'that trip' : 'this bus') + '.</div>';
  }
  return (notice ? '<p class="notice">' + esc(notice) + '</p>' : '') +
    '<div class="rt"><span class="rt-no">' + esc(v.route) + '</span><div><div class="rt-to">to ' + esc(v.to) + '</div><div class="rt-at">' + esc(line) + '</div></div></div>' +
    '<div class="tags">' + tag + '</div>' + off;
}
function chipsHtml(rows) {
  const all = [...new Set(rows.flatMap(r => r.routes.concat(r.feet).map(x => x.route)))];
  all.sort((a, b) => (parseInt(a) || 1e4) - (parseInt(b) || 1e4) || a.localeCompare(b));
  if (only && !all.includes(only)) all.push(only);
  if (all.length < 2 && !only) return '';
  return '<div class="chips-t" id="chips-t">Which route are you changing to?</div><div class="chips' + (allRoutes ? ' all' : '') + '" id="chipbox" role="group" aria-labelledby="chips-t">' +
    [''].concat(all).map(r => '<button type="button" data-only="' + esc(r) + '" aria-pressed="' + (r === only) + '">' + esc(r || 'All') + '</button>').join('') + '</div>' +
    '<button type="button" class="more" id="more" aria-controls="chipbox" aria-expanded="' + allRoutes + '" hidden></button>';
}
// The route buttons wrap; more than two rows fold behind "Show all".
function foldChips() {
  const box = $('chipbox'), more = $('more');
  if (!box) return;
  more.hidden = !allRoutes && box.scrollHeight <= box.clientHeight + 2;
  more.textContent = allRoutes ? 'Show fewer routes' : 'Show all ' + (box.children.length - 1) + ' routes';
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
        (b.verdict === 'miss' ? '' : b.wait ? 'wait ' + b.wait + ' min · ' : '') + (b.live ? 'live' : 'timetable') + '</small></div>').join('') +
      (d.foot ? '<div class="xt-foot"><b>Sooner on foot</b> Get off at ' + esc(d.foot.name) + ' and walk ' + d.foot.walk + ' min: about ' + saved(d.foot.save) + ' sooner.</div>' : '') + '</div>';
  };
  return '<div class="x"><div class="lane' + (L ? ' toR' : '') + (R ? ' toL' : '') + '"><span class="x-no">' + esc(x.route) + '</span>' + buses + '</div>' +
    '<div class="xds">' + side(L, 'l') + side(R, 'r') + '</div></div>';
}
const saved = m => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + m % 60 + ' min' : ''));
// Getting off here and walking to another street catches an earlier bus than
// riding on to where the route is met.
function footHtml(f) {
  const map = 'https://www.google.com/maps/dir/?api=1&travelmode=walking&origin=' + f.from.lat + ',' + f.from.lng + '&destination=' + f.at.lat + ',' + f.at.lng;
  return '<div class="ft"><div class="ft-in"><div class="ft-h"><span class="ft-no">' + esc(f.route) + '</span><b>Get off here, walk about ' + f.walk + ' min</b></div>' +
    '<p>' + esc(f.route + ' ' + f.dir) + ' to ' + esc(f.to) + ' leaves <b>' + esc(f.at.name) + '</b> at <b>' + clock(f.g) + '</b> <small>(' + (f.live ? 'live' : 'timetable') + ')</small></p>' +
    '<p class="ft-s">About ' + saved(f.save) + ' sooner than staying on to ' + esc(f.stay) + '</p>' +
    '<a href="' + esc(map) + '" target="_blank" rel="noopener">Show the walk</a></div></div>';
}
// A stop and everything that crosses there. Its name stays pinned on top of
// the screen while its connections scroll by, however many there are.
function sectionHtml(s, eta, cls, routes, feet) {
  const key = String(s.seq), all = opened.has(key) || routes.length <= FIRST + 1, rest = all ? [] : routes.slice(FIRST);
  return '<section class="sec' + (routes.length || feet.length ? ' has' : '') + '" data-stop="' + key + '">' + stopHtml(s, eta, cls, routes.length) + feet.map(footHtml).join('') +
    (all ? routes : routes.slice(0, FIRST)).map(crossHtml).join('') +
    (rest.length ? '<div class="x-more"><button type="button" data-open="' + key + '" aria-expanded="false">+' + rest.length + ' more routes here<small>' + esc(rest.map(x => x.route).join(', ')) + '</small></button></div>'
      : opened.has(key) && routes.length > FIRST + 1 ? '<div class="x-more"><button type="button" data-open="' + key + '" aria-expanded="true">Show fewer</button></div>' : '') + '</section>';
}
function stopHtml(s, eta, cls, n) {
  return '<div class="stop ' + (cls || '') + '"><span><b>' + esc(s.name) + '</b><i>' + esc(clock(eta)) + '</i>' + (n > 1 ? '<em>' + n + ' routes</em>' : '') + '</span></div>';
}
function draw() {
  const v = view;
  if (!v) return;
  if (v.state === 'unknown') return message('No bus with block ' + block, 'Check the number on the sign, or type it again.');
  if (v.state === 'done' && v.bus) return message('This bus has finished its trips', 'Bus ' + v.bus.bus + ' is still on SEPTA’s live feed, but block ' + block + ' has no more trips today.');
  if (v.state === 'done') return message('No more trips today', 'Block ' + block + ' has no trips left on today’s timetable.');
  if (v.state === 'nostops') return message('This trip has no stop list', 'The bus is running, but its trip is not in the timetable we have. Please check septa.org for connections.');
  const rows = v.connect(files), last = v.stops.length - 1;
  $('top').innerHTML = topHtml(v);
  const chips = chipsHtml(rows);
  if ($('chips')._h !== chips) $('chips').innerHTML = $('chips')._h = chips;
  foldChips();
  // Stops worth a line: the terminal, SEPTA's main stops and every crossing.
  const shown = [];
  for (let i = Math.max(v.next, 1); i <= last; i++) {
    const row = rows.find(r => r.i === i), mine = x => !only || x.route === only;
    const routes = row ? row.routes.filter(mine) : [], feet = row ? row.feet.filter(mine) : [];
    if (routes.length || feet.length || i === last || v.stops[i].tp) shown.push({ i, routes, feet });
  }
  let h = '';
  // The stretch the bus is on: from the last stop to the next one listed.
  const prev = v.next > 0 ? v.next - 1 : 0, to = shown[0] ? shown[0].i : last;
  h += stopHtml(v.stops[prev], v.stops[prev].g + (v.next > 0 ? 0 : v.delay), 'past').replace(/<i>.*?<\/i>/, v.next > 0 ? '<i>passed</i>' : '$&');
  h += '<div class="run" id="run"><div class="me' + (v.state === 'waiting' ? ' off' : '') + '" id="me" data-a="' + v.stops[prev].g + '" data-z="' + v.stops[to].g + '" data-n="' + v.stops[v.next].g + '">' + BUS + '<span>Your bus</span></div></div>';
  for (const { i, routes, feet } of shown) h += sectionHtml(v.stops[i], v.stops[i].g + v.delay, i === last ? 'end' : routes.length || feet.length ? '' : 'plain', routes, feet);
  if (only && !rows.some(r => r.routes.some(x => x.route === only))) h = '<p class="note">No ' + esc(only) + ' connection left on this trip.</p>' + h;
  const pending = v.need.filter(r => !files.has(r)).length;
  if (pending) h += '<p class="note">Loading more connections…</p>';
  if ($('main')._h !== h) {
    // Keep the stop being read where it is on the screen.
    const at = [...document.querySelectorAll('.sec')].find(x => x.getBoundingClientRect().bottom > 60), y = at && at.getBoundingClientRect().top;
    const was = $('me'), old = was && { a: was.dataset.a, z: was.dataset.z, top: was.style.top };
    $('main').innerHTML = $('main')._h = h;
    // The same stretch: drive on from where it was. A new one: fade in at its top.
    const me = $('me');
    if (old && old.a === me.dataset.a && old.z === me.dataset.z) { me.style.top = old.top; me.getBoundingClientRect(); }
    else if (old) me.classList.add('new');
    const same = at && window.scrollY > 0 && document.querySelector('.sec[data-stop="' + at.dataset.stop + '"]');
    if (same) window.scrollBy(0, same.getBoundingClientRect().top - y);
  }
  moveMe();
}
// Between two reports the bus moves on by the timetable, never past the stop
// SEPTA says it is heading to. It pulls up above the next label, never behind
// it, and waits there as "Arriving" until SEPTA says it has passed.
function moveMe() {
  const me = $('me');
  if (!me || !view) return;
  const a = +me.dataset.a, z = +me.dataset.z, n = +me.dataset.n;
  const at = view.next === 0 ? a : Math.min(n, Math.max(a, clockNow().min - view.delay));
  const f = z > a ? Math.min(1, Math.max(0, (at - a) / (z - a))) : 0;
  me.style.top = 'calc(8px + (100% - 54px) * ' + f.toFixed(3) + ')';        // 34 px bus, 12 px short of the label
  const here = view.next > 0 && !!view.bus && view.state === 'live' && n === z && z - at <= 0.75;
  me.classList.toggle('here', here);
  me.lastChild.textContent = here ? 'Arriving' : 'Your bus';
}

// ---- start --------------------------------------------------------------------------
document.addEventListener('click', e => {
  if (e.target.closest('#more')) { allRoutes = !allRoutes; draw(); return; }
  const o = e.target.closest('[data-open]');
  if (o) {
    const key = o.dataset.open, closing = opened.delete(key);
    if (!closing) opened.add(key);
    draw();
    if (closing) document.querySelector('.sec[data-stop="' + key + '"]').scrollIntoView({ block: 'start' });
    return;
  }
  const b = e.target.closest('[data-only]');
  if (!b) return;
  only = b.dataset.only;
  draw();
  const again = [...document.querySelectorAll('[data-only]')].find(x => x.dataset.only === only);
  if (again) again.focus({ preventScroll: true });
});
// A number typed on top: a bus number (painted on the bus) or a block number.
async function find(n) {
  message('Looking for ' + n + '…', 'Checking SEPTA’s live buses.');
  try { feed = await fetchFeed(); feedOk = true; feedAt = Date.now(); } catch (_) { feedOk = false; }
  let hit;
  try { hit = await lookUp(n, feed); }
  catch (_) { message('Could not look up ' + n, 'Check your connection and try again.'); return; }
  const bus = hit.live || hit.last;
  if (bus && hit.block && bus.block !== n) {                     // both a bus and a block
    message(n + ' is a bus number and a block number', 'Which one do you mean?');
    $('main').firstChild.insertAdjacentHTML('beforeend', '<div class="which"><a href="ride.html?b=' + esc(bus.block) + '">Bus ' + esc(n) + ' <small>route ' + esc(bus.route) + (hit.live ? ', live' : ', not live') + '</small></a>' +
      '<a href="ride.html?b=' + esc(n) + '">Block ' + esc(n) + '</a></div>');
    return;
  }
  if (!bus && !hit.block) {
    message('Bus ' + n + ' is currently not live', feedOk === false ? 'SEPTA’s live data is not answering, so only block numbers work right now.'
      : 'It has not been seen today either, so we can’t tell where it should be. Check the number, or type the block number instead.');
    return;
  }
  block = bus ? bus.block : n;
  if (!hit.live && hit.last) {
    const now = feed && feed.list.find(b => b.block === block);
    notice = 'Bus ' + n + ' is currently not live. It was last on block ' + block + (now && now.bus !== n ? ', which bus ' + now.bus + ' is driving now.' : '.');
  }
  history.replaceState(null, '', 'ride.html?b=' + encodeURIComponent(block));
}
async function start() {
  const n = clean('q');
  if (n) { $('q').value = n; await find(n); }
  if (!block) { if (!n) message('Which bus are you on?', 'Type the bus number (painted on the bus) or the block number on top.'); return; }
  $('blk').textContent = 'Block ' + block;
  if (params.has('demo')) {
    $('demo').hidden = false;
    try { demo = await createDemoFor(); } catch (_) {}
    if (!demo) { message('No demo for block ' + block, 'It has no trips today.'); return; }
  }
  await refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, EVERY_MS);
  setInterval(() => { if (!document.hidden) moveMe(); }, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
const createDemoFor = () => import('./pa-ride-demo.js?v=2').then(m => m.createDemo(block));
start();
window.addEventListener('resize', foldChips);
