#!/usr/bin/env python3
"""SEPTA's official paddle decides what the app shows (deen, Dec 30 2026).

The app's run files (data/<depot>-<pick>/<day>.csv) were made from SEPTA's
run lists (runcuts). For every run of the current picks, the alternate paddles
included, this reads the top of the run's page in our copy of SEPTA's paddle
PDF (tools/paddle-pdfs.py) and

  1. puts the paddle's start, finish, pay and piece times into the CSV where
     they differ;
  2. compares SEPTA's run list as it is now with the paddle and writes the runs
     that differ to data/official-differs.json, which the app shows with a "!".

It only changes times, and only when the paddle has the same pieces and no time
moves more than MAX_MOVE minutes. Anything else (a new run, other pieces, a run
SEPTA prints in several versions, too many changes in one file) is left alone
and printed as a warning, for somebody to look at.

Run by .github/workflows/paddle-pdfs.yml after the copies:
  python -I tools/official-paddles.py .  [folder with the runcut PDFs]
Needs pdftotext (poppler-utils) and pdfplumber.
"""
import csv, datetime, importlib.util, io, json, re, subprocess, sys, tempfile, urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '.').resolve()
RUNCUTS = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else None
COPIES = ROOT / 'data' / 'paddle-pdfs'
OUT = ROOT / 'data' / 'official-differs.json'
MAX_MOVE = 20            # minutes
MAX_SHARE = 0.25         # of a file's runs: more is a reading problem or a new schedule
LINK = re.compile(r'^https://www4\.septa\.org/picking/pdf/([\w/-]+)\.pdf#page=(\d+)$')
DAYS = ('weekday', 'saturday', 'sunday', 'alternate')
sys.dont_write_bytecode = True


def tool(name):
    argv, sys.argv = sys.argv, ['x', str(ROOT)]
    try:
        sp = importlib.util.spec_from_file_location(name.replace('-', '_'), Path(__file__).with_name(name + '.py'))
        m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m)
        return m
    finally:
        sys.argv = argv


def warn(msg):
    print('::warning::' + msg)


# ---- clocks ----------------------------------------------------------------
def m12(text):
    """'2023-10-11 09:31 AM' / '09:31 AM' -> minutes on a 12-hour clock."""
    m = re.search(r'(\d{1,2}):(\d\d)', str(text or '').split(' ', 1)[-1] if re.match(r'\d{4}-', str(text or '')) else str(text or ''))
    return int(m[1]) % 12 * 60 + int(m[2]) if m else None


def delta(new, old):
    """Shortest move from old to new on a 12-hour clock."""
    return (new - old + 360) % 720 - 360


def move(text, d):
    """A CSV time moved by d minutes, written as it was (date, zero, AM/PM)."""
    m = re.fullmatch(r'(?:(\d{4}-\d\d-\d\d) )?(\d{1,2}):(\d\d) ([AP]M)', text.strip())
    if not m:
        raise ValueError('time not read: %r' % text)
    t = datetime.datetime.strptime('%s %s:%s %s' % (m[1] or '2023-10-11', m[2], m[3], m[4]), '%Y-%m-%d %I:%M %p') + datetime.timedelta(minutes=d)
    h = t.strftime('%I')
    if len(m[2]) == 1:
        h = str(int(h))
    return (t.strftime('%Y-%m-%d ') if m[1] else '') + h + t.strftime(':%M %p')


def hmm(mins):
    return '%d:%02d' % divmod(mins, 60)


def hmm12(mins):
    return '%d:%02d' % ((mins % 720) // 60 or 12, mins % 60)


# ---- the top of a paddle page ----------------------------------------------
def head(page, pt):
    st = re.search(r'START\s*:\s*(\d{1,4})', page)
    fi = re.search(r'FINISH\s*:\s*(\d{1,4})', page)
    pay = re.search(r'PAY HRS\s*:\s*([\d.]+)', page)
    pieces = pt.parse_version([page])['pieces']
    if not (st and fi and pay and pieces):
        return None
    return {'start': pt.m12(st[1]), 'finish': pt.m12(fi[1]), 'pay': pay[1], 'pieces': [(p[0].split()[-1], p[2], p[4]) for p in pieces]}


def heads(path):
    """first page -> [version, ...] of one paddle PDF."""
    pt = tool('paddle-trips')
    f, ix = COPIES / (path + '.pdf'), COPIES / (path + '.json')
    if not f.exists() or not ix.exists():
        return path, {}
    t = subprocess.run(['pdftotext', '-bbox', str(f), '-'], capture_output=True, text=True, check=True).stdout
    pages = [pt.page_lines(p) for p in t.split('<page ')[1:]]
    out = {}
    for first, (_, n, *_) in json.loads(ix.read_text()).items():
        vs = [head(p, pt) for p in pages[int(first) - 1:int(first) - 1 + n] if pt.PIECE.search(p)]
        out[int(first)] = vs if vs and all(vs) else []
    return path, out


# ---- a CSV row against a paddle --------------------------------------------
def row_pieces(r):
    # 'L1 OWL' is read as 'OWL' off the paddle's piece table
    return [(i, r['r%d' % i].split()[-1], m12(r['pot%d' % i]), m12(r['pit%d' % i])) for i in range(1, 11) if r.get('r%d' % i)]


def compare(r, v):
    """Every time of a CSV row that differs from the paddle: [(field, move)],
    or None when the pieces are not the same. A piece the run list splits at a
    layover (L/A) is one piece on some paddles."""
    left = row_pieces(r)
    if any(p[2] is None or p[3] is None for p in left):
        return None
    out = []
    for field, want in (('start', v['start']), ('finish', v['finish'])):
        have = m12(r[field])
        if have is None:
            return None
        if delta(want, have):
            out.append((field, delta(want, have)))
    # pieces that are the same on both, then the others by the closest start
    todo = list(v['pieces'])
    for q in v['pieces']:
        p = next((p for p in left if p[2] == q[1] and p[3] == q[2] and p[1] == q[0]), None) \
            or next((p for p in left if p[2] == q[1] and p[3] == q[2]), None)
        if p:
            left.remove(p); todo.remove(q)
    todo = sorted(todo, key=lambda q: min([abs(delta(q[1], p[2])) for p in left if p[1] == q[0]] or [999]))   # best fits first
    for rt, s, e in todo:
        # (a route can be written another way: BLVDDIR in the run list)
        mine = sorted([p for p in left if p[1] == rt] or left, key=lambda p: (abs(delta(s, p[2])), abs(delta(e, p[3]))))
        if not mine:
            return None
        cur = mine[0]; left.remove(cur)
        if delta(s, cur[2]):
            out.append(('pot%d' % cur[0], delta(s, cur[2])))
        # over a layover split to the piece that ends with the paddle's piece
        while abs(delta(e, cur[3])) > 0:
            nxt = next((p for p in left if p[0] == cur[0] + 1 and p[1] == cur[1] and r['pitype%d' % cur[0]].upper() in ('L', 'CG')), None)
            if not nxt:
                break
            left.remove(nxt); cur = nxt
        if delta(e, cur[3]):
            out.append(('pit%d' % cur[0], delta(e, cur[3])))
    if left:
        return None
    return out


def same_pay(a, b):
    try:
        return abs(float(a) - float(b)) < 0.05
    except ValueError:
        return False


def best(r, vers):
    """(moves, pay differs, version) for the closest of a run's versions."""
    c = [(compare(r, v), v) for v in vers]
    c = [(m, v) for m, v in c if m is not None]
    if not c:
        return None
    m, v = min(c, key=lambda x: (sum(abs(d) for _, d in x[0]), not same_pay(r['pay'], x[1]['pay'])))
    return m, not same_pay(r['pay'], v['pay']), v


def correct(r, moves, pay):
    """The row with the paddle's times; what is worked out from them too."""
    r = dict(r)
    sched = 0
    for f, d in moves:
        r[f] = move(r[f], d)
        if f == 'start' and re.fullmatch(r'\d{1,2}:\d\d', r['leave']):     # leaving the depot for a street relief
            r['leave'] = hmm12(m12(r['leave']) + d)
        m = re.fullmatch(r'(pot|pit)(\d+)', f)
        if m:
            change = -d if m[1] == 'pot' else d
            sched += change
            i = m[2]
            n = int(r['stimeint' + i]) + change
            r['stimeint' + i], r['stime' + i] = str(n), hmm(n)
            r['sum' + i] = 'RTE: %s SCHD: %s' % (r['r' + i], r['stime' + i])
            r[' sum%s2' % i] = '--> %s: %s > %s: %s' % (r['potype' + i], r['pot' + i], r['pitype' + i], r['pit' + i])
    w = re.fullmatch(r'(\d+):(\d\d)', r['worktime'])
    if w and sched:
        r['worktime'] = hmm(int(w[1]) * 60 + int(w[2]) + sched)
    if r['pullout2'] and moves:
        # the first break: the gap before the piece that starts at pullout2
        for i in range(1, 10):
            if not r.get('r%d' % (i + 1)) or r['pitype%d' % i].upper() in ('L', 'CG'):
                continue
            a = datetime.datetime.strptime(r['pit%d' % i], '%I:%M %p')
            b = datetime.datetime.strptime(r['pot%d' % (i + 1)], '%I:%M %p')
            gap = int((b - a).total_seconds() // 60) % 1440
            if gap:
                r['pullout2'], r['swingdur'], r['swingdursec'] = r['pot%d' % (i + 1)], '%dHrs %dMin' % divmod(gap, 60), str(gap * 60)
                break
    r['pay'] = pay
    return r


# ---- SEPTA's run lists as they are now --------------------------------------
def runcut(path):
    """Rows of the run list that goes with a paddle PDF, in the CSV's format."""
    path = path.replace('/paddles/', '/runcuts/')
    path = re.sub(r'-paddles$', '-runcuts', path)
    try:
        if RUNCUTS:
            data = (RUNCUTS / (path.replace('/', '_') + '.pdf')).read_bytes()
        else:
            data = urllib.request.urlopen('https://www4.septa.org/picking/pdf/' + path + '.pdf', timeout=60).read()
        if not data.startswith(b'%PDF'):
            raise ValueError('not a PDF')
        rc = tool('runcut-to-csv')
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / 'x.pdf'; f.write_bytes(data)
            info, _, runs, _, _ = rc.read_pdf(str(f), rc.Report())
        if info is None:
            raise ValueError('layout not known')
        rows = [rc.build_row(x, info, 'x', 'x', lambda w: None) for x in runs]
        return path, [r for r in rows if r]
    except Exception as e:
        warn('%s not read (%s): its "!" notes stay as they were' % (path, e))
        return path, None


FIELDS = {'start': 'Start', 'finish': 'Finish'}


def described(r, moves, pay):
    """[[what, on the paddle, on the run list], ...]; r is the run list's row."""
    out = []
    for f, d in sorted(moves, key=lambda x: (x[0] != 'start', x[0] == 'finish', x[0][3:], x[0])):
        m = re.fullmatch(r'(pot|pit)(\d+)', f)
        if m:
            t = (r['potype' + m[2]] if m[1] == 'pot' else r['pitype' + m[2]]).upper()
            name = {'O': 'Pull out', 'I': 'Pull in', 'CG': 'Route change', 'L': 'Layover'}.get(t, 'Relief')
        else:
            name = FIELDS[f]
        clean = lambda x: re.sub(r'^(\d{4}-\d\d-\d\d )?0?', '', x)
        line = [name, clean(move(r[f], d)), clean(r[f])]
        if line not in out:           # a route change is one piece's end and the next one's start
            out.append(line)
    if pay:
        out.append(['Pay hrs', pay, r['pay']])
    return out


def main():
    old = json.loads(OUT.read_text()).get('runs', {}) if OUT.exists() else {}
    files, paths = [], set()
    for mf in sorted((ROOT / 'data').glob('manifest-*.json')):
        for d in json.loads(mf.read_text(encoding='utf-8')).get('districts', []):
            folder = ROOT / 'data' / d['name']
            if not (folder / 'pdfs.csv').exists():
                continue
            links = {}
            for r in csv.DictReader((folder / 'pdfs.csv').open(encoding='utf-8-sig', newline='')):
                m = LINK.match((r.get('moblink') or '').strip())
                if m:
                    links[(r['day'].lower(), r['runno'].strip())] = (m[1], int(m[2]))
            for day in DAYS:
                if (folder / (day + '.csv')).exists():
                    files.append((d['name'], day, folder / (day + '.csv'), links))
                    paths |= {p for (dd, _), (p, _) in links.items() if dd == day}
    paths = sorted(paths)
    with ProcessPoolExecutor() as ex:
        tops = dict(ex.map(heads, paths))
        lists = dict(ex.map(runcut, paths))

    # data/official-hold.json {"<folder>|<day>|<run>": "<date>"}: a run whose new
    # paddle starts later keeps its times until that date.
    hold = ROOT / 'data' / 'official-hold.json'
    hold = json.loads(hold.read_text()) if hold.exists() else {}
    today = datetime.datetime.now(ZoneInfo('America/New_York')).date().isoformat()

    runs, fixed, checked = {}, 0, 0
    for slug, day, f, links in files:
        raw = f.read_bytes().decode('utf-8')
        text = raw.lstrip('\ufeff')
        rd = csv.reader(io.StringIO(text, newline=''))
        header = next(rd)
        lines = [dict(zip(header, x)) for x in rd if x]
        count = {}
        for r in lines:
            count[r['runno']] = count.get(r['runno'], 0) + 1
        changes = {}
        for i, r in enumerate(lines):
            no = r['runno'].strip()
            link = links.get((day, no))
            vers = tops.get(link[0], {}).get(link[1], []) if link else []
            if not vers:
                continue
            checked += 1
            b = best(r, vers)
            if b is None or any(abs(d) > MAX_MOVE for _, d in b[0]):
                warn('%s %s run %s: other pieces or times on SEPTA\'s paddle, check by hand' % (slug, day, no))
                continue
            moves, payoff, v = b
            if not moves and not payoff:
                continue
            if today < hold.get('%s|%s|%s' % (slug, day, no), ''):
                print('%s %s run %s: new paddle from %s, waiting' % (slug, day, no, hold['%s|%s|%s' % (slug, day, no)]))
                continue
            if count[r['runno']] > 1:
                warn('%s %s run %s (several versions): differs from SEPTA\'s paddle, check by hand' % (slug, day, no))
                continue
            new = correct(r, moves, v['pay'] if payoff else r['pay'])
            if any(new['r%d' % k] and int(new['stimeint%d' % k] or 0) < 0 for k in range(1, 11)):
                warn('%s %s run %s: the paddle\'s times do not fit, check by hand' % (slug, day, no))
                continue
            changes[i] = new
            print('%s %s run %s: paddle says %s' % (slug, day, no, ', '.join('%s %+d min' % m for m in moves) + (' pay %s (was %s)' % (v['pay'], r['pay']) if payoff else '')))
        if len(changes) > max(5, MAX_SHARE * len(lines)):
            warn('%s %s: %d of %d runs differ from SEPTA\'s paddles, nothing changed - check by hand' % (slug, day, len(changes), len(lines)))
        elif changes:
            fixed += len(changes)
            # Only the corrected lines are rewritten: the rest of the file stays as it is.
            nl = '\r\n' if '\r\n' in text else '\n'
            src = text.split(nl)
            if len([x for x in src if x.strip()]) != len(lines) + 1:
                warn('%s %s: lines not as expected, nothing changed' % (slug, day)); continue
            at = [k for k, x in enumerate(src) if x.strip()][1:]
            for i, r in changes.items():
                buf = io.StringIO(); csv.writer(buf, lineterminator='').writerow([r[h] for h in header[:-1]] + [''] if header[-1] == '' else [r[h] for h in header])
                src[at[i]] = buf.getvalue()
            f.write_bytes((raw[:len(raw) - len(text)] + nl.join(src)).encode('utf-8'))

        # the run list
        path = next((p for (dd, _), (p, _) in links.items() if dd == day), None)
        rows = lists.get(re.sub(r'-paddles$', '-runcuts', path.replace('/paddles/', '/runcuts/'))) if path else None
        if rows is None:
            runs.update({k: x for k, x in old.items() if k.startswith(slug + '|' + day + '|')})
            continue
        for r in rows:
            no = r['runno'].strip()
            link = links.get((day, no))
            vers = tops.get(link[0], {}).get(link[1], []) if link else []
            b = best(r, vers) if vers else None
            if b is None or any(abs(d) > 60 for _, d in b[0]):
                if vers:
                    print('%s %s run %s: run list and paddle have other pieces' % (slug, day, no))
                continue
            if b[0] or b[1]:
                runs['%s|%s|%s' % (slug, day, no)] = described(r, b[0], b[2]['pay'] if b[1] else '')
    # Dated only when something changed, so the workflow commits nothing on a quiet day.
    if runs != old or not OUT.exists():
        note = ("Runs whose SEPTA run list (runcut) says something else than SEPTA's official paddle. The app shows the paddle's times and a \"!\" "
                "with this. Key: <depot folder in data/>|<day>|<run>; value: [what, on the paddle, on the run list]. Written by tools/official-paddles.py.")
        OUT.write_text(json.dumps({'note': note, 'since': datetime.date.today().isoformat(), 'runs': dict(sorted(runs.items()))}, indent=1) + '\n')
    print('%d runs checked, %d corrected, %d differ from the run list' % (checked, fixed, len(runs)))


if __name__ == '__main__':
    main()
