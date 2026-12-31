#!/usr/bin/env python3
"""Copies of SEPTA's paddle PDFs, so the app can show and print ONE run.

A browser may show a PDF from septa.org but not read it, so cutting one run's
pages out of the file needs a copy on our own site. For every PDF linked from
the current picks' data/<district>/pdfs.csv this writes, under data/paddle-pdfs/:

  <path>.pdf    SEPTA's file, unchanged
  <path>.json   {"7": ["54", 2], ...}   first page -> [run number, pages], and
                a list of the blank pages among them, if any: ["4", 4, [1]]

where <path> is the link without https://www4.septa.org/picking/pdf/.

A run is listed only when that page of the PDF really says "Run #: 54" and
"Page: 1 of 2". Anything else (SEPTA replaced the file and the pages moved) is
printed and left out, and paddle.html then shows SEPTA's whole file.

Copies no link uses any more are removed. If a download fails the old copy
stays. Needs pdftotext (poppler-utils).

Run by .github/workflows/paddle-pdfs.yml:  python -I tools/paddle-pdfs.py .
"""
import csv, json, re, subprocess, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = ROOT / 'data' / 'paddle-pdfs'
LINK = re.compile(r'^https://www4\.septa\.org/picking/pdf/([\w/-]+)\.pdf#page=(\d+)$')


def wanted():
    """path -> {page: run}, from the manifests of the current pick and later."""
    # data/manifest-<pick>.json and data/manifest-alternate-<pick>.json; the
    # older picks' files are named manifest_*.json and are not copied.
    out = {}
    for mf in sorted((ROOT / 'data').glob('manifest-*.json')):
        for d in json.loads(mf.read_text(encoding='utf-8')).get('districts', []):
            f = ROOT / 'data' / d['name'] / 'pdfs.csv'
            if not f.exists():
                continue
            for r in csv.DictReader(f.open(encoding='utf-8-sig', newline='')):
                m = LINK.match((r.get('moblink') or '').strip())
                if m and (r.get('runno') or '').strip():
                    out.setdefault(m[1], {})[int(m[2])] = r['runno'].strip()
    return out


def fetch(path):
    url = 'https://www4.septa.org/picking/pdf/' + path + '.pdf'
    f = OUT / (path + '.pdf')
    try:
        with urllib.request.urlopen(url, timeout=60) as res:
            data = res.read()
        if not data.startswith(b'%PDF'):
            raise ValueError('not a PDF')
    except Exception as e:
        print(f'::warning::{path}.pdf not downloaded ({e})' + (', old copy kept' if f.exists() else ''))
        return f if f.exists() else None
    if not f.exists() or f.read_bytes() != data:
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)
        print('updated', path)
    return f


def span(pages, first, count, run):
    """[run, pages, [blank ones]]. SEPTA sometimes leaves a blank page inside a
    run ("1 of 4", blank, "2 of 4"...), so the run ends at its "4 of 4"."""
    for n in range(count, count + 6):
        t = pages[first + n - 2] if first + n - 2 < len(pages) else ''
        no = re.search(r'Run\s*#\s*:\s*(\w+)', t)
        if no and no[1].lstrip('0') == run.lstrip('0') and re.search(rf'Page\s*:\s*{count}\s+of\s+{count}\b', t):
            blank = [i for i in range(n) if not pages[first - 1 + i].strip()]
            return [run, n, blank] if blank else [run, n]
    return [run, count]


def index(f, runs):
    text = subprocess.run(['pdftotext', '-layout', str(f), '-'], capture_output=True, check=True)
    pages = text.stdout.decode('utf-8', 'replace').split('\f')
    out, bad = {}, []
    for p, run in sorted(runs.items()):
        t = pages[p - 1] if p <= len(pages) else ''
        no = re.search(r'Run\s*#\s*:\s*(\w+)', t)
        of = re.search(r'Page\s*:\s*1\s+of\s+(\d+)', t)
        if no and of and no[1].lstrip('0') == run.lstrip('0'):
            out[str(p)] = span(pages, p, int(of[1]), run)
        else:
            bad.append(f'{run} (page {p})')
    return out, bad


def main():
    want = wanted()
    if not want:
        sys.exit('No paddle PDF links found.')
    with ThreadPoolExecutor(6) as ex:
        files = dict(zip(want, ex.map(fetch, want)))
    for path, f in files.items():
        if not f:
            continue
        idx, bad = index(f, want[path])
        f.with_suffix('.json').write_text(json.dumps(idx, separators=(',', ':')) + '\n')
        if bad:
            print(f'::warning::{path}: {len(bad)} of {len(want[path])} links are not at their run: ' + ', '.join(bad[:8]))
    keep = {OUT / (p + e) for p in want for e in ('.pdf', '.json')}
    for f in OUT.rglob('*'):
        if f.is_file() and f not in keep:
            f.unlink()
            print('removed', f.relative_to(OUT))
    print(len(want), 'files')


main()
