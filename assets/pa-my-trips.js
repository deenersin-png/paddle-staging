// My Run (home.html): the operator's own trip sheets for the day, one card per
// trip of the run (and its short run) in order, and the leaders' trips ahead of
// them - the Trip Sheets scorecards of assets/pa-trip-stops.js, which open to
// every stop, the live bus and the connecting buses.
//
// Everything here comes from what My Run already has: the run's pieces
// (block, routes, start / end) from the account's schedule, the block's GTFS
// trips (pa-schedule pieceTrips) and TransitView for the piece's routes.
import * as S from './pa-schedule.js';
import * as L from './pa-live.js';
import * as C from './pa-live-cards.js';

const namesP = new Map();
function dirNames(route) {
  if (!namesP.has(route)) namesP.set(route, S.routeDirectionNames(route).catch(() => ({})));
  return namesP.get(route);
}
const DAY = { weekday: 'Weekday', saturday: 'Saturday', sunday: 'Sunday', alternate: 'Alternate' };

// One card per trip: the feed can list a trip twice under two ids (same
// block, route, direction and start).
export function groupTrips(trips) {
  const by = new Map();
  for (const t of trips) {
    const k = t.block + '|' + t.route + '|' + t.dir + '|' + t.s;
    const had = by.get(k);
    if (had) { had.ids.push(t.tripId); if (t.e > had.e) had.e = t.e; }
    else by.set(k, { ...t, ids: [t.tripId] });
  }
  return [...by.values()].sort((a, b) => a.s - b.s);
}

// The service date a trip of the run belongs to: the run's date, a day on for
// a night liner's after-midnight trip (dayShift +1440).
const tripDate = (date, t) => (t.dayShift ? S.addDays(date, Math.round(t.dayShift / 1440)) : date);
export const tripIso = tripDate;

// Trip numbers as on the Trip Sheets page (assets/pa-trip-num.js) over the
// route's trips on the trip's service date: "#1 EB" and "2/4 WB". Trips
// starting at or after their block's pull-in never run and are not counted
// (as Trip Sheets); on another date (a night liner's next-day trips) they
// all are, as Trip Sheets counts tonight's / last night's lists.
const numsMem = new Map();
export function numbersOn(route, iso, dayType, pullIns, ownDay) {
  const skip = !!(ownDay && pullIns && pullIns.size);
  const k = route + '|' + iso + '|' + dayType + '|' + (skip ? 1 : 0);
  if (!numsMem.has(k)) {
    const p = S.routeTripsOn(route, iso, dayType).then(list => globalThis.PaTripNum.number(
      list.filter(t => !(skip && S.isPhantomTrip(t, pullIns))).map(t => ({ blk: t.block, s: t.s, e: t.e, dir: t.dir }))));
    p.catch(() => numsMem.delete(k));
    numsMem.set(k, p);
  }
  return numsMem.get(k);
}
// One trip's number and place: { num, pos } (GTFS clock start).
export async function tripNumbers(route, iso, dayType, pullIns, ownDay, block, gtfsS) {
  try {
    const r = await numbersOn(route, iso, dayType, pullIns, ownDay);
    const k = String(block) + '|' + gtfsS;
    return { num: r.num.get(k) || 0, pos: r.pos.get(k) || null };
  } catch (_) { return { num: 0, pos: null }; }
}


// 1 -> "1st", 2 -> "2nd", 11 -> "11th".
const ordinal = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th');

// TransitView for some routes, once per refresh (the cards and the leaders'
// buses ask for the same ones).
const busMem = new Map();
function liveBuses(routes) {
  const k = [...new Set(routes)].sort().join(','), hit = busMem.get(k);
  if (hit && Date.now() - hit.at < 15000) return hit.p;
  const p = L.fetchRoutes(routes);
  p.catch(() => busMem.delete(k));
  busMem.set(k, { at: Date.now(), p });
  return p;
}

// The run's trips as card models.
//   { run, runNo, date, mode ('live' | 'next'), nowMin, runLink }
export async function myTripCards({ run, runNo, date, mode, nowMin, runLink = '', pullIns = null }) {
  if (!run || run.synthetic) return [];
  const pieces = (run.pieces || []).map(p => ({ p, runNo, dayType: run.dayType }));
  if (run.shortRun && run.shortRun.pieces) run.shortRun.pieces.forEach(p => pieces.push({ p, runNo: run.shortRun.runNo, dayType: run.shortRun.dayType || run.dayType }));
  const lists = await Promise.all(pieces.map(async x => {
    let trips = [];
    try { trips = await S.pieceTrips(x.p, x.dayType); } catch (_) {}
    return trips.map(t => ({ ...t, piece: x.p, runNo: x.runNo, dayType: x.dayType }));
  }));
  const trips = groupTrips(lists.flat());
  if (!trips.length) return [];
  // Each run's routes in the order it drives them (its other routes on its
  // cards) - the routes of its trips, not the paddle label ("21-42" on a run
  // that only drives the 21).
  const runRoutes = new Map();
  for (const t of trips) {
    if (!runRoutes.has(t.runNo)) runRoutes.set(t.runNo, []);
    const l = runRoutes.get(t.runNo);
    if (!l.includes(t.route)) l.push(t.route);
  }
  const live = mode === 'live';
  let buses = [];
  if (live) { try { buses = await liveBuses(pieces.flatMap(x => x.p.routes || [])); } catch (_) {} }
  const names = Object.fromEntries(await Promise.all([...new Set(trips.map(t => t.route))].map(async r => [r, await dirNames(r)])));
  const nums = await Promise.all(trips.map(t => tripNumbers(t.route, tripDate(date, t), t.dayType, pullIns, !t.dayShift, t.block, t.s - (t.dayShift || 0))));

  // Per block: the trip its live bus is on; trips before it are done.
  const busOf = blk => buses.find(b => String(b.BlockID || '') === String(blk));
  const liveIdx = new Map();
  trips.forEach((t, i) => {
    const b = busOf(t.block);
    if (b && b.trip != null && t.ids.includes(String(b.trip))) liveIdx.set(t.block, i);
  });
  // Each trip's place in the run in its direction: 1st EB, 2nd EB, 1st WB...
  const ordSeen = new Map();
  const runOrd = trips.map(t => {
    const d = C.dirShort((names[t.route] || {})[t.dir] || '');
    const n = (ordSeen.get(d) || 0) + 1; ordSeen.set(d, n);
    return ordinal(n) + ' ' + d;
  });
  return trips.map((t, i) => {
    const b = live ? busOf(t.block) : null;
    const onThis = b && b.trip != null && t.ids.includes(String(b.trip));
    const li = liveIdx.get(t.block);
    const done = live && (li != null ? i < li : t.e < nowMin);
    const inService = live && !done && (onThis || (li == null && nowMin >= t.s && nowMin <= t.e));
    const dir = (names[t.route] || {})[t.dir] || '';
    const left = trips.filter((x, j) => j >= i && x.route === t.route && x.dir === t.dir && x.piece === t.piece).length;
    const key = 'my|' + t.block + '|' + t.route + '|' + t.dir + '|' + t.s;
    // Colour as on the Live pages: green while it runs (lighter = later),
    // purple = the bus waits at the terminal for this trip, black / gray =
    // should be running but not on the live feed (black: its bus is known).
    let stateCls = '';
    if (live && !done) {
      const late = b ? parseInt(b.late) || 0 : 0;
      const step = late >= 900 ? 0 : [3, 6, 10, 15, 20].filter(m => late >= m).length;
      if (onThis) stateCls = 'green-' + step;
      else if (b && li == null && nowMin < t.s && trips.findIndex(x => x.block === t.block && x.e >= nowMin) === i) stateCls = 'lay';
      else if (inService) stateCls = b ? 'green-' + step : 'gray';
    }
    return {
      key, piece: t.piece, dayType: t.dayType, dir: t.dir, dayShift: t.dayShift || 0, stateCls, runNo: t.runNo, runLink: t.runNo === runNo ? runLink : '',
      num: nums[i].num, pos: nums[i].pos, runOrd: runOrd[i], runRoutes: runRoutes.get(t.runNo) || [],
      day: DAY[t.dayType] || 'Weekday', s: t.s, e: t.e, route: t.route, routes: [t.route],
      first: t.first, last: t.last, inService, done, live: onThis && !done ? b : null,
      vid: b && !done ? String(b.VehicleID || b.label || '') : '', blk: t.block, dirShort: C.dirShort(dir), left,
      item: { route: t.route, ids: t.ids, s: t.s, live: onThis && !done ? b : null, done, date: tripDate(date, t), liveOk: live && !done },
    };
  });
}

// The scheduled leader of every trip in the list: card key ->
//   { block, route, s, from } its departure ahead of mine (from: only when it
//   starts at another stop), null = no bus ahead, { unknown: true } = SEPTA's
//   public schedule doesn't carry the route.
export async function tripLeaders(cards, date, pullIns) {
  const out = new Map();
  await Promise.all(cards.map(async c => {
    let all = [];
    try { all = await S.routeTrips(S.gtfsRoutesOfLabel(c.piece.routeLabel), c.dayType, c.piece.iso || date); } catch (_) {}
    if (!all.length) { out.set(c.key, { unknown: true }); return; }
    const l = C.leaderForTrip(all, c.blk, { route: c.route, dir: c.dir, first: c.first, s: c.s - c.dayShift }, pullIns);
    // In the first hours the bus ahead can be on the service day before, which
    // isn't in this list: not known, never "no bus ahead".
    out.set(c.key, l ? { block: l.block, route: l.route, s: l.s + c.dayShift, from: l.first && c.first && l.first !== c.first ? l.first : '' }
      : c.dayShift || c.s < S.SERVICE_DAY_START_HR * 60 ? { unknown: true } : null);
  }));
  return out;
}

// Today's bus on each leader's block (sets `vid`), by the same rules as the
// line under the countdown: never yesterday's bus, '' while it isn't known.
export async function addLeaderBuses(leaders, cards, nowMin, pullIns, pullOuts) {
  const vids = new Map();
  for (const c of cards) {
    const l = leaders.get(c.key);
    if (!l || !l.block) continue;
    if (!vids.has(l.block)) {
      let vid = '';
      try {
        const routes = c.piece.routes, buses = await liveBuses(routes);
        await L.learnPairs(routes, buses, l.block);
        const all = await S.routeTrips(S.gtfsRoutesOfLabel(c.piece.routeLabel), c.dayType, c.piece.iso);
        const m = C.buildBusModel({ block: l.block, allTrips: all, buses, nowMin: nowMin - c.dayShift, pullIns, pullOuts, knownBus: L.knownBus });
        vid = String(m.VehicleID || m.label || '');
      } catch (_) {}
      vids.set(l.block, vid);
    }
    l.vid = vids.get(l.block);
  }
  return leaders;
}

// The leader under the countdown: its trip ahead of mine, with its bus.
//   { trip: the leader's trip (GTFS clock), all: the route's trips, vid, names }
export function leaderLine({ trip, all, vid = '', names = {}, pos = null }) {
  const starts = new Set(all.filter(x => x.block === trip.block && x.route === trip.route && x.dir === trip.dir && x.s >= trip.s).map(x => x.s));
  const dir = (names[trip.route] || {})[trip.dir] || '';
  return {
    blk: trip.block, route: trip.route, left: starts.size || 1, pos, dirShort: C.dirShort(dir), vid,
    s: trip.s, e: trip.e, first: trip.first || '', last: trip.last || '',
  };
}
