"""Scheduled miles for every piece of every run, from SEPTA's public GTFS.

For each depot in the manifests, each day (weekday / saturday / sunday) and
each piece of each paddle run (block + start time + end time), this finds the
block's GTFS trips inside the piece and measures them along the route shape.
A piece that starts or ends at a relief point mid-trip only counts the stops
between its start and end time. Output, next to the paddle CSVs:

    data/<district>/miles.json
    {
      "v": "v202611220",            GTFS feed_version (no build date: the file
                                     only changes when a number does)
      "weekday": {
        "9101|12:43 AM|11:04 AM": {  block | piece start | piece end (paddle text)
          "mi": 98.4,                in-service miles (no pull out / pull in deadhead)
          "rt": {"21": 61.2, "42": 37.2},   miles per GTFS route
          "dir": {"Eastbound": 5, "Westbound": 5},   legs per direction (the app counts one EB + one WB leg as one trip)
          "rd": {"21": {"Eastbound": 2}, "42": {...}},   legs per direction, per route
          "drv": 590,                scheduled driving minutes (first to last stop of each trip)
          "lay": 31                  layover minutes between trips
        }, ...
      }, "saturday": {...}, "sunday": {...}
    }

An alternate paddle folder (<depot>-alt-<pick>, found from its regular one) gets
its own miles.json with one "alternate" list. When the feed has no alternate
dates its file is left as it was.

The app adds the pieces up per run (total miles, miles per pay hour, ...);
pay hours stay in the paddle CSV's `pay` column.

Usage (bus GTFS = folder with trips.txt, stop_times.txt, shapes.txt ...,
unzipped from google_bus.zip inside https://www3.septa.org/developer/gtfs_public.zip):

    python -I tools/run-miles.py <bus-gtfs-dir> data/manifest-fall-2026.json [more manifests]

Re-run when the feed or the paddles change (the weekly Action does both).
"""
import collections
import csv
import datetime
import json
import math
import os
import re
import sys

KM_TO_MI = 0.621371
CAL_COLS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
DAY_WEEKDAYS = {'weekday': [0, 1, 2, 3, 4], 'saturday': [5], 'sunday': [6]}
# A depot's alternate paddles sit in "<depot>-alt-<pick>/alternate.csv" and are
# measured on SEPTA's alternate weekday dates (alternate_dates below).
ALT_DAY = 'alternate'
ALT_MIN_TRIPS = 100   # smaller dated services are one-off extra trips (septa-gtfs build.js)
ALIASES = {'MFO': 'L1 OWL', 'BSO': 'B1 OWL'}
# A relief at 3:20 PM happens at the 3:20 stop: the piece ending then takes
# the 15:20:xx stop, the piece starting then takes stops from 15:20:00 on. A
# trip that ENDS at 15:20 leaves one stop for the next piece, which is not a
# trip (a trip needs two stops).
EARLY, LATE = 0.01, 0.99


def read(path):
    return csv.DictReader(open(path, encoding='utf-8-sig', newline=''))


def gmin(t):
    h, m, s = t.split(':')
    return int(h) * 60 + int(m) + int(s) / 60.0


def clock(s):
    s = (s or '').strip()
    try:
        hm, ap = s.split()[-2:]
        h, m = hm.split(':')
        return (int(h) % 12 + (12 if ap.upper().startswith('P') else 0)) * 60 + int(m)
    except ValueError:
        return None


def label_routes(label):
    label = ALIASES.get(label.strip().upper(), label)
    label = re.sub(r'(?i)\b([A-Z]\d+)OWL\b', r'\1 OWL', label)   # "L1OWL" = "L1 OWL"
    out = set()
    for part in label.replace('/', '-').split('-'):
        part = part.strip()
        if not part:
            continue
        first = part.split()[0]
        out.add(first)
        if 'OWL' in label.upper():
            out.add(first + ' OWL')
        out.add(part)
    return out


def hav_km(a, b):
    p = math.radians
    x = (math.sin(p(b[0] - a[0]) / 2) ** 2
         + math.cos(p(a[0])) * math.cos(p(b[0])) * math.sin(p(b[1] - a[1]) / 2) ** 2)
    return 2 * 6371.0 * math.asin(math.sqrt(min(1.0, x)))


def pieces_of(row):
    """[(block, startText, endText, startMin, endMin)] on the run's own clock."""
    out, prev = [], None
    for i in range(1, 11):
        b = (row.get('b%d' % i) or '').strip()
        r = (row.get('r%d' % i) or '').strip()
        if not b or not r:
            continue
        st, et = (row.get('pot%d' % i) or '').strip(), (row.get('pit%d' % i) or '').strip()
        a, e = clock(st), clock(et)
        if a is None or e is None:
            continue
        if prev is not None and a < prev - 600:
            a += 1440
        if e < a:
            e += 1440
        prev = e
        out.append((b, r, st, et, a, e))
    return out


def main(gtfs, manifests):
    root = os.path.dirname(os.path.dirname(os.path.abspath(manifests[0])))
    data_dir = os.path.join(root, 'data')
    G = lambda f: os.path.join(gtfs, f)

    # ---- which depots / pieces we need ---------------------------------
    districts = []
    for mp in manifests:
        for d in json.load(open(mp, encoding='utf-8'))['districts']:
            if d['name'] not in districts and os.path.isdir(os.path.join(data_dir, d['name'])):
                districts.append(d['name'])
                alt = re.sub(r'-((?:summer|fall|spring|winter)-?\d{4})$', r'-alt-\1', d['name'])
                if alt != d['name'] and alt not in districts and os.path.exists(os.path.join(data_dir, alt, ALT_DAY + '.csv')):
                    districts.append(alt)
    want = collections.defaultdict(list)   # district -> [(day, block, label, st, et, a, e)]
    blocks = set()
    for dist in districts:
        for day in [*DAY_WEEKDAYS, ALT_DAY]:
            p = os.path.join(data_dir, dist, day + '.csv')
            if not os.path.exists(p):
                continue
            seen = set()
            for row in read(p):
                for pc in pieces_of(row):
                    k = (day,) + pc
                    if k not in seen:
                        seen.add(k)
                        want[dist].append(k)
                        blocks.add(pc[0])

    # ---- one representative date per weekday ---------------------------
    feed = next(read(G('feed_info.txt')), {})
    def ymd(s):
        return datetime.date(int(s[:4]), int(s[4:6]), int(s[6:]))
    exc = collections.defaultdict(dict)
    for r in read(G('calendar_dates.txt')):
        exc[r['date']][r['service_id']] = r['exception_type']
    cal_rows = list(read(G('calendar.txt')))

    def services_on(day):
        ds = day.strftime('%Y%m%d')
        out = set()
        for r in cal_rows:
            if r[CAL_COLS[day.weekday()]] == '1' and ymd(r['start_date']) <= day <= ymd(r['end_date']):
                out.add(r['service_id'])
        for sid, t in exc.get(ds, {}).items():
            if t == '1':
                out.add(sid)
            else:
                out.discard(sid)
        return frozenset(out)

    # ---- alternate weekdays --------------------------------------------
    # Dates in the whole feed on which a big service with no weekly days of its
    # own runs (not a holiday on the Sunday timetable). One date per different
    # set of services. The usual dates below leave these out: around New Year
    # most weekdays are alternate ones.
    weekly = {r['service_id'] for r in cal_rows if any(r[c] == '1' for c in CAL_COLS)}
    n_trips = collections.Counter(r['service_id'] for r in read(G('trips.txt')))
    dated = {s for s, n in n_trips.items() if s not in weekly and n >= ALT_MIN_TRIPS}
    weekend = {r['service_id'] for r in cal_rows if not any(r[c] == '1' for c in CAL_COLS[:5])} & weekly
    alt_dates, alt_sets, rep = [], set(), {}
    d = ymd(feed['feed_start_date'])
    while d <= ymd(feed['feed_end_date']):
        svc = services_on(d)
        if d.weekday() < 5 and svc & dated and not svc & weekend:
            alt_dates.append(d)
            if svc not in alt_sets:
                alt_sets.add(svc)
                rep[ALT_DAY + str(d)] = (d, svc)
        d += datetime.timedelta(days=1)
    start = max(ymd(feed['feed_start_date']), datetime.date.today())
    end = min(ymd(feed['feed_end_date']), start + datetime.timedelta(days=20))  # the schedule in effect now
    by_wd = collections.defaultdict(list)
    d = start
    while d <= end:
        svc = services_on(d)
        if d not in alt_dates and not (d.weekday() < 5 and svc & weekend):   # nor holidays
            by_wd[d.weekday()].append((d, svc))
        d += datetime.timedelta(days=1)
    # rep: weekday -> (date, services), the usual (most common) service set
    for wd, lst in by_wd.items():
        mode = collections.Counter(s for _, s in lst).most_common(1)[0][0]
        rep[wd] = next((dd, s) for dd, s in lst if s == mode)
    print('dates used:', ', '.join(str(rep[w][0]) for w in sorted(k for k in rep if isinstance(k, int))))

    day_keys = {**DAY_WEEKDAYS, ALT_DAY: [k for k in rep if str(k).startswith(ALT_DAY)]}
    print('alternate dates:', ', '.join(map(str, alt_dates)) or 'none')
    # Kept for good: SEPTA's calendar drops past days, and My Run still needs
    # to know that a past day was worked from the alternate paddle.
    path = os.path.join(data_dir, 'alternate-days.json')
    kept = json.load(open(path)) if os.path.exists(path) else {}
    past = [x for x in kept.get('weekday', []) if x < str(ymd(feed['feed_start_date']))]
    kept['weekday'] = sorted(set(past) | {str(x) for x in alt_dates})
    with open(path, 'w') as f:
        json.dump(kept, f, indent=1)
        f.write('\n')

    # ---- trips, stops, shapes ------------------------------------------
    rname = {r['route_id']: r['route_short_name'] for r in read(G('routes.txt'))}
    dname = {(r['route_id'], r['direction_id']): r['direction'] for r in read(G('directions.txt'))}
    all_svc = set().union(*(s for _, s in rep.values()))
    trips = {}
    for r in read(G('trips.txt')):
        if r['block_id'] in blocks and r['service_id'] in all_svc:
            trips[r['trip_id']] = dict(id=r['trip_id'], block=r['block_id'], svc=r['service_id'],
                                       rt=rname.get(r['route_id'], r['route_id']),
                                       dir=dname.get((r['route_id'], r['direction_id']), 'Dir ' + r['direction_id']),
                                       shape=r['shape_id'], st=[])
    shapes_needed = {t['shape'] for t in trips.values()}
    stops_needed = set()
    for r in read(G('stop_times.txt')):
        t = trips.get(r['trip_id'])
        if t is None:
            continue
        tm = r['departure_time'] or r['arrival_time']
        if not tm:
            continue
        dist = r.get('shape_dist_traveled') or ''
        t['st'].append((int(r['stop_sequence']), gmin(tm), float(dist) if dist else None, r['stop_id']))
        if not dist:
            stops_needed.add(r['stop_id'])
    stop_ll = {}
    if stops_needed:
        for r in read(G('stops.txt')):
            if r['stop_id'] in stops_needed:
                stop_ll[r['stop_id']] = (float(r['stop_lat']), float(r['stop_lon']))
    shapes = collections.defaultdict(list)
    for r in read(G('shapes.txt')):
        if r['shape_id'] in shapes_needed:
            sd = r.get('shape_dist_traveled') or ''
            shapes[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lat']),
                                          float(r['shape_pt_lon']), float(sd) if sd else None))
    shape_cum = {}
    for sid, pts in shapes.items():
        pts.sort()
        cum, tot = [], 0.0
        for i, p in enumerate(pts):
            if i:
                tot += hav_km(pts[i - 1][1:3], p[1:3])
            cum.append((p[1], p[2], p[3] if p[3] is not None else tot))
        shape_cum[sid] = cum

    def fill_dist(t):
        """Distance (km) of every stop; missing values projected onto the shape."""
        t['st'].sort()
        cum = shape_cum.get(t['shape'], [])
        lo = 0
        out = []
        for i, (seq, tm, dist, sid) in enumerate(t['st']):
            if dist is None:
                if i == 0:
                    dist = 0.0
                elif cum and sid in stop_ll:
                    ll = stop_ll[sid]
                    best, bi = None, lo
                    for j in range(lo, len(cum)):
                        dd = hav_km(ll, cum[j][:2])
                        if best is None or dd < best:
                            best, bi = dd, j
                    lo = bi
                    dist = cum[bi][2]
                else:
                    dist = out[-1][2] if out else 0.0
            out.append((seq, tm, dist))
        t['pts'] = out
        t['s'], t['e'] = out[0][1], out[-1][1]

    by_block = collections.defaultdict(list)
    for t in trips.values():
        if len(t['st']) >= 2:
            fill_dist(t)
            by_block[t['block']].append(t)

    # ---- measure each piece ----------------------------------------------
    def measure(day, block, label, a, e):
        best = None
        routes = label_routes(label)
        for wd in day_keys[day]:
            if wd not in rep:
                continue
            svc = rep[wd][1]
            cand = [t for t in by_block.get(block, []) if t['svc'] in svc]
            # Only the paddle's routes: one block number can be a bus on another
            # depot's route at the same time (9116: Callowhill 21 and route 411).
            mine = [t for t in cand if t['rt'] in routes]
            got = []
            for t in mine:
                for sh in (0, 1440, -1440, 2880):
                    if t['s'] + sh <= e + LATE and t['e'] + sh >= a - EARLY:
                        pts = [p for p in t['pts'] if a - EARLY <= p[1] + sh <= e + LATE]
                        if len(pts) >= 2:
                            got.append((t, pts, sh))
                        break
            # the same trip under two services (e.g. a Mon-Thu and a Fri copy)
            uniq, keys = [], set()
            for g in sorted(got, key=lambda g: g[1][0][1] + g[2]):
                k = (round(g[1][0][1] + g[2]), g[0]['rt'], g[0]['dir'])
                if k not in keys:
                    keys.add(k)
                    uniq.append(g)
            score = sum(len(g[1]) for g in uniq)
            if best is None or score > best[0]:
                best = (score, uniq)
        if not best or not best[1]:
            return None
        rt, dirs = collections.Counter(), collections.Counter()
        rdirs = collections.defaultdict(collections.Counter)
        drv = lay = 0.0
        prev_end = None
        for t, pts, sh in best[1]:
            km = max(0.0, pts[-1][2] - pts[0][2])
            rt[t['rt']] += km * KM_TO_MI
            dirs[t['dir']] += 1
            rdirs[t['rt']][t['dir']] += 1
            s, en = pts[0][1] + sh, pts[-1][1] + sh
            drv += en - s
            if prev_end is not None and s > prev_end:
                lay += s - prev_end
            prev_end = en if prev_end is None else max(prev_end, en)
        return {
            'mi': round(sum(rt.values()), 1),
            'rt': {k: round(v, 1) for k, v in sorted(rt.items())},
            'dir': dict(sorted(dirs.items())),
            'rd': {k: dict(sorted(v.items())) for k, v in sorted(rdirs.items())},
            'drv': round(drv),
            'lay': round(lay),
        }

    for dist in districts:
        out = {'v': feed.get('feed_version', '')}
        found = total = 0
        for day, block, label, st, et, a, e in want[dist]:
            total += 1
            m = measure(day, block, label, a, e)
            if m:
                found += 1
                out.setdefault(day, {})['%s|%s|%s' % (block, st, et)] = m
        if not total or (not found and all(w[0] == ALT_DAY for w in want[dist])):
            continue
        path = os.path.join(data_dir, dist, 'miles.json')
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(out, f, separators=(',', ':'), sort_keys=True)
            f.write('\n')
        print('%-28s %4d / %4d pieces measured' % (dist, found, total))


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    main(sys.argv[1], sys.argv[2:])
