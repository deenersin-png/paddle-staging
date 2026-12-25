#!/usr/bin/env python3
"""Make offer/<date>.html, the pages a swap offer is shared with on Facebook.

    python3 tools/swap-share-pages.py https://deenersin-png.github.io/paddle-staging/

The address is the site's own: Facebook needs a full one for the picture. On
the live repo use https://deenersin-png.github.io/septa-scheduler/ (mirror.yml
turns it into paddleapp.github.io). The days are FIRST_PAGE to LAST_PAGE in
assets/pa-swap-share.js; to add more, change LAST_PAGE and run this again.
The pictures, offer/sun.png to sat.png and any.png, are not made here.

There is no og:url on purpose: Facebook would share that address instead of
the one with the offer's id in it.
"""
import datetime as dt
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'offer'

PAGE = '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta name="googlebot" content="noindex">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Paddle App">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="{site}offer/{pic}.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{alt}">
<meta name="twitter:card" content="summary_large_image">
<script>
var o = new URLSearchParams(location.search).get('o');
location.replace('../swap.html' + (o ? '?offer=' + encodeURIComponent(o) : ''));
</script>
</head>
<body style="font:18px/1.5 sans-serif;padding:24px">
<p>{title}</p>
<p><a href="../swap.html">Open the Swap Board</a></p>
</body>
</html>
'''
DESC = 'See the run and its hours on the Paddle App swap board. Unofficial: the dispatcher approves every swap.'


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r'https://\S+/', sys.argv[1]):
        sys.exit(__doc__)
    site = sys.argv[1]
    js = (ROOT / 'assets/pa-swap-share.js').read_text()
    first, last = (dt.date.fromisoformat(re.search(n + r" = '([\d-]+)'", js).group(1)) for n in ('FIRST_PAGE', 'LAST_PAGE'))
    OUT.mkdir(exist_ok=True)

    def write(name, day, pic):
        line = 'Looking for a swap' + (' on ' + day if day else '')
        (OUT / (name + '.html')).write_text(PAGE.format(title=line + '. Check details here.', desc=DESC, alt=line, site=site, pic=pic))

    write('any', '', 'any')
    d = first
    while d <= last:
        write(d.isoformat(), f'{d:%a}, {d:%b} {d.day}', f'{d:%a}'.lower())
        d += dt.timedelta(1)


main()
