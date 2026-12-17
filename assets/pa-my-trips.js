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
const DAY = { weekday: 'Weekday', saturday: 'Saturday', sunday: 'Sunday' };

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

// The run's trips as card models.
//   { run, runNo, date, mode ('live' | 'next'), nowMin, runLink }
export async function myTripCards({ run, runNo, date, mode, nowMin, runLink = '' }) {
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
  const live = mode === 'live';
  let buses = [];
  if (live) { try { buses = await L.fetchRoutes([...new Set(pieces.flatMap(x => x.p.routes || []))]); } catch (_) {} }
  const names = Object.fromEntries(await Promise.all([...new Set(trips.map(t => t.route))].map(async r => [r, await dirNames(r)])));

  // Per block: the trip its live bus is on; trips before it are done.
  const busOf = blk => buses.find(b => String(b.BlockID || '') === String(blk));
  const liveIdx = new Map();
  trips.forEach((t, i) => {
    const b = busOf(t.block);
    if (b && b.trip != null && t.ids.includes(String(b.trip))) liveIdx.set(t.block, i);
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
    return {
      key, label: 'TRIP ' + (i + 1) + '/' + trips.length, runNo: t.runNo, runLink: t.runNo === runNo ? runLink : '',
      day: DAY[t.dayType] || 'Weekday', s: t.s, e: t.e, route: t.route, routes: [t.route],
      first: t.first, last: t.last, inService, done, live: onThis && !done ? b : null,
      vid: b && !done ? String(b.VehicleID || b.label || '') : '', blk: t.block, dirShort: C.dirShort(dir), left,
      item: { route: t.route, ids: t.ids, s: t.s, live: onThis && !done ? b : null, done, date: tripDate(date, t), liveOk: live && !done },
    };
  });
}

// A leader's trip ahead of one of mine, as a card model.
//   { trip: the leader's trip (GTFS clock), ids, mine: my trip (run clock),
//     shift: run clock - GTFS clock, bus: its live bus or null, vid,
//     rec: its block paddle, dayType, date: my trip's service date, names, note }
export function leaderTripCard({ trip, ids, mine, shift = 0, bus, vid = '', rec, dayType, date, names = {}, note = '' }) {
  const run = C.runForTrip(rec, trip);
  const onThis = bus && bus.trip != null && ids.includes(String(bus.trip));
  const dir = (names[trip.route] || {})[trip.dir] || '';
  const s = trip.s + shift, e = trip.e + shift;
  return {
    key: 'ldr|' + trip.block + '|' + trip.route + '|' + trip.dir + '|' + trip.s,
    label: 'LEADER', labelCls: 'lay', runNo: run ? run.runno : '', runLink: run && run.link ? run.link : '',
    day: DAY[dayType] || 'Weekday', s, e, route: trip.route, routes: [trip.route], first: trip.first, last: trip.last,
    inService: !!onThis, done: false, live: onThis ? bus : null, vid: (bus && String(bus.VehicleID || bus.label || '')) || vid,
    blk: trip.block, dirShort: C.dirShort(dir), left: 1,
    note: ['Ahead of your ' + S.fmtClock(mine.s) + ' trip', note].filter(Boolean).join(' · '),
    item: { route: trip.route, ids, s, live: onThis ? bus : null, done: false, date, liveOk: true },
  };
}
