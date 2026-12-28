// ==========================================================================
// Paddle App - passenger "Ride" page (ride.html?b=<block>): the data side.
//
// One block number -> the bus signed on to it now, the stops still ahead, and
// at each of them the other routes with the time their buses are expected and
// whether a passenger on this bus is likely to catch them.
//
// Sources (all public, the same the Live page and the trip sheet Connections
// use): SEPTA's all-routes live feed, and the timetable in septa-gtfs
//   data/stops/<route>.json   stops, times, routes within 100 m (see
//                             pa-trip-stops.js for the format)
//   data/<route>.json         which trips a block runs
//   data/calendar-days.json   services per date
// and data/ride-walks.json here: pairs of stops whose walk by the street map is
// much longer than the straight line says (a river, a railway, a highway).
//
// Nothing about the operator is read here: no run number, no paddle, no
// account, no Firebase.
//
// Times are minutes on the timetable's clock (g): today's midnight = 0, a trip
// after midnight that belongs to yesterday's service = 1440 and up.
// ==========================================================================

const GTFS = 'https://deenersin-png.github.io/septa-gtfs';
const LIVE_ALL = [
  'https://www3.septa.org/api/TransitViewAll/index.php?callback=',
  'https://www3.septa.org/hackathon/TransitViewAll/?callback=',
];
const DAY = 1440;
const WALK_M_MIN = 70;      // metres walked per minute
const SURE_MIN = 2;         // spare minutes (after the walk) to call it likely
const TIGHT_MIN = -1;       // from here up to SURE_MIN: tight; below: missed
const MISS_MIN = 6;         // a bus gone longer than this before us isn't shown
const WAIT_MAX = 90;        // nor one we would wait longer than this for
const MOVE_SAVE = 2;        // change at an earlier stop on our own street if that saves this
const FOOT_MAX = 10;        // longest walk to another street's bus, minutes
const FOOT_SAVE = 5;        // and it must get the passenger away this much sooner
const FOOT_SPARE = 3;       // spare minutes to ask for after such a walk
const BLOCKS = 1.3;         // walking round the blocks, against a straight line
const STALE_MIN = 5;        // our bus's last report older than this: say so

// ---- small helpers ---------------------------------------------------------
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };
export function clock(g) {
  const m = ((Math.round(g) % DAY) + DAY) % DAY, h = Math.floor(m / 60);
  return (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0') + (h >= 12 ? ' PM' : ' AM');
}
// Philadelphia's date and minute, whatever the phone's time zone.
export function nowET(ms = Date.now()) {
  const p = {};
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
  return { iso: p.year + '-' + p.month + '-' + p.day, min: +p.hour * 60 + +p.minute + +p.second / 60 };
}
export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const hms = t => { const [h, m] = String(t).split(':'); return +h * 60 + +m; };
const DIRS = { Eastbound: 'EB', Westbound: 'WB', Northbound: 'NB', Southbound: 'SB', Inbound: 'IB', Outbound: 'OB' };

// ---- timetable files ---------------------------------------------------------
const mem = new Map();
function getJson(path) {
  if (!mem.has(path)) {
    const p = fetch(GTFS + '/' + path).then(r => {
      if (r.ok) return r.json();
      if (r.status === 404) return null;
      throw new Error('HTTP ' + r.status);
    });
    p.catch(() => mem.delete(path));           // a failed load is tried again
    mem.set(path, p);
  }
  return mem.get(path);
}
// The live feed writes "L1_OWL", the files "L1 OWL".
const fileName = route => encodeURIComponent(String(route).replace(/_/g, ' '));
export const loadStops = route => getJson('data/stops/' + fileName(route) + '.json');
export const loadRoute = route => getJson('data/' + fileName(route) + '.json');
export const loadCalendar = () => getJson('data/calendar-days.json').catch(() => ({}));

let walksP = null;
const loadWalks = () => walksP || (walksP = fetch(new URL('../data/ride-walks.json', import.meta.url)).then(r => (r.ok ? r.json() : {})).catch(() => { walksP = null; return {}; }));

export function runsOn(cal, iso, service, flags) {
  const day = cal && cal[iso];
  if (day && day.services) return day.services.includes(String(service));
  return (flags || '')[new Date(iso + 'T12:00:00Z').getUTCDay()] === '1';
}

// Every trip of a block on the three service days around now, on today's clock
// (yesterday's trips 24 h back), in order: [{ route, id, s, e }]. A block can
// change route during the day; blocks.json names only one, the list of blocks
// seen live (state.json) has them all.
export async function blockTrips(block, cal, iso) {
  const [names, seen] = await Promise.all([
    getJson('data/blocks.json').catch(() => null), getJson('data-observed/state.json').catch(() => null)]);
  const routes = new Set();
  if (names && names[block]) routes.add(names[block].route);
  for (const k of Object.keys((seen && seen.blocks) || {})) {
    const i = k.lastIndexOf('|');
    if (k.slice(i + 1) === block) routes.add(k.slice(0, i));
  }
  const files = await Promise.all([...routes].map(r => loadRoute(r).catch(() => null)));
  const out = new Map();
  [...routes].forEach((route, i) => {
    const f = files[i];
    if (f) for (const day of ['weekday', 'saturday', 'sunday']) for (const t of f[day] || []) {
      if (String(t.block_id) !== block) continue;
      for (const off of [-1, 0]) {
        if (!runsOn(cal, addDays(iso, off), t.sv, '')) continue;
        out.set(t.trip_id + '|' + off, { route: route.replace(/_/g, ' '), id: String(t.trip_id), off, s: hms(t.start) + off * DAY, e: hms(t.end) + off * DAY });
      }
    }
  });
  return { known: routes.size > 0, routes: [...routes], trips: [...out.values()].sort((a, b) => a.s - b.s) };
}

// ---- live feed -----------------------------------------------------------------
function jsonp(i = 0) {
  return new Promise((resolve, reject) => {
    if (i >= LIVE_ALL.length) { reject(new Error('no answer')); return; }
    const cb = 'paRide_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7), el = document.createElement('script');
    let done = false;
    const end = () => { done = true; clearTimeout(timer); el.remove(); window[cb] = () => {}; setTimeout(() => { delete window[cb]; }, 60000); };
    const next = () => { if (!done) { end(); jsonp(i + 1).then(resolve, reject); } };
    const timer = setTimeout(next, 12000);
    window[cb] = d => { if (!done) { end(); resolve(d); } };
    el.onerror = next;
    el.src = LIVE_ALL[i] + cb;
    document.head.appendChild(el);
  });
}
// Every bus on the feed: { list, byTrip }. late = null when SEPTA sends 998
// ("no data"): nearly always a bus that finished its trip and waits at the end
// of the line for the next one. It is live (fresh GPS), but it is on no trip,
// so byTrip leaves it out.
export function readFeed(raw) {
  const list = [];
  for (const group of (raw && raw.routes) || []) for (const [route, buses] of Object.entries(group)) for (const b of buses || []) {
    const late = parseInt(b.late), off = num(b.Offset);
    if (!b || b.trip == null) continue;
    const noData = (off != null && Math.abs(off) >= 500) || Math.abs(late) >= 500;
    list.push({ route: String(b.route_id || route).replace(/_/g, ' '), trip: String(b.trip).replace(/~.*$/, ''), block: String(b.BlockID || '').trim(),
      bus: String(b.VehicleID || b.label || ''), late: noData ? null : late || 0, seq: parseInt(b.next_stop_sequence) || 0,
      lat: num(b.lat), lng: num(b.lng), at: parseInt(b.timestamp) || 0, dest: String(b.destination || '') });
  }
  return { list, byTrip: new Map(list.filter(b => b.late != null).map(b => [b.trip, b])) };
}
export const fetchFeed = () => jsonp().then(raw => {
  if (!raw || !Array.isArray(raw.routes)) throw new Error('bad answer');
  return readFeed(raw);
});

/**
 * What a typed number can mean: { live: the feed's bus with that number or
 * null, block: true when it is a block, last: the block a bus not on the feed
 * was seen on in the last 12 hours ({ block, route }) or null }.
 */
export async function lookUp(n, feed) {
  mem.delete('data-observed/state.json');                       // where buses were seen: fresh each time
  const [names, seen] = await Promise.all([
    getJson('data/blocks.json'), getJson('data-observed/state.json').catch(() => null)]);
  const list = (feed && feed.list) || [], rows = Object.values((seen && seen.blocks) || {});
  const real = b => b && b !== '0';
  const last = rows.filter(x => String(x.vehicleId) === n && real(x.blockId) && Date.now() - x.lastSeenAtMs < 12 * 3600000)
    .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs)[0];
  return { live: list.find(b => b.bus === n && real(b.block)) || null,
    block: !!names[n] || list.some(b => b.block === n) || rows.some(x => String(x.blockId) === n),
    last: last ? { block: String(last.blockId), route: last.routeId } : null };
}

// ---- one trip ----------------------------------------------------------------------
export function tripStops(file, id) {
  const t = file && file.t && file.t[id];
  if (!t) return null;
  const pat = file.p[t[0]], off = file.o[t[1]];
  return pat.map((r, i) => {
    const s = file.s[r[1]] || [];
    return { seq: r[0], id: r[1], tp: !!r[2], name: String(s[0] || r[1]).replace(/\s+-\s+.*$/, ''), lat: s[1], lng: s[2], g: t[2] + off[i] };
  });
}
// Index of the stop the bus is heading to (0 = has not left the first one).
export function nextIndex(stops, bus) {
  if (bus.seq) {
    const i = stops.findIndex(x => x.seq >= bus.seq);
    return i < 0 ? stops.length - 1 : i;
  }
  if (bus.lat == null || bus.lng == null) return 0;
  let best = 0, bd = Infinity;
  stops.forEach((x, i) => {
    const y = x.lat - bus.lat, z = (x.lng - bus.lng) * Math.cos(bus.lat * Math.PI / 180), d = y * y + z * z;
    if (d < bd) { bd = d; best = i; }
  });
  return Math.min(best + 1, stops.length - 1);
}
// A bus SEPTA has no lateness for: has it finished this trip? Yes when it is by
// the last stop, or the trip's time is over.
function tripOver(stops, bus, now) {
  const z = stops[stops.length - 1], end = ((z.g - now) % DAY + DAY * 1.5) % DAY - DAY / 2;    // minutes from now
  if (end < 0 || bus.lat == null || bus.lng == null) return true;
  return Math.hypot(z.lat - bus.lat, (z.lng - bus.lng) * Math.cos(z.lat * Math.PI / 180)) * 111320 < 400;
}
// Minutes to add to the timetable from stop `n` on. The next stop can't be
// reached before now, and a bus still at its first stop won't leave early.
const delayOf = (late, nextG, now, n) => Math.max(late, now - nextG, n === 0 ? 0 : -Infinity);

function index(file) {
  if (file._at) return;
  const at = new Map(), trips = file.p.map(() => []);
  file.p.forEach((pat, pi) => pat.forEach((r, k) => { if (!at.has(r[1])) at.set(r[1], []); at.get(r[1]).push([pi, k]); }));
  for (const [id, v] of Object.entries(file.t)) trips[v[0]].push(id);
  file._at = at; file._trips = trips;
}

// Our bus drives DOWN the page, so a passenger's left is the right side of the
// screen: true = a bus with this heading crosses the screen left to right.
function heading(stops, i) {
  const a = stops[Math.max(0, i - 1)], b = stops[Math.min(stops.length - 1, i + 1)];
  return [(b.lng - a.lng) * Math.cos((a.lat || 40) * Math.PI / 180), b.lat - a.lat];
}
const crossesToRight = (us, them) => them[1] * us[0] - them[0] * us[1] > 0;

export function verdict(spare) { return spare >= SURE_MIN ? 'likely' : spare >= TIGHT_MIN ? 'tight' : 'miss'; }

// When a trip is expected at stop k of its pattern: { g, live }, or null when
// the bus is already past it (or, timetable only, was due before now).
function expected(t, k, ctx) {
  const pat = t.q.p[t.pi], v = t.q.t[t.id], o = t.q.o[v[1]], bus = ctx.feed && ctx.feed.byTrip.get(t.id);
  let g = v[2] + o[k] + t.off * DAY;
  const live = !!bus && Math.abs(g - ctx.now) < DAY / 2;
  if (live) {
    const n = pat.findIndex(r => r[0] >= bus.seq);
    if (bus.seq && (n < 0 || n > k)) return null;
    const nx = Math.max(0, n);
    g += delayOf(bus.late, v[2] + o[nx] + t.off * DAY, ctx.now, nx);
  }
  return g < ctx.now - 0.5 ? null : { g, live };
}
const placeOf = (q, sid) => { const s = q.s[sid] || []; return { name: String(s[0] || '').replace(/\s+-\s+.*$/, ''), lat: s[1], lng: s[2] }; };
const metresBetween = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111320;
// Minutes a passenger gets away sooner on trip a than on trip b of the same
// route and direction: both timed at one stop they share, b's boarding stop
// (sidB) or else a's (sidA). null when they share neither.
function sooner(a, sidA, b, sidB, ctx) {
  for (const sid of [sidB, sidA]) {
    const ka = a.q.p[a.pi].findIndex(r => r[1] === sid), kb = b.q.p[b.pi].findIndex(r => r[1] === sid);
    if (ka < 0 || kb < 0) continue;
    const x = expected(a, ka, ctx), y = expected(b, kb, ctx);
    if (x && y) return y.g - x.g;
  }
  return null;
}

/**
 * Other routes at the stops from `from` on. Each route and direction is listed
 * once: at the stop where the walk is shortest (the earliest of equals), or at
 * an earlier stop on our way when that catches an earlier bus.
 * When getting off sooner and walking up to FOOT_MAX minutes to another street
 * gets the passenger on a bus at least FOOT_SAVE minutes earlier, that is
 * listed too, at the stop to get off (feet).
 *   ctx: { files: Map route -> stops file, cal, iso, now, feed, delay }
 * -> [{ i, eta, routes: [{ route, dirs: [{ dir, to, right, foot, buses:
 *      [{ g, live, wait, verdict, away }] }] }],
 *      feet: [{ route, dir, to, walk, from, at, g, live, save, stay }] }]
 * away = minutes until that bus is at the crossing. foot = the walk that beats
 * this connection; stay = the stop it saves riding to.
 */
export function connections(own, file, stops, from, ctx) {
  const cand = new Map(), last = stops.length - 1, etaAt = i => stops[i].g + ctx.delay;
  // Minutes on foot between two stops: the street map's where it is known to be
  // a detour, else `plain`.
  const walks = ctx.walks || {}, onStreet = (a, b, plain) => (walks[a] && walks[a][b]) || (walks[b] && walks[b][a]) || plain;
  const at = i => new Set(((file.x && file.x[(stops[i] || {}).id]) || []).map(e => e[0]));
  // The trips of a pattern that run today, about now.
  const tripMem = new Map();
  const tripsOf = (route, q, pi) => {
    const key = route + '|' + pi;
    if (!tripMem.has(key)) {
      const out = [];
      for (const id of q._trips[pi]) {
        const v = q.t[id], sv = q.sv[v[3]] || [], o = q.o[v[1]];
        for (const off of [-1, 0, 1]) {
          if (v[2] + o[o.length - 1] + off * DAY < ctx.now - 120 || v[2] + off * DAY > etaAt(last) + WAIT_MAX + 60) continue;
          if (runsOn(ctx.cal, addDays(ctx.iso, off), sv[0], sv[1])) out.push({ q, id, pi, off, dir: v[4] });
        }
      }
      tripMem.set(key, out);
    }
    return tripMem.get(key);
  };
  for (let i = Math.max(1, from); i <= last; i++) {
    const ent = (file.x && file.x[stops[i].id]) || [];
    // A route at the stops before and after too runs along with us.
    const along = i < last ? new Set([...at(i - 1)].filter(r => at(i + 1).has(r))) : new Set();
    for (const [route, sid, metres] of ent) {
      const q = ctx.files.get(route);
      if (route === own || along.has(route) || !q) continue;
      index(q);
      for (const [pi, k] of q._at.get(sid) || []) {
        if (k === q.p[pi].length - 1) continue;                 // it ends here: nothing to board
        for (const t of tripsOf(route, q, pi)) {
          const key = route + '|' + t.dir;
          if (!cand.has(key)) cand.set(key, new Map());
          const byStop = cand.get(key);
          if (!byStop.has(i)) byStop.set(i, { route, dir: t.dir, i, metres, trips: new Map() });
          const grp = byStop.get(i), id = t.id + '|' + t.off;
          grp.metres = Math.min(grp.metres, metres);
          if (!grp.trips.has(id)) grp.trips.set(id, { ...t, k, sid, walk: onStreet(stops[i].id, sid, metres / WALK_M_MIN) });
        }
      }
    }
  }
  // The buses worth telling about at one stop.
  const busesAt = grp => {
    const eta = etaAt(grp.i);
    let list = [];
    for (const t of grp.trips.values()) {
      const x = expected(t, t.k, ctx);
      if (!x) continue;
      list.push({ t, g: x.g, live: x.live, wait: Math.max(0, Math.round(x.g - eta)), verdict: verdict(x.g - eta - t.walk), away: x.g - ctx.now, gap: x.g - eta });
    }
    list.sort((a, b) => a.g - b.g);
    const miss = list.filter(b => b.verdict === 'miss' && b.gap > -MISS_MIN).slice(-1);
    return miss.concat(list.filter(b => b.verdict !== 'miss' && b.gap <= WAIT_MAX).slice(0, 2));
  };
  const firstOf = list => list.find(b => b.verdict !== 'miss');
  // Getting off before stop `grp.i` and walking to another stop of the route.
  const onFoot = (grp, base) => {
    const q = ctx.files.get(grp.route), far = FOOT_MAX * WALK_M_MIN / BLOCKS;
    let best = null;
    for (let i = Math.max(1, from); i < grp.i; i++) for (const sid of q._at.keys()) {
      const place = q.s[sid];
      if (!place || Math.abs(place[1] - stops[i].lat) * 111320 > far) continue;
      const m = metresBetween(stops[i], { lat: place[1], lng: place[2] });
      if (m > far) continue;
      const walk = onStreet(stops[i].id, sid, Math.max(1, m * BLOCKS / WALK_M_MIN));
      if (walk > FOOT_MAX) continue;
      const ready = etaAt(i) + walk + FOOT_SPARE;
      for (const [pi, k] of q._at.get(sid)) {
        if (k === q.p[pi].length - 1) continue;
        for (const t of tripsOf(grp.route, q, pi)) {
          if (t.dir !== grp.dir || (t.id === base.t.id && t.off === base.t.off)) continue;
          const x = expected(t, k, ctx);
          if (!x || x.g < ready || x.g > base.g + FOOT_MAX) continue;
          const save = sooner(t, sid, base.t, base.t.sid, ctx);
          // A longer walk has to earn its keep.
          if (save == null || save < Math.max(FOOT_SAVE, walk) || (best && save - walk / 2 <= best.score + 0.01)) continue;
          best = { score: save - walk / 2, i, walk: Math.ceil(walk), save: Math.round(save), g: x.g, live: x.live, sid };
        }
      }
    }
    return best;
  };
  const rows = new Map(), row = i => { if (!rows.has(i)) rows.set(i, { byRoute: new Map(), feet: [] }); return rows.get(i); };
  for (const byStop of cand.values()) {
    const all = [...byStop.values()].map(grp => ({ grp, list: busesAt(grp) })).filter(x => x.list.length);
    if (!all.length) continue;
    let pick = all.reduce((a, b) => (b.grp.metres < a.grp.metres ? b : a));
    // The nearest corner can be far down the line: an earlier stop on our way
    // where the route is met too wins when it catches an earlier bus.
    for (const x of all) {
      const a = firstOf(x.list), b = firstOf(pick.list);
      if (x.grp.i >= pick.grp.i || !a || a.verdict !== 'likely') continue;
      const save = b ? sooner(a.t, a.t.sid, b.t, b.t.sid, ctx) : Infinity;
      if (save != null && save >= MOVE_SAVE) pick = x;
    }
    const { grp, list } = pick, q = ctx.files.get(grp.route), name = (q.d || {})[grp.dir] || '', dir = DIRS[name] || name;
    const t0 = list[0].t, pat = q.p[t0.pi], to = placeOf(q, pat[pat.length - 1][1]).name;
    const right = crossesToRight(heading(stops, grp.i), heading(pat.map(r => placeOf(q, r[1])), t0.k));
    const base = firstOf(list), foot = base && onFoot(grp, base);
    const byRoute = row(grp.i).byRoute;
    if (!byRoute.has(grp.route)) byRoute.set(grp.route, []);
    byRoute.get(grp.route).push({ dir, to, right, buses: list, foot: foot && { name: stops[foot.i].name, walk: foot.walk, save: foot.save } });
    if (foot) row(foot.i).feet.push({ route: grp.route, dir, to, walk: foot.walk, save: foot.save, g: foot.g, live: foot.live,
      from: stops[foot.i], at: placeOf(q, foot.sid), stay: stops[grp.i].name });
  }
  const order = r => { const m = /^\d+/.exec(r); return m ? +m[0] : 1e4; };
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([i, r]) => ({
    i, eta: etaAt(i), feet: r.feet.sort((a, b) => b.save - a.save),
    routes: [...r.byRoute.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0])).map(([route, dirs]) => {
      // Two directions never share a side.
      if (dirs.length === 2 && dirs[0].right === dirs[1].right) dirs[1].right = !dirs[0].right;
      return { route, dirs };
    }),
  }));
}

/**
 * The whole view for a block.
 *   { state: 'live' | 'layover' | 'waiting' | 'done' | 'unknown', feedOk, ... }
 *   live     the bus is on SEPTA's feed, on a trip
 *   layover  it is on the feed between two trips: the view is its next trip
 *   waiting  it is not: its current or next trip, by the timetable
 *   done     no trips left today     unknown  no such block
 *   nostops  on the feed, but its trip is not in the timetable files
 * view.need = the connecting routes; view.connect(files) with what has loaded.
 */
export async function buildView(block, { feed, feedOk, clockNow = nowET(), trips }) {
  const [cal, walks] = await Promise.all([loadCalendar(), loadWalks()]);
  const base = { block, feedOk, clockNow };
  // SEPTA sometimes lists a bus twice, on its real trip and on the next one:
  // the earlier trip is where it is.
  const mine = ((feed && feed.list) || []).filter(b => b.block === block);
  let pick = null;
  for (const bus of mine) {
    const file = await loadStops(bus.route), stops = tripStops(file, bus.trip);
    if (!stops) { pick = pick || { bus }; continue; }
    const c = { bus, file, stops, over: bus.late == null && tripOver(stops, bus, clockNow.min) };
    if (!pick || !pick.stops || (pick.over && !c.over) || (pick.over === c.over && stops[0].g < pick.stops[0].g)) pick = c;
  }
  let state, route, file, stops, bus = null, startsAt = null, id;
  if (pick && pick.over) {
    const t = await (trips || blockTrips(block, cal, clockNow.iso)), near = x => Math.abs(x.e - clockNow.min) < DAY / 2;
    const i = t.trips.findIndex(x => x.id === pick.bus.trip && near(x));
    const cur = i >= 0 ? t.trips[i + 1] : t.trips.find(x => x.s >= clockNow.min - 10);
    if (!cur) return { ...base, state: 'done', bus: pick.bus };
    state = 'layover'; route = cur.route; startsAt = cur.s; id = cur.id;
    file = await loadStops(route); stops = tripStops(file, id);
    if (!stops) return { ...base, state: 'nostops' };
    stops = stops.map(s => ({ ...s, g: s.g + cur.off * DAY }));
  } else if (pick && pick.stops) {
    ({ bus, file, stops } = pick);
    state = 'live'; route = bus.route; id = bus.trip;
  } else {
    const t = await (trips || blockTrips(block, cal, clockNow.iso));
    if (!t.known) return { ...base, state: pick ? 'nostops' : 'unknown', bus: pick && pick.bus };
    const cur = t.trips.find(x => x.e >= clockNow.min);
    if (!cur) return { ...base, state: 'done', routes: t.routes, ran: t.trips.length > 0 };
    state = 'waiting'; route = cur.route; startsAt = cur.s; id = cur.id;
    file = await loadStops(route); stops = tripStops(file, cur.id);
    if (!stops) return { ...base, state: 'nostops' };
    stops = stops.map(s => ({ ...s, g: s.g + cur.off * DAY }));
  }
  // Put a live after-midnight trip on today's clock (its service was yesterday).
  if (bus && stops[0].g + bus.late > clockNow.min + DAY / 2) stops = stops.map(s => ({ ...s, g: s.g - DAY }));
  else if (bus && stops[0].g + DAY / 2 < clockNow.min) stops = stops.map(s => ({ ...s, g: s.g + DAY }));

  const now = clockNow.min;
  // On the road without a lateness from SEPTA: worked out from its GPS spot.
  if (bus && bus.late == null) bus = { ...bus, late: Math.round(now - stops[Math.max(0, nextIndex(stops, bus) - 1)].g) };
  const ahead = stops.findIndex(s => s.g >= now);
  const next = bus ? nextIndex(stops, bus) : state === 'layover' ? 0 : ahead < 0 ? stops.length - 1 : ahead;
  const delay = bus ? delayOf(bus.late, stops[next].g, now, next) : Math.max(0, now - stops[next].g);
  const need = new Set();
  for (let i = Math.max(1, next); i < stops.length; i++) for (const e of (file.x && file.x[stops[i].id]) || []) if (e[0] !== route) need.add(e[0]);
  return {
    ...base, state, route, bus: bus || (pick && pick.bus) || null, stops, next, delay, startsAt, need: [...need], file,
    dir: DIRS[(file.d || {})[file.t[id][4]]] || '',
    to: stops[stops.length - 1].name, late: bus ? bus.late : null,
    staleMin: bus && bus.at > 1e9 ? Math.floor((Date.now() / 1000 - bus.at) / 60) : 0,
    connect(files) { return connections(route, file, stops, next, { files, cal, iso: clockNow.iso, now, feed, delay, walks }); },
  };
}
export { STALE_MIN };
