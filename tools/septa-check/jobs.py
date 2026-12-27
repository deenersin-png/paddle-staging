#!/usr/bin/env python3
"""Which runs the weekly check compares (see run.sh).

The pick that is current on the check's date - or, in the last week before a
new pick, the new one - comes from the owner's pick sheet (the same sheet
assets/pa-picks.js reads). Each of its depots' runs is checked on the next
weekday, Saturday and Sunday on or after the pick's start (or after today).

  python3 -I jobs.py <site checkout> <work dir>
writes <work>/jobs.json and <work>/season.json (what PaPicks gives the pages).
"""
import csv, datetime, io, json, os, re, sys, urllib.request

SITE, WORK = sys.argv[1], sys.argv[2]
SHEET = 'https://docs.google.com/spreadsheets/d/1C8fuIoS_YOIRdtxBQgQ2o-BbyE1x_wF6DKppZKHEIPQ/export?format=csv&gid=316407380'
MANIFESTS = {'fall2026': 'manifest-fall-2026.json', 'summer2026': 'manifest_summer.json', 'spring2026': 'manifest_fall2026.json'}


def date(s):
    s = (s or '').strip()
    for f in ('%m/%d/%Y', '%m/%d/%y', '%Y-%m-%d'):
        try: return datetime.datetime.strptime(s, f).date()
        except ValueError: pass
    return None


def pick_id(name):
    m = re.search(r'(spring|summer|fall|autumn|winter)\D*(\d{4})', name.lower())
    return (m.group(1) + m.group(2)) if m else re.sub(r'[^a-z0-9]', '', name.lower())


def manifest_of(pid, name):
    if pid in MANIFESTS: return MANIFESTS[pid]
    m = re.search(r'([a-z]+)\D*(\d{4})', name.lower())
    return 'manifest-%s-%s.json' % (m.group(1), m.group(2)) if m else 'manifest-%s.json' % pid


today = datetime.date.today()
picks = []
try:
    raw = urllib.request.urlopen(SHEET, timeout=30).read().decode('utf-8', 'replace')
    for r in csv.reader(io.StringIO(raw)):
        if len(r) >= 2 and date(r[1]):
            picks.append((r[0].strip(), date(r[1]), date(r[2]) if len(r) > 2 else None))
except Exception as e:
    print('pick sheet not read:', e)
# The pick on today + 7 (so a new pick is checked the week it starts), with a
# manifest in the site; else the newest manifest-<season>-<year>.json.
chosen = None
for name, start, end in sorted(picks, key=lambda p: p[1]):
    on = today + datetime.timedelta(days=7)
    if start <= on and (end is None or on <= end) and os.path.exists(os.path.join(SITE, 'data', manifest_of(pick_id(name), name))):
        chosen = (name, start, manifest_of(pick_id(name), name))
if not chosen:
    files = sorted(f for f in os.listdir(os.path.join(SITE, 'data')) if re.fullmatch(r'manifest-[a-z]+-\d{4}\.json', f))
    f = files[-1]
    chosen = (f[9:-5].replace('-', ' ').title(), today, f)
name, start, manifest = chosen
pid = pick_id(name)
first = max(start, today)
# Plain days only: not a holiday on another day's schedule, not an alternate
# (holiday-week) weekday - those run timetables the regular paddles don't.
try:
    cal = json.loads(urllib.request.urlopen('https://deenersin-png.github.io/septa-gtfs/data/calendar-days.json', timeout=30).read())
except Exception as e:
    print('calendar not read:', e); cal = {}
dates = {}
for i in range(35):
    d = first + datetime.timedelta(days=i)
    k = 'saturday' if d.weekday() == 5 else 'sunday' if d.weekday() == 6 else 'weekday'
    e = cal.get(d.isoformat())
    if e and (e.get('day') != k or (k == 'weekday' and '11' in e.get('services', []) and '10' not in e.get('services', []))):
        continue
    dates.setdefault(k, d.isoformat())

season = {'id': pid, 'label': name, 'manifest': manifest, 'start': start.isoformat(), 'startDate': start.isoformat()}
districts = json.load(open(os.path.join(SITE, 'data', manifest)))['districts']
jobs = []
for dist in districts:
    slug = dist['name']
    key = re.sub(r'-(spring|summer|fall|winter)-\d{4}$', '', slug)
    d = os.path.join(SITE, 'data', slug)
    links = {}
    if os.path.exists(os.path.join(d, 'pdfs.csv')):
        for r in csv.DictReader(open(os.path.join(d, 'pdfs.csv'))):
            links[(r['day'].lower(), r['runno'].strip())] = r.get('moblink') or r.get('pclink') or ''
    for day, iso in dates.items():
        f = os.path.join(d, day + '.csv')
        if not os.path.exists(f): continue
        for r in csv.DictReader(open(f)):
            run = (r.get('runno') or '').strip()
            if run:
                jobs.append(dict(depot=key, slug=slug, day=day, date=iso, run=run, pdf=links.get((day, run), '')))
os.makedirs(WORK, exist_ok=True)
json.dump(jobs, open(os.path.join(WORK, 'jobs.json'), 'w'))
json.dump(season, open(os.path.join(WORK, 'season.json'), 'w'))
print('pick', name, manifest, dates, 'runs', len(jobs))
