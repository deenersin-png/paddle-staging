// node tools/voice/phrases.mjs <septa-gtfs/data> > list.json
// Every word clip of the app's voice: { key (as written, lower case): what to record }.
// A text ending in " |" is cut before the word that follows, so it leads into a number.
// Numbers and times come from record.py. New routes or terminals: run both again.
import fs from 'node:fs';
globalThis.PA_SITE = 'https://x.local/';
const ROOT = new URL('../../', import.meta.url);
const { shortPlace } = await import('../../assets/pa-schedule.js');
const read = f => JSON.parse(fs.readFileSync(new URL(f, ROOT), 'utf8'));
const L = {}, add = (k, say) => { L[k.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase()] = say; };

for (const k of ['starts at', 'finishes at', 'it starts at', 'it finishes at', 'pulls out at', 'it pulls out at', 'then pulls out at', 'pulls in at', 'it pulls in at', 'then pulls in at',
  'starts with a street relief at', 'it starts with a street relief at', 'ends with a street relief at', 'it ends with a street relief at', 'then ends with a street relief at',
  'pull out', 'pull in', 'relief', 'route change', 'from', 'until', 'break', 'back from break', 'and', 'or',
  'run', 'runs', 'or run', 'bus', 'or block', 'bus or block', 'block', 'blocks', 'is on block', 'is on blocks', 'it is on block', 'it is on blocks',
  'route', 'routes', 'on route', 'is on route', 'is on routes', 'it is on route', 'it is on routes', 'by the paddle, this is run', 'did you say run', 'has no run', 'there is no block',
  'its next trip leaves at', 'next trip', 'it was last seen on route', 'i can’t look up bus', 'so i can’t look up bus', 'i don’t recognize bus']) add(k, k[0].toUpperCase() + k.slice(1) + ' |');
for (const k of ['the next day', 'the evening before', 'hours', 'now', 'next', 'by the schedule', 'today', 'alternate schedule', 'on time', 'minute late', 'minutes late', 'minute early', 'minutes early',
  'check the paddle', 'check the paddle.', 'which day', 'which depot', 'which run', 'which run number', 'which bus number', 'which block number', 'which run, bus or block number', 'i didn’t get that',
  'is currently offline', 'it is most likely not in service', 'is on it now', 'has it', 'no bus is online on it right now', 'is not the same every weekday', 'has more than one version',
  'ask for a day, for example friday', 'is at more than one depot', 'which one', 'try again in a minute', 'try again', 'i couldn’t load the schedule', 'check your signal and try again',
  'septa’s live data isn’t answering', 'so i don’t know the bus', 'i couldn’t load the paddles', 'so i don’t know the run', 'no paddle has a run on this block right now', 'more than one run is on this block now',
  'i don’t know that date', 'no pick in the app covers that day', 'i couldn’t check septa’s calendar', 'which schedule', 'has no pull out', 'it has no pull out', 'has no pull in', 'it has no pull in',
  'has no pull out time on the paddle', 'it has no pull out time on the paddle', 'has no pull in time on the paddle', 'it has no pull in time on the paddle', 'has no finish time on the paddle', 'it has no finish time on the paddle',
  'has no route on the paddle', 'it has no route on the paddle', 'has no block on the paddle', 'it has no block on the paddle', 'septa has two versions of run', 'and i can’t tell which one is today’s', 'and i can’t tell which one is for that day',
  'on the weekday schedule', 'on the alternate weekday schedule', 'on the saturday schedule', 'on the sunday schedule', 'it is on layover', 'has no live signal right now', 'no live signal', 'the terminal',
  'please check the number', 'please check it', 'there are no paddles for that pick in the app yet', 'i don’t recognize this number', 'i don’t know where it last ran', 'on any paddle this pick', 'does not run', 'does not run today', 'is not on the paddle', 'is not on the paddle today',
  ...['weekdays', 'regular weekdays', 'alternate weekdays', 'saturdays', 'sundays'].flatMap(d => [d, 'it runs on ' + d])]) add(k, k[0].toUpperCase() + k.slice(1).replace(/septa/gi, 'Septa').replace(/\bi\b/g, 'I') + (/^(which|try)/.test(k) && !/try/.test(k) ? '?' : '.'));
for (let i = 1; i < 10; i++) add(`point ${i} hours`, `point ${'one two three four five six seven eight nine'.split(' ')[i - 1]} hours.`);
for (const d of ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) { add('on ' + d, 'On ' + d + '.'); add('it was last seen on ' + d, 'It was last seen on ' + d + ','); }
add('it was last seen', 'It was last seen |'); add('pay', 'Pay,');
for (const m of ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']) add('on ' + m, 'On ' + m + ' |');

// Depots and routes.
const LETTERS = s => s.split('').join(' ');
for (const d of read('data/manifest-fall-2026.json').districts) add(d.label, d.label.replace('D1/D2', 'D one, D two') + '.');
for (const d of ['Victory', 'Callowhill', 'Frankford']) add(d, d + '.');       // all parts of a depot at once
add('any depot', 'Any depot.'); add('zero', 'Zero.');
const W = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const sayRoute = r => r === 'BLVDDIR' || r === 'BLVD' ? 'Boulevard Direct' : r === 'LUCY' ? 'Lucy' : r.replace(/OWL/, 'Owl').replace(/^(\d+)([A-Z]+)$/, (m, a, b) => a.split('').map(x => W[x]).join(' ') + ' ' + LETTERS(b)).replace(/^([A-Z]{2,4})(?=$| )/, m => LETTERS(m)).replace(/\d/g, x => ' ' + W[x] + ' ').replace(/\s+/g, ' ').trim();
const routes = new Set(['LUCY', 'BSO', 'NHSL', 'FOX', 'NOR', 'WTR']);       // the last three: "WTR_BUS" in the tracker
const label = r => String(r).replace(/[-\/]/g, '|').split('|').forEach(x => { if (/[A-Z]/i.test(x)) routes.add(x.trim()); });
for (const f of fs.readdirSync(new URL('data/', ROOT))) if (/(fall-|summer)2026$/.test(f)) for (const g of fs.readdirSync(new URL(`data/${f}/`, ROOT))) if (g.endsWith('.csv')) {
  const [h, ...rows] = fs.readFileSync(new URL(`data/${f}/${g}`, ROOT), 'utf8').trim().split('\n').map(l => l.split(',').map(x => x.trim()));
  const cols = h.map((x, i) => /^(r|rt|rte|route)\d+$/i.test(x) ? i : -1).filter(i => i >= 0);
  for (const r of rows) for (const i of cols) if (r[i]) label(r[i]);
}
const places = new Set();
const G = process.argv[2];
for (const f of fs.readdirSync(G)) if (f.endsWith('.json')) {
  const j = JSON.parse(fs.readFileSync(G + '/' + f, 'utf8'));
  if (j && j.route_short_name) label(j.route_short_name);
  for (const k in j || {}) if (Array.isArray(j[k])) for (const t of j[k]) if (t && t.first) places.add(shortPlace(t.first)).add(shortPlace(t.last));
}
for (const v of Object.values(read('data/official-trips.json').trips)) places.add(shortPlace(v[2])).add(shortPlace(v[3]));
for (const r of routes) { const k = r.replace(/([A-Z])(\d)/g, '$1 $2'); if (/^\d+$|\dOWL$|_/.test(k)) continue; add(k, sayRoute(r) + '.'); }

// Terminals: "is currently on layover at <place>", "a trip to <place>".
const SHORT = { St: 'Street', Sts: 'Streets', Av: 'Avenue', Ave: 'Avenue', Rd: 'Road', Pl: 'Place', Pk: 'Pike', Ln: 'Lane', Dr: 'Drive', Blvd: 'Boulevard', Hwy: 'Highway', TC: 'Transit Center', Ctr: 'Center', Tran: 'Transit', Rts: 'Routes', Rt: 'Route', Sta: 'Station', Pkwy: 'Parkway', Cir: 'Circle', Ct: 'Court', Mt: 'Mount', Ft: 'Fort', EB: 'eastbound', WB: 'westbound', NB: 'northbound', SB: 'southbound', FS: '', NS: '', MBFS: '', MBNS: '', SE: 'southeast', SW: 'southwest', NE: 'northeast', NW: 'northwest', BLVDDIR: 'Boulevard Direct', OWL: 'Owl' };
const sayPlace = t => t.replace(/\s*-\s*\d+(\s*(FS|NS|MBFS|MBNS))?$/, '').replace(/&/g, ' and ').replace(/[()\/]/g, ', ').replace(/ - /g, ', ').replace(/(\D)-(\D)/g, '$1, $2').replace(/\b[A-Za-z]+\b/g, w => w in SHORT ? SHORT[w] : w).replace(/^St(?=reet [A-Z])/, 'St').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim();
for (const p of places) if (p) add(p.replace(/&/g, ' and '), sayPlace(p) + '.');
add('is currently on layover at', 'Is currently on layover at |'); add('on layover at', 'On layover at |');
add('by the schedule it should be on a trip to', 'By the schedule it should be on a trip to |'); add('by the schedule on a trip to', 'By the schedule on a trip to |');
process.stdout.write(JSON.stringify(L, null, 0));
