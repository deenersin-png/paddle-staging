// Make the pages a swap offer is shared with on Facebook (offer/).
//
//   node tools/swap-share-pages.mjs https://deenersin-png.github.io/paddle-staging/
//
// The address is the site's own: Facebook needs a full one for the picture. On
// the live repo it is https://deenersin-png.github.io/septa-scheduler/, which
// mirror.yml turns into paddleapp.github.io. .github/workflows/swap-pages.yml
// runs this when a paddle CSV changes.
//
// Two kinds, described in assets/pa-swap-share.js: one page per run and weekday
// for the pick in data/manifest.json, read exactly as the app reads it, and one
// per day (FIRST_PAGE to LAST_PAGE there). The pictures are not made here.
//
// There is no og:url on purpose: Facebook would share that address instead of
// the one with the offer's id in it.

import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = process.argv[2] || '';
if (!/^https:\/\/\S+\/$/.test(SITE)) { console.error('Give the site address, ending in /'); process.exit(1); }
const ROOT = new URL('../', import.meta.url);

// The app's own schedule code, reading data/ from this folder.
globalThis.PA_SITE = SITE;
const webFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith(SITE)) return webFetch(url, opts);
  try { return new Response(readFileSync(new URL(String(url).slice(SITE.length), ROOT))); }
  catch (_) { return new Response('', { status: 404 }); }
};
const S = await import('../assets/pa-schedule.js');
const { runCard } = await import('../assets/pa-swap.js');
const H = await import('../assets/pa-swap-share.js');

const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const page = (title, desc, pic, up) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="googlebot" content="noindex">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Paddle App">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${SITE}offer/${pic}.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<script>
var o = new URLSearchParams(location.search).get('o');
location.replace('${up}swap.html' + (o ? '?offer=' + encodeURIComponent(o) : ''));
</script>
</head>
<body style="font:18px/1.5 sans-serif;padding:24px">
<p>${esc(title)}</p>
<p><a href="${up}swap.html">Open the Swap Board</a></p>
</body>
</html>
`;
const OUT = new URL('offer/', ROOT);
mkdirSync(OUT, { recursive: true });
const write = (name, html) => writeFileSync(new URL(name, OUT), html);
const pic = d => S.DAY_SHORT[S.dowOf(d)].toLowerCase();

// ---- one page per day
const DAY_DESC = 'See the run and its hours on the Paddle App swap board. Unofficial: the dispatcher approves every swap.';
write('any.html', page('Looking for a swap. Check details here.', DAY_DESC, 'any', '../'));
for (let d = H.FIRST_PAGE; d <= H.LAST_PAGE; d = S.addDays(d, 1)) {
  write(d + '.html', page(H.shareLine(d) + ' Check details here.', DAY_DESC, pic(d), '../'));
}

// ---- one page per run and weekday
// The paddles each weekday can run, with one date for each: the usual ones,
// and from the calendar the holidays and alternate weekdays still to come.
const today = S.todayIso(), kinds = new Map();
const add = (d, dayType) => { const k = S.dowOf(d) + dayType; if (!kinds.has(k)) kinds.set(k, { d, dayType }); };
for (let i = 0; i < 7; i++) { const d = S.addDays(today, i); add(d, S.dayTypeFor(d, {})); }
const [holidays, calendar] = await Promise.all([S.loadCalendarOverrides(), S.loadCalendarDays()]);
// An unread calendar would quietly delete the holidays' pages.
if (!Object.keys(holidays).length || !Object.keys(calendar || {}).length) { console.error('Could not read the calendar in septa-gtfs'); process.exit(1); }
Object.keys(holidays).filter(d => d >= today).sort().forEach(d => add(d, S.dayTypeFor(d, holidays)));
for (const d of Object.keys(calendar).filter(x => x >= today).sort()) if (await S.isAlternateWeekday(d)) add(d, 'alternate');

for (const e of readdirSync(OUT, { withFileTypes: true })) if (e.isDirectory()) rmSync(new URL(e.name, OUT), { recursive: true });
const { districts } = JSON.parse(readFileSync(new URL('data/manifest.json', ROOT)));
let n = 0;
for (const { name: slug, label } of districts) {
  mkdirSync(new URL(slug + '/', OUT));
  const desc = label + '. Tap to see the date and what the driver wants for it. Unofficial: the dispatcher approves every swap.';
  for (const { d, dayType } of kinds.values()) {
    for (const row of (await S.loadPaddle(slug, dayType, d)).values()) {
      const card = runCard(S.normalizeRun(row, dayType), d), line = card && H.runLine(card);
      if (!line) continue;
      write(H.runPage(slug, card), page(line + '.', desc, 'run-' + pic(d), '../../'));
      n++;
    }
  }
}
console.log(n + ' run pages; ' + [...kinds.values()].map(k => S.DAY_SHORT[S.dowOf(k.d)] + ' ' + k.dayType).join(', ') + ' -> ' + fileURLToPath(OUT));
