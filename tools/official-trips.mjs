#!/usr/bin/env node
/**
 * data/official-trips.json: the trips SEPTA's public (live) schedule times
 * differently than the official paddle, for the pages that start from the
 * public schedule - Live, Trip Sheets and the leaders on My Run. They then
 * show the paddle's times, with a "!".
 *
 * My Run's own trips are compared on the phone, for the date (pa-schedule.js
 * officialTrips); this runs the same code over every run, for each different
 * timetable in SEPTA's calendar - alternate weekdays against the alternate
 * paddles. Trips are named as the public schedule has them:
 *   "<weekday | saturday | sunday | alternate>|<block>|<direction>|<start minute>":
 *       [start, end, first stop, last stop, 1 = show "!"]   (the paddle's)
 *
 * Also writes data/live-differs.json: per run, what differs (writeRuns below).
 *
 * Run by .github/workflows/paddle-pdfs.yml:
 *   node tools/official-trips.mjs [folder with septa-gtfs's data, for a test]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL = (isMainThread ? process.argv[2] : workerData.local) || '';
const SITE = 'https://site.invalid/', GTFS = 'https://deenersin-png.github.io/septa-gtfs/data/';
const OUT = path.join(ROOT, 'data', 'official-trips.json'), RUNS_OUT = path.join(ROOT, 'data', 'live-differs.json');
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

// The site's own files come from this checkout.
const net = globalThis.fetch;
const file = f => {
  if (!fs.existsSync(f)) return { ok: false, status: 404, text: async () => '' };
  const t = fs.readFileSync(f, 'utf8');
  return { ok: true, status: 200, text: async () => t };
};
globalThis.PA_SITE = SITE;
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.startsWith(SITE)) return file(path.join(ROOT, decodeURIComponent(u.slice(SITE.length))));
  if (LOCAL && u.startsWith(GTFS)) return file(path.join(LOCAL, decodeURIComponent(u.slice(GTFS.length))));
  return net(u, o);
};
// A page script as a module, whatever package.json says.
const src = fs.readFileSync(path.join(ROOT, 'assets', 'pa-schedule.js'), 'utf8');
const S = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));

const cal = await S.loadCalendarDays();
const days = Object.keys(cal).sort();
if (!days.length) { console.log('::warning::SEPTA\'s calendar did not load; official-trips.json stays as it is'); process.exit(0); }

// The pick of a date: the newest manifest whose paddles are in effect. Only
// one pick is ever in the feed's calendar; the current one is manifest.json.
const districts = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'manifest.json'), 'utf8')).districts;
const seen = new Set(), dates = [], dowOf = {};     // dowOf: a timetable's weekdays, by its date
for (const iso of days) {
  const e = cal[iso], kind = e.alt && e.day === 'weekday' ? 'alternate' : e.day;
  const sig = kind + '|' + [...(e.services || [])].sort().join(',');
  // live-differs.json is about the days still to come: the timetable's next date.
  if (!seen.has(sig)) { seen.add(sig); dates.push([iso, kind, sig]); }
  if (iso >= TODAY) {
    const d = dates.find(x => x[2] === sig);
    if (d[0] < TODAY) d[0] = iso;
    (dowOf[d[0]] = dowOf[d[0]] || new Set()).add(new Date(iso + 'T12:00:00Z').getUTCDay());
  }
}

// "9:56 PM 63rd-Malvern to 10:26 PM 13th Market"
const at = (s, first, e, last) => S.fmtClock(s) + ' ' + S.shortPlace(first) + ' to ' + S.fmtClock(e) + ' ' + S.shortPlace(last);
async function compare(iso, kind) {
  const r = { trips: {}, byRun: {}, iso, coming: iso >= TODAY, runs: 0, compared: 0, failed: 0, missing: 0 };
  await Promise.all((await S.districtsForDay(districts, kind)).map(async ({ slug, day }) => {
    for (const no of (await S.loadPaddle(slug, day, iso)).keys()) {
      const run = await S.getRun(slug, day, no, iso);
      r.runs++;
      const mine = r.byRun[[day === 'alternate' ? await S.alternateSlug(slug) : slug, day, no].join('|')] = { all: 0, other: [], missing: [], extra: [] };
      for (const p of run.pieces) {
        let list;
        try { list = await S.pieceTrips(p, day); } catch (_) { r.failed++; continue; }
        for (const t of list) {
          r.compared++;
          mine.all++;
          const k = t.diff && t.diff.kind;
          if (k === 'time') mine.other.push([at(t.s, t.first, t.e, t.last), at(t.diff.s, t.diff.first, t.diff.e, t.diff.last), t.s]);
          else if (k) mine[k].push([S.fmtClock(t.s), t.s]);
          if (t.diff && t.diff.kind === 'missing') r.missing++;
          if (t.pubS == null) continue;
          const d = t.diff && t.diff.kind === 'time', sh = t.dayShift || 0;
          // Same as the paddle: noted as 0, to see a trip that differs on some dates only.
          const key = [kind, t.block, t.dir, t.pubS - sh, t.pubE - sh, d ? t.diff.first : t.first, d ? t.diff.last : t.last].join('|');
          (r.trips[key] = r.trips[key] || []).push(!d && t.pubS === t.s && t.pubE === t.e ? 0 : [t.s - sh, t.e - sh, t.first, t.last, d ? 1 : 0]);
        }
      }
    }
  }));
  return r;
}

if (!isMainThread) {
  parentPort.on('message', async ([iso, kind]) => parentPort.postMessage(await compare(iso, kind)));
} else {
  // One timetable at a time per processor.
  const coming = [], trips = {}, sum = { runs: 0, compared: 0, failed: 0, missing: 0 }, queue = dates.slice();
  await Promise.all(Array.from({ length: Math.min(os.cpus().length, dates.length) }, () => new Promise((done, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { local: LOCAL } });
    const next = () => { const d = queue.shift(); if (d) w.postMessage(d); else { w.terminate(); done(); } };
    w.on('error', fail);
    w.on('message', r => { for (const k in r.trips) (trips[k] = trips[k] || []).push(...r.trips[k]); for (const k in sum) sum[k] += r[k]; if (r.coming) coming.push({ byRun: r.byRun, dow: [...dowOf[r.iso]] }); next(); });
    next();
  })));
  // A trip whose paddle times depend on the date can't be told by this key: it
  // keeps the public times. Sorted, so the same data gives the same file.
  const out = {};
  for (const k of Object.keys(trips).sort()) {
    const v = new Set(trips[k].map(x => JSON.stringify(x)));
    if (v.size > 1) console.log('depends on the date, left out:', k, [...v].join(' '));
    else if (trips[k][0]) out[k] = trips[k][0];
  }
  write(out, sum);
  if (sum.failed <= sum.runs * 0.02 && sum.compared >= 1000) writeRuns(coming);
}

function write(trips, { runs, compared, failed, missing }) {
console.log(`${seen.size} timetables, ${runs} runs, ${compared} trips, ${missing} not in the public schedule, ${Object.keys(trips).length} timed differently, ${failed} pieces not loaded`);
if (failed > runs * 0.02 || compared < 1000) { console.log('::warning::Too much did not load; official-trips.json stays as it is'); return; }
const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const sorted = Object.fromEntries(Object.entries(trips).sort(([a], [b]) => (a < b ? -1 : 1)));
if (JSON.stringify(old.trips) === JSON.stringify(sorted)) { console.log('No change.'); return; }
fs.writeFileSync(OUT, '{\n"note": "Trips the public schedule times differently than SEPTA\'s official paddle: <day>|<block>|<direction>|<public start>|<public end>|<public first stop>|<public last stop> -> [start, end, first stop, last stop, mark] on the paddle. Written by tools/official-trips.mjs.",\n"trips": {\n' +
  Object.entries(sorted).map(([k, v]) => JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n') + '\n}\n}\n');
console.log('Written.');
}

// data/live-differs.json: every run whose trips differ from SEPTA's live
// schedule on the coming days, for the "!" on the run cards and the weekly
// report. `some`: on some of its dates only.
function writeRuns(coming) {
  const runs = {};
  for (const key of [...new Set(coming.flatMap(c => Object.keys(c.byRun)))].sort()) {
    const on = coming.map(c => c.byRun[key] && { ...c.byRun[key], dow: c.dow }).filter(Boolean), n = {}, out = { trips: Math.max(...on.map(x => x.all)) };
    for (const what of ['other', 'missing', 'extra']) {
      const seen = new Map();
      for (const x of on) for (const v of new Map(x[what].map(v => [JSON.stringify(v), v])).values()) {
        const j = JSON.stringify(v); seen.set(j, v); n[j] = (n[j] || 0) + 1;
      }
      if (seen.size) out[what] = [...seen.values()].sort((a, b) => a[a.length - 1] - b[b.length - 1]).map(v => (v.length > 2 ? v.slice(0, 2) : v[0]));
    }
    if (!Object.keys(n).length) continue;
    // Not every date: the weekdays when the same ones always differ ("Friday"), else 1.
    if (Object.values(n).some(c => c < on.length)) {
      const off = x => x.other.length || x.missing.length || x.extra.length;
      const yes = new Set(on.filter(off).flatMap(x => x.dow)), no = new Set(on.filter(x => !off(x)).flatMap(x => x.dow));
      out.some = [...yes].some(d => no.has(d)) || !no.size ? 1 : [...yes].sort().map(d => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]);
    }
    runs[key] = out;
  }
  const old = fs.existsSync(RUNS_OUT) ? JSON.parse(fs.readFileSync(RUNS_OUT, 'utf8')) : {};
  const per = {};
  for (const k in runs) { const d = k.split('|').slice(0, 2).join(' '); per[d] = (per[d] || 0) + 1; }
  console.log(Object.keys(runs).length + ' runs differ from the live schedule:', JSON.stringify(per));
  if (JSON.stringify(old.runs) === JSON.stringify(runs)) return;
  fs.writeFileSync(RUNS_OUT, '{\n"note": "Runs whose trips differ between SEPTA\'s official paddle and SEPTA\'s live schedule. Key: <depot folder in data/>|<day>|<run>. trips: on the paddle; other: [on the paddle, in the live schedule]; missing: not in the live schedule; extra: only there; some: not on all its dates - the weekdays, or 1. Written by tools/official-trips.mjs.",\n"runs": {\n' +
    Object.entries(runs).map(([k, v]) => JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n') + '\n}\n}\n');
}
