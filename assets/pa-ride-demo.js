// Paddle App - passenger page demo (ride.html?b=<block>&demo): a made-up live
// feed, so the page can be looked at while the buses are parked. Today's real
// timetable at a made-up time of day, every bus a few minutes early or late.
// The page says DEMO all along. Never used without &demo in the address.
import { nowET, loadCalendar, blockTrips, runsOn, tripStops, loadStops, readFeed } from './pa-ride-data.js?v=2';

const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const lateOf = id => [-1, 0, 0, 1, 2, 3, 5, 8][hash(id) % 8];

export async function createDemo(block) {
  const cal = await loadCalendar(), start = nowET(), iso = start.iso;
  const trips = await blockTrips(block, cal, iso);
  const today = trips.trips.filter(t => t.off === 0);
  if (!today.length) return null;
  const at = 14 * 60 + 15;                                    // about 2:15 PM
  const mid = t => t.s + (t.e - t.s) * 0.3;
  const own = today.slice().sort((a, b) => Math.abs(mid(a) - at) - Math.abs(mid(b) - at))[0];
  const t0 = Date.now(), min0 = mid(own);
  const clock = () => ({ iso, min: min0 + (Date.now() - t0) / 60000 });

  function busOn(route, file, id, now) {
    const stops = tripStops(file, id), late = lateOf(id);
    if (now < stops[0].g + late || now > stops[stops.length - 1].g + late) return null;
    const next = stops.find(x => x.g + late >= now) || stops[stops.length - 1];
    return { route_id: route, trip: id, BlockID: id === own.id ? block : 'demo', VehicleID: id === own.id ? '0000' : '', late,
      next_stop_sequence: next.seq, lat: next.lat, lng: next.lng, Offset: '0', timestamp: Math.floor(Date.now() / 1000) };
  }
  return {
    clock, trips,
    async feed(files) {
      const now = clock().min, routes = {};
      const all = new Map(files); all.set(own.route, await loadStops(own.route));
      for (const [route, file] of all) if (file && !/^[BLM]\d/.test(route)) {   // no trains on SEPTA's bus feed
        routes[route] = Object.keys(file.t).filter(id => runsOn(cal, iso, (file.sv[file.t[id][3]] || [])[0], (file.sv[file.t[id][3]] || [])[1]))
          .map(id => busOn(route, file, id, now)).filter(Boolean);
      }
      return readFeed({ routes: [routes] });
    },
  };
}
