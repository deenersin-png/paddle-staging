#!/usr/bin/env python3
"""Every run's trips as SEPTA's own paddle prints them, for the printed paddle.

The printed paddle (print-paddle.html) shows SEPTA's stop columns and times,
so it matches the official paddle exactly; the public schedule only adds the
leader and follower. For every copy data/paddle-pdfs/<path>.pdf with its
index <path>.json (tools/paddle-pdfs.py) this writes <path>-trips.json:

  {"7": [version, ...]}          first page of a run -> its versions
  version = {"pieces": [[route, from, at, to, at], ...],   times 0-719 (12 h)
             "secs": [{"b": block, "cols": [name, ...],
                       "rows": [{"d": 0 | 1, "t": [[col, min, mark], ...], "o": 1?}]}]}

d 0 is a ">>" row (read left to right), 1 a "<<" row (right to left). t is
in column order; min is on a 12-hour clock as SEPTA prints it (the page
places it on the day from the piece's own times). mark is "L" (meal or
layover), "R" (relief point) or "". o marks a row SEPTA prints for the block
past a street relief: the other operator's trip.

A run printed more than once has one version per page that carries its own
piece table. SEPTA marks the second one, and the version then has
  "on": "Fri"      "FRIDAY ONLY": that weekday; the unmarked one is the others'
        "surface"  "SURFACE OPERATIONS ONLY": trolleys not going to 13th St
  "p": 3           its page, counted from the run's first

Run by .github/workflows/paddle-pdfs.yml after the copies:
  python -I tools/paddle-trips.py .
"""
import json, re, subprocess, sys
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
PIECE = re.compile(r'([0-9A-Z][\w-]*)\s+([A-Z]{1,3})\s*/\s*([A-Z]{1,3})\s+(\d{1,4})\s+([A-Z]{1,3})\s*/\s*([A-Z]{1,3})\s+(\d{1,4})\s+\d+:\d\d')
ROW = re.compile(r'^(\d{3,5})\s')
TOK = re.compile(r'\(\s*(\d{1,4})\)|(#?)(\d{1,4})([A-Z]?)')
RELIEF = re.compile(r'(?:(ARRIVE|LEAVE):\s*\d+\s+)?RELIEF:\s*(\d{1,4})')
ONLY = re.compile(r'^\s*(?:PULLOUT|PULLIN|RELIEF|LEAVE|ARRIVE)\b.*\b(?:(MON|TUE|WED|THU|FRI)[A-Z]*|(SURFACE) OPERATIONS) ONLY\b', re.M)
RULE = re.compile(r'^\s*(-{10}|={10})')


def m12(s):
    v = int(s); h, m = divmod(v, 100)
    return (h % 12) * 60 + m


def columns(hdr, xs):
    """Columns where the times stand, each named by the header words over it,
    top line first. The page text is rebuilt on SEPTA's own fixed-width grid
    (page_lines), so a time's last digit sits 4 characters right of where its
    column's heading starts (times are right-aligned in 4-wide columns)."""
    xs = sorted(xs)
    cols = []
    for x in xs:
        if cols and x - cols[-1][-1] <= 1: cols[-1].append(x)
        else: cols.append([x])
    centres = [sum(c) / len(c) for c in cols]
    # Column starts: where header words start, on any header line. A word that
    # starts inside the previous column (as "AT" in "SB AT") continues it; a
    # word printed into the next column with no space ("CrksidCasin") is cut
    # where that column starts.
    words = [(m.start(), m.group()) for h in hdr for m in re.finditer(r'\S+', h) if m.group() not in ('BLK', 'NO.')]
    # (times also mark where their column starts: 4 left of the last digit)
    tstarts = {round(c) - 4 for c in centres}
    starts = []
    for x in sorted({x for x, _ in words} | tstarts):
        if not starts or x - starts[-1] >= 5: starts.append(x)
        elif x in tstarts and starts[-1] not in tstarts: starts[-1] = x
    anchors = [[x + 4, x, []] for x in starts]
    for h in hdr:
        for m in re.finditer(r'\S+', h):
            if m.group() in ('BLK', 'NO.') or not anchors:
                continue
            x, w = m.start(), m.group()
            while w:
                left = [a for a in anchors if a[1] <= x] or anchors[:1]
                cur = left[-1]; nxt = next((a[1] for a in anchors if a[1] > x), None)
                cut = len(w) if nxt is None or x + len(w) <= nxt else max(1, nxt - x)
                cur[2].append(w[:cut]); w = w[cut:]; x += cut
    n, k = len(centres), len(anchors)
    if n == k and all(abs(c - a[0]) <= 1.5 for c, a in zip(centres, anchors)):
        return centres, [' '.join(a[2]) for a in anchors]
    # order-keeping match of time columns to header columns (fewest total shift)
    INF = float('inf')
    SKIP = 30         # a time column with no header word of its own
    D = [[0.0] * (k + 1) for _ in range(n + 1)]
    for i in range(1, n + 1): D[i][0] = D[i - 1][0] + SKIP
    for i in range(1, n + 1):
        for j in range(1, k + 1):
            D[i][j] = min(D[i][j - 1], D[i - 1][j] + SKIP, D[i - 1][j - 1] + abs(centres[i - 1] - anchors[j - 1][0]))
    names = [''] * n; i, j = n, k
    while i > 0:
        if j > 0 and D[i][j] == D[i][j - 1]: j -= 1
        elif j > 0 and D[i][j] == D[i - 1][j - 1] + abs(centres[i - 1] - anchors[j - 1][0]): names[i - 1] = ' '.join(anchors[j - 1][2]); i -= 1; j -= 1
        else: i -= 1
    return centres, names


def parse_version(pages):
    pieces, secs = [], []
    for p in pages:
        lines = p.split('\n')
        for line in lines:
            if line.count('|') >= 3:
                for seg in line.split('|')[1:3]:
                    for pm in PIECE.finditer(seg):
                        rt, pot, _, po, _, pit, pi = pm.groups()
                        pieces.append([rt, pot, m12(po), pit, m12(pi)])
        cur = None; sec_rows = []; leave = None
        for i, line in enumerate(lines):
            if RULE.match(line):
                sec_rows = []; leave = None; cur = None
                continue
            if line.startswith('BLK') and i + 1 < len(lines) and lines[i + 1].startswith('NO.'):
                j = i
                while j - 1 >= 0 and lines[j - 1].strip() and not re.match(r'\s*(PULLOUT|PULLIN|RELIEF|LEAVE|ARRIVE)\b', lines[j - 1]) and not RULE.match(lines[j - 1]) \
                        and not ROW.match(lines[j - 1]) and not re.fullmatch(r'\s*(\([^)]*\)\s*)+', lines[j - 1]):
                    j -= 1
                cur = {'hdr': lines[j:i + 2], 'xs': [], 'rows': []}
                secs.append(cur)
                continue
            rl = RELIEF.search(line)
            if rl:
                y = m12(rl.group(2)); kind = rl.group(1) or ('LEAVE' if not sec_rows else 'ARRIVE')
                if not sec_rows:
                    leave = y
                else:
                    us, prev = [], None
                    for r in sec_rows:
                        u = r['dep']
                        while prev is not None and u < prev: u += 720
                        us.append(u); prev = u
                    ref = us[-1] if kind == 'ARRIVE' else us[0]
                    yu = min((y + 720 * k for k in range(-2, 4)), key=lambda v: abs(v - ref))
                    for r, u in zip(sec_rows, us):
                        if (kind == 'ARRIVE' and u >= yu) or (kind == 'LEAVE' and u < yu): r['o'] = 1
                continue
            m = ROW.match(line)
            if cur is None or not m or re.search(r'[a-z]', line):
                continue
            back = line.rstrip().endswith('<<')
            body = line[:len(line.rstrip()) - 2] if back else line
            ts = []
            for t in TOK.finditer(body, m.end()):
                if t.group(1):
                    v, mark, x = m12(t.group(1)), 'R', t.end(1)
                else:
                    v, mark, x = m12(t.group(3)), ('R' if t.group(2) else t.group(4) or ''), t.end(3)
                ts.append([x, v, mark])
            if not ts:
                continue
            cur['xs'].extend(x for x, _, _ in ts)
            row = {'b': m.group(1), 'd': 1 if back else 0, 't': ts, 'dep': ts[-1][1] if back else ts[0][1]}
            if leave is not None:
                gap = (leave - row['dep']) % 720
                if (not sec_rows or sec_rows[-1].get('o')) and 0 < gap < 360: row['o'] = 1
            cur['rows'].append(row); sec_rows.append(row)
    for s in secs:
        if not s['rows']:
            continue
        centres, s['names'] = columns(s['hdr'], s['xs'])
        for r in s['rows']:
            r['t'] = [[min(range(len(centres)), key=lambda k: abs(centres[k] - x)), v, mk] for x, v, mk in r['t']]
    out = []
    for s in secs:
        if not s['rows']:
            continue
        rows = [{k: v for k, v in r.items() if k in ('d', 't', 'o')} for r in s['rows']]
        out.append({'b': s['rows'][0]['b'], 'cols': s['names'], 'rows': rows})
    return {'pieces': pieces, 'secs': out}


WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)</word>')


def page_lines(html):
    """One page's text with every word at its own place on SEPTA's fixed-width
    grid. pdftotext -layout squeezes spaces, which shifts times off their
    columns; the word boxes keep them exact."""
    ws = [(float(a), float(b), float(c), w.replace('&gt;', '>').replace('&lt;', '<').replace('&amp;', '&').replace('&quot;', '"').replace('&apos;', "'"))
          for a, b, c, w in WORD.findall(html)]
    if not ws:
        return ''
    widths = sorted((c - a) / len(w) for a, _, c, w in ws if len(w) >= 3)
    cw = widths[len(widths) // 2] if widths else 5.4
    x0 = min(a for a, _, _, _ in ws)
    rows = {}
    for a, b, _, w in ws:
        y = next((k for k in rows if abs(k - b) < 2), b)
        rows.setdefault(y, []).append((round((a - x0) / cw), w))
    out = []
    for y in sorted(rows):
        line = ''
        for col, w in sorted(rows[y]):
            if len(line) > col: col = len(line) + 1 if line else col
            line += ' ' * (col - len(line)) + w
        out.append(line)
    return '\n'.join(out)


def one(pdf, index):
    t = subprocess.run(['pdftotext', '-bbox', str(pdf), '-'], capture_output=True, text=True).stdout
    pages = [page_lines(p) for p in t.split('<page ')[1:]]
    res = {}
    for first, (runno, n, *_) in index.items():
        pg = pages[int(first) - 1:int(first) - 1 + n]
        vers = []
        for p in pg:
            if PIECE.search(p) or not vers: vers.append([p])
            else: vers[-1].append(p)
        res[first] = [parse_version(v) for v in vers]
        if len(vers) > 1:
            at = 0
            for v, d in zip(vers, res[first]):
                m = ONLY.search('\n'.join(v))
                if m: d['on'] = m.group(1).title() if m.group(1) else 'surface'
                if at: d['p'] = at
                at += len(v)
            if sum('on' not in d for d in res[first]) != 1:
                print(f'::warning::{pdf.name} run {runno}: {len(vers)} versions, days not marked as expected')
    return res


def main():
    n = 0
    for ix in sorted((ROOT / 'data' / 'paddle-pdfs').rglob('*.json')):
        if ix.name.endswith('-trips.json'):
            continue
        pdf = ix.with_suffix('.pdf')
        if not pdf.exists():
            continue
        out = ix.with_name(ix.stem + '-trips.json')
        data = one(pdf, json.loads(ix.read_text(encoding='utf-8')))
        out.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8')
        n += 1
    # trips files whose PDF went away
    for f in (ROOT / 'data' / 'paddle-pdfs').rglob('*-trips.json'):
        if not f.with_name(f.name[:-len('-trips.json')] + '.pdf').exists():
            f.unlink()
    print('trips files:', n)


if __name__ == '__main__':
    main()
