// ==========================================================================
// Paddle App — live data (TransitView vehicles, bus detours), informational only.
//
// This is the ONLY module that touches live data. It is imported by the
// leader / detours panel on home.html and by nothing else. In particular
// pa-countdown.js and pa-schedule.js never import it: what the leader bus is
// doing right now must never move an operator's countdown.
//
// SEPTA sends no CORS headers for these endpoints, so both are read with
// JSONP - the same three-endpoint fallback block-tracker.html uses for
// TransitView. BusDetours answers JSONP too (verified 2026-09-14), which
// avoids corsproxy.io, now refusing requests without an API key.
// ==========================================================================

const TIMEOUT_MS = 8000;

const TV_ENDPOINTS = [
  r => 'https://www3.septa.org/api/TransitView/index.php?route=' + encodeURIComponent(r) + '&callback=',
  r => 'https://www3.septa.org/hackathon/TransitView/?route=' + encodeURIComponent(r) + '&callback=',
  r => 'https://www3.septa.org/beta/TransitView/?route=' + encodeURIComponent(r) + '&callback='
];
const DETOUR_ENDPOINTS = [
  r => 'https://www3.septa.org/api/BusDetours/index.php?route=' + encodeURIComponent(r) + '&callback=',
  r => 'https://www3.septa.org/api/BusDetours/?route=' + encodeURIComponent(r) + '&callback=',
  r => 'https://www3.septa.org/hackathon/BusDetours/?route=' + encodeURIComponent(r) + '&callback='
];

// SEPTA renamed routes in its network redesign; the feeds may use either
// name. Same table as block-tracker.html.
const ROUTE_ALIASES = {
  '10': ['10','T1'],   'T1': ['T1','10'],
  '11': ['11','T4'],   'T4': ['T4','11'],
  '13': ['13','T3'],   'T3': ['T3','13'],
  '15': ['15','G1','G'],   'G1': ['G1','15'],
  '34': ['34','T2'],   'T2': ['T2','34'],
  '36': ['36','T5'],   'T5': ['T5','36'],
  'G':  ['G','63'],    '63': ['63','G'],
  'H':  ['H','71'],    '71': ['71','H'],
  'J':  ['J','41'],    '41': ['41','J'],
  'L':  ['L','51'],    '51': ['51','L'],
  'R':  ['R','82'],    '82': ['82','R'],
  'XH': ['XH','81'],   '81': ['81','XH'],
  // Night lines: the app/pick say MFO/BSO, SEPTA's live feed L1_OWL/B1_OWL,
  // the timetable data "L1 OWL"/"B1 OWL" - all one route.
  'MFO':    ['MFO','L1_OWL','L1 OWL'],   'L1_OWL': ['L1_OWL','MFO','L1 OWL'],   'L1 OWL': ['L1 OWL','L1_OWL','MFO'],
  'BSO':    ['BSO','B1_OWL','B1 OWL'],   'B1_OWL': ['B1_OWL','BSO','B1 OWL'],   'B1 OWL': ['B1 OWL','B1_OWL','BSO'],
};
export const aliasesOf = route => ROUTE_ALIASES[route] || [route];

/**
 * Off a page — the email sender runs this module in Node — there is no
 * document to hang a script tag on, and no CORS rule to dodge either, so the
 * endpoints are simply fetched. Everything below this line (the parsing, the
 * aliases, the detour cards) is then shared by the app and the sender.
 */
async function httpJson(endpoints, arg, idx = 0) {
  if (idx >= endpoints.length) throw new Error('All endpoints failed');
  try {
    const url = endpoints[idx](arg).replace(/[?&]callback=$/, '');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(timer); }
  } catch (_) {
    return httpJson(endpoints, arg, idx + 1);
  }
}

/** Try each endpoint in turn until one calls back. Rejects if all fail. */
function jsonp(endpoints, arg, idx = 0) {
  return new Promise((resolve, reject) => {
    if (idx >= endpoints.length) { reject(new Error('All endpoints failed')); return; }
    const cb = 'pa_jsonp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const el = document.createElement('script');
    let done = false;
    const cleanup = () => {
      if (done) return; done = true;
      try { delete window[cb]; } catch (_) {}
      if (el.parentNode) el.parentNode.removeChild(el);
    };
    const next = () => { cleanup(); jsonp(endpoints, arg, idx + 1).then(resolve, reject); };
    const timer = setTimeout(next, TIMEOUT_MS);
    window[cb] = data => { clearTimeout(timer); if (done) return; cleanup(); resolve(data); };
    el.onerror = () => { clearTimeout(timer); if (!done) next(); };
    el.src = endpoints[idx](arg) + cb;
    document.head.appendChild(el);
  });
}

/** JSONP in a page, a plain fetch anywhere else. */
const request = typeof document !== 'undefined' ? jsonp : httpJson;

// ---- TransitView -----------------------------------------------------------

/** Identical to block-tracker.html's parseTVData, including NOT TRACKING. */
function parseTVData(raw) {
  const buses = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      if (item.lat || item.BlockID || item.label) { buses.push(item); continue; }
      for (const v of Object.values(item)) {
        if (Array.isArray(v)) v.forEach(b => b && typeof b === 'object' && buses.push(b));
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const v of Object.values(raw)) {
      if (Array.isArray(v)) v.forEach(b => b && typeof b === 'object' && buses.push(b));
    }
  }
  return buses.map(b => {
    const offNum = parseFloat(String(b.Offset || ''));
    if (!isNaN(offNum) && Math.abs(offNum) >= 500) b._notTracking = true;
    return b;
  }).filter(b => {
    const ts  = parseInt(b.timestamp) || 0;
    const off = String(b.Offset || '');
    if (b._notTracking && !parseInt(b.next_stop_sequence)) return false;
    return ts > 1000000 || (off && off !== '999');
  });
}

/** Live buses on one route, trying its aliases (empty array on total failure). */
export async function fetchRoute(route) {
  for (const name of aliasesOf(route)) {
    try {
      const buses = parseTVData(await request(TV_ENDPOINTS, name));
      if (buses.length) return buses;
    } catch (_) { /* try the next alias */ }
  }
  return [];
}

/** Live buses on several routes (an interlined run spans two), de-duplicated. */
export async function fetchRoutes(routes) {
  const lists = await Promise.all([...new Set(routes)].map(r => fetchRoute(r)));
  const seen = new Set(), out = [];
  for (const b of lists.flat()) {
    const key = String(b.VehicleID || b.label || '') + '|' + String(b.BlockID || '');
    if (seen.has(key)) continue;
    seen.add(key); out.push(b);
  }
  return out;
}

/**
 * Like fetchRoutes, but tells "no buses" apart from "SEPTA did not answer":
 * { buses, ok }. ok is false only when no endpoint answered for any of the
 * routes' names - an outage, which the Leader / Follower view reports as
 * such instead of showing every bus as "no live data". Each bus carries the
 * route it was fetched under (route_id) when the feed leaves it out.
 */
export async function fetchRoutesChecked(routes) {
  let answered = false;
  const lists = await Promise.all([...new Set(routes)].map(async route => {
    for (const name of aliasesOf(route)) {
      try {
        const buses = parseTVData(await request(TV_ENDPOINTS, name));
        answered = true;
        if (buses.length) return buses.map(b => ({ ...b, route_id: b.route_id || route }));
      } catch (_) { /* try the next alias */ }
    }
    return [];
  }));
  const seen = new Set(), out = [];
  for (const b of lists.flat()) {
    const key = String(b.VehicleID || b.label || '') + '|' + String(b.BlockID || '');
    if (seen.has(key)) continue;
    seen.add(key); out.push(b);
  }
  return { buses: out, ok: answered };
}

function normalize(b) {
  return {
    vehicleId: String(b.VehicleID || b.label || ''),
    block: String(b.BlockID || ''),
    direction: b.Direction || '',
    destination: b.destination || '',
    late: parseInt(b.late) || 0,
    nextStop: b.next_stop_name || '',
    lat: parseFloat(b.lat), lng: parseFloat(b.lng),
    trip: b.trip != null ? String(b.trip) : ''
  };
}

/** The vehicle currently signed on to `block` (normalised), or null. */
export async function vehicleForBlock(routes, block) {
  const blk = String(block || '');
  if (!blk) return null;
  const hit = (await fetchRoutes(routes)).find(b => String(b.BlockID || '') === blk);
  return hit ? normalize(hit) : null;
}

// ---- block ↔ bus pairing (shared with block-tracker.html) --------------------
//
// A bus seen on a block keeps it for the rest of the day, in every direction
// and across route changes, until another bus is seen on it later (a swap).
// A bus resting at a terminal or "not tracking" drops out of TransitView, so
// the leader card would otherwise lose its number between trips. Same
// localStorage key and row format as block-tracker.html, so what either page
// has seen today serves both: [block, route, vehicleId, lastSeenMs, firstSeenMs].
const PAIRS_KEY = 'bt_pairs';
const ALL_ENDPOINTS = [
  () => 'https://www3.septa.org/api/TransitViewAll/index.php?callback=',
  () => 'https://www3.septa.org/hackathon/TransitViewAll/?callback='
];
const STATE_URL = 'https://deenersin-png.github.io/septa-gtfs/data-observed/state.json';
let allFetchedAt = 0, stateFetchedAt = 0;

/**
 * block-tracker pairFresh: a log-in counts for 14 h from the bus's first
 * sighting on the block (no run lasts longer), and also while that bus is
 * still being seen on it — up to 2 h after its last sighting — for the
 * blocks two runs share that are out longer than 14 h.
 */
function pairFresh(first, last) {
  const now = Date.now();
  return !!last && (now - (first || last) <= 14 * 3600000 || now - last <= 2 * 3600000);
}

const sameRoute = (a, b) => a === b || aliasesOf(a).includes(b) || aliasesOf(b).includes(a);

function readPairs() {
  try {
    return JSON.parse(localStorage.getItem(PAIRS_KEY) || '[]')
      .map(r => (r[4] ? r : [r[0], r[1], r[2], r[3], r[3]]))
      .filter(r => pairFresh(r[4], r[3]));
  }
  catch (_) { return []; }
}

/** Merge sightings into the shared store, newest per block+route wins. */
function notePairs(sightings) {
  const rows = new Map(readPairs().map(r => [r[0] + '|' + r[1], r]));
  for (const s of sightings) {
    const blk = String(s.block || '').trim(), vid = String(s.vehicleId || '').trim(), route = String(s.route || '');
    if (!blk || blk === '0' || !vid || vid === '0' || vid.toLowerCase() === 'none' || !pairFresh(s.ts, s.ts)) continue;
    const ex = rows.get(blk + '|' + route);
    // Same bus again: keep its log-in time. A new bus: a new log-in.
    if (ex && ex[2] === vid) rows.set(blk + '|' + route, [blk, route, vid, Math.max(ex[3], s.ts), Math.min(ex[4], s.ts)]);
    else if (!ex || s.ts >= ex[3]) rows.set(blk + '|' + route, [blk, route, vid, s.ts, s.ts]);
  }
  try { localStorage.setItem(PAIRS_KEY, JSON.stringify([...rows.values()])); } catch (_) {}
}

/**
 * Note the live buses already fetched for `routes`, and — only when `block`
 * isn't among them — top up from SEPTA's all-routes feed (every 2 min at
 * most) and the poller's state.json (every 10 min at most).
 */
export async function learnPairs(routes, buses, block) {
  const now = Date.now(), route0 = String(routes[0] || '');
  const fromFeed = list => list.map(b => ({ block: b.BlockID, vehicleId: b.VehicleID || b.label, route: String(b.route_id || route0), ts: now }));
  notePairs(fromFeed(buses));
  if (typeof document === 'undefined' || buses.some(b => String(b.BlockID || '') === String(block))) return;
  // Same sources as the Live page (block-tracker.html): SEPTA's all-routes
  // feed and the poller's state.json, which still knows a bus resting at the
  // terminal after TransitView has dropped it. A failed try (no signal, the
  // app in the background) is retried on the next call instead of waiting
  // out the whole interval, or My Run said "pending" for up to 10 minutes.
  const jobs = [];
  if (now - allFetchedAt > 2 * 60000) {
    allFetchedAt = now;
    jobs.push((async () => {
      try {
        const raw = await request(ALL_ENDPOINTS, '');
        const all = [];
        for (const g of (raw && raw.routes) || []) for (const [r, vs] of Object.entries(g)) for (const v of vs || []) all.push({ ...v, route_id: v.route_id || r });
        notePairs(fromFeed(all));
      } catch (_) { allFetchedAt = 0; }
    })());
  }
  if (now - stateFetchedAt > 2 * 60000) {
    stateFetchedAt = now;
    jobs.push((async () => {
      try {
        const st = await (await fetch(STATE_URL + '?t=' + now)).json();
        notePairs(Object.values(st.blocks || {}).map(b => ({ block: b.blockId, vehicleId: b.vehicleId, route: b.routeId, ts: b.lastSeenAtMs || b.endedAtMs || 0 })));
      } catch (_) { stateFetchedAt = 0; }
    })());
  }
  await Promise.all(jobs);
}

/**
 * Today's bus for `block` on `route`, or ''. A sighting on another route
 * counts (the block changed route, e.g. 9407 on 43 then 40) unless
 * `busyAt(ts)` says this route's block was mid-trip then — a block number can
 * be two buses at once on two routes (weekday 9110 on 42 and 21).
 */
export function knownBus(block, route, busyAt = () => false, sinceTs = 0) {
  const rows = readPairs().filter(r => r[0] === String(block));
  let best = null;
  for (const [, r, vid, ts, first] of rows) {
    if (ts < sinceTs) continue;              // last seen before today's pull-out: yesterday's bus
    // Log-in = earliest sighting of this bus on the block on any route.
    const login = Math.min(first, ...rows.filter(o => o[2] === vid).map(o => o[4]));
    if (!pairFresh(login, ts)) continue;
    if (!sameRoute(r, String(route)) && busyAt(ts)) continue;
    if (!best || ts > best.ts) best = { vid, ts };
  }
  return best ? best.vid : '';
}

// ---- one bus by its number (voice questions, pa-voice-core.js) ---------------
const SEEN_MAX_S = 15 * 60;            // the feed keeps some buses for hours after their last signal
/** Every bus online now, the latest signal first; null = SEPTA did not answer. */
export async function onlineBuses() {
  let raw;
  try { raw = await request(ALL_ENDPOINTS, ''); } catch (_) { return null; }
  if (!raw || !Array.isArray(raw.routes) || !raw.routes.length) return null;
  const now = Date.now(), out = [];
  for (const g of raw.routes) for (const [r, vs] of Object.entries(g)) for (const v of vs || []) {
    const late = parseInt(v.late) || 0, id = String(v.VehicleID || v.label || '').trim();
    if (!/^\d+$/.test(id) || Math.abs(late) >= 500 || now / 1000 - (parseInt(v.timestamp) || 0) > SEEN_MAX_S) continue;
    out.push({ ts: +v.timestamp, vehicleId: id, route: String(v.route_id || r), block: String(v.BlockID || '').trim(), late, destination: v.destination || '' });
  }
  return out.sort((a, b) => b.ts - a.ts);
}
// The poller's state.json, kept for a minute: one question can need it twice.
let state = null, stateAt = 0;
function trackerState() {
  const now = Date.now();
  if (!state || now - stateAt > 60000) {
    stateAt = now;
    const mine = state = fetch(STATE_URL + '?t=' + now).then(r => { if (!r.ok) throw new Error('state ' + r.status); return r.json(); }).catch(e => { if (state === mine) state = null; throw e; });
  }
  return state;
}
// SEPTA publishes no list of its bus numbers. These are the numbers each order of buses and
// trolleys got (cptdb.ca/wiki/index.php/SEPTA, Jan 2027; 130-154 and 3745-3863 from the live feed).
// It can be behind: a new bus counts as known as soon as the poller has seen it once.
const FLEET = [[100, 154], [701, 710], [800, 837], [900, 924], [2320, 2337], [3000, 3863], [4600, 4634], [7300, 7484], [8120, 8559], [8600, 8689], [9000, 9111]];
/** Is there such a bus: 'seen' (by the poller, months back), 'range' (fits the fleet, never
 *  seen) or '' (neither). Throws when the poller's list doesn't load. */
export async function knownNumber(vid) {
  const st = await trackerState(), n = +vid;
  if (Object.values(st.blocks || {}).some(b => +b.vehicleId === n) || readPairs().some(r => +r[2] === n)) return 'seen';
  return FLEET.some(([a, b]) => n >= a && n <= b) ? 'range' : '';
}
const SEEN_DAYS = 14;                  // as the Live page's search: older sightings don't count
/** Where buses were last seen, newest first: [{ vehicleId, block, route, ts }], one
 *  per block and route, from the poller's state.json and what this phone saw. */
export async function sightings() {
  const now = Date.now(), st = await trackerState();
  return [...Object.values(st.blocks || {}).map(b => ({ vehicleId: String(b.vehicleId || ''), block: String(b.blockId || ''), route: String(b.routeId || ''), ts: b.lastSeenAtMs || b.endedAtMs || 0 })),
    ...readPairs().map(r => ({ block: r[0], route: r[1], vehicleId: r[2], ts: r[3] }))]
    .filter(r => r.block && /^\d+$/.test(r.vehicleId) && +r.vehicleId && r.ts > now - SEEN_DAYS * 86400000).sort((a, b) => b.ts - a.ts);
}
/** { ok, buses } online on a block now: mostly one, but a number can be out on two routes. */
export async function findOnBlock(block) {
  const all = await onlineBuses();
  return { ok: !!all, all: all || [], buses: (all || []).filter((b, i, a) => b.block === String(block) && a.findIndex(x => x.vehicleId === b.vehicleId) === i) };
}
/**
 * { ok, bus, all }: `bus` = { vehicleId, route, block, late, destination } when
 * SEPTA's live feed has it now, else null, with `all` buses online. ok false =
 * SEPTA did not answer, which is not the same as offline.
 */
export async function findBus(vid) {
  const all = await onlineBuses();
  if (!all) return { ok: false, bus: null };
  const hits = all.filter(b => b.vehicleId === String(vid));
  if (hits.length) return { ok: true, bus: hits[0] };
  return { ok: true, bus: null, all };
}

/** Plain-language one-liner (kept for callers that want text, not a card). */
export function describe(v) {
  if (!v) return 'No live data for your leader — it may not be in service.';
  const where = v.nextStop ? 'near ' + v.nextStop : (v.destination ? 'toward ' + v.destination : 'on the road');
  const late = v.late > 0 ? v.late + ' min late' : v.late < 0 ? Math.abs(v.late) + ' min early' : 'on time';
  return 'Block ' + v.block + ' · bus ' + v.vehicleId + ' · ' + where + ' · ' + late;
}

// ---- detours ---------------------------------------------------------------

const detourMem = new Map();          // route -> { at, cards }
const DETOUR_TTL_MS = 2 * 60 * 1000;

/**
 * Active detours for the given routes, flattened into the card shape
 * detours.html renders. Resolves { cards, failed } - `failed` lists routes
 * that could not be read at all, so the panel can say so instead of showing
 * "no detours" for a lookup that never happened.
 */
export async function fetchDetours(routes) {
  const cards = [], failed = [], seen = new Set();
  for (const route of [...new Set(routes)]) {
    const hit = detourMem.get(route);
    let routeCards = hit && Date.now() - hit.at < DETOUR_TTL_MS ? hit.cards : null;
    if (!routeCards) {
      routeCards = [];
      let answered = false;
      for (const name of aliasesOf(route)) {
        let data;
        try { data = await request(DETOUR_ENDPOINTS, name); answered = true; } catch (_) { continue; }
        if (!Array.isArray(data)) continue;
        for (const group of data) {
          const rid = String(group.route_id || name);
          // Only this route's groups, even if an endpoint answers with more.
          if (!aliasesOf(route).includes(rid)) continue;
          for (const d of (group.route_info || [])) {
            routeCards.push({
              routeId: rid,
              direction:     String(d.route_direction || '').trim(),
              reason:        String(d.reason || '').trim(),
              startLocation: String(d.start_location || '').trim(),
              endLocation:   String(d.end_location || '').trim(),
              startDate:     String(d.start_date_time || '').trim(),
              endDate:       String(d.end_date_time || '').trim(),
              message:       String(d.current_message || '').trim()
            });
          }
        }
      }
      if (!answered) { failed.push(route); continue; }
      detourMem.set(route, { at: Date.now(), cards: routeCards });
    }
    for (const c of routeCards) {
      const key = c.routeId + '|' + c.direction + '|' + c.reason + '|' + c.message;
      if (seen.has(key)) continue;
      seen.add(key); cards.push(c);
    }
  }
  return { cards, failed };
}
