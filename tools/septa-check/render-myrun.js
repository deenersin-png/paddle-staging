// Renders print-paddle.html?layout=tight for each job, writes what the page shows.
const { chromium } = require('playwright');
const fs = require('fs');
// WORK: folder with jobs.json and the outputs; PORT: the site checkout served on localhost.
const WORK = process.env.WORK || '/tmp/septa-check';
const PORT = process.env.PORT || '8765';
const SEASON = JSON.parse(fs.readFileSync(WORK + '/season.json'));
const jobs = JSON.parse(fs.readFileSync(WORK + '/jobs.json'));
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const todo = jobs.filter(j => !only || only.test(j.depot));
const out = fs.createWriteStream(WORK + '/myrun-' + (process.argv[3] || 'all') + '.jsonl');
const done = new Set();
const cache = new Map();
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.addInitScript(season => {
    globalThis.PaPicks = { load: async () => [season], forDate: () => season, current: () => season, reset() {} };
  }, SEASON);
  await ctx.route('**/*', async r => {
    let u = r.request().url();
    if (u.startsWith('http://localhost')) { if (/paddle-pdfs\/.*\.pdf$/.test(u) || u.includes('/pdfjs/')) return r.abort(); return r.continue(); }
    if (!/github/.test(u)) return r.abort();
    u = u.replace('https://deenersin-png.github.io/septa-gtfs/', 'https://raw.githubusercontent.com/deenersin-png/septa-gtfs/main/');
    if (!cache.has(u)) cache.set(u, (async () => { const res = await r.fetch({ url: u }); return { status: res.status(), body: await res.body(), headers: { 'content-type': res.headers()['content-type'] || 'application/octet-stream', 'access-control-allow-origin': '*' } }; })());
    try { const c = await cache.get(u); r.fulfill(c); } catch (e) { cache.delete(u); r.abort(); }
  });
  const pg = await ctx.newPage();
  await pg.goto(`http://localhost:${PORT}/print-paddle.html`, { waitUntil: 'domcontentloaded' });
  const seen = new Set(); const list = todo.filter(j => { const k = j.depot + '|' + j.day + '|' + j.run; if (seen.has(k)) return false; seen.add(k); return true; });
  console.log('runs', list.length);
  for (let i = 0; i < list.length; i += 40) {
    const chunk = list.slice(i, i + 40);
    const res = await pg.evaluate(async chunk => {
      const S = await import('/assets/pa-schedule.js');
      return Promise.all(chunk.map(async j => {
        try {
          const run = await S.getRun(j.slug, j.day, j.run, j.date);
          if (!run) return { ...j, err: 'no run' };
          const pieces = [];
          for (const p of run.pieces) {
            let t = [];
            try { t = await S.pieceTrips(p, j.day); } catch (e) { t = []; }
            pieces.push({ block: String(p.block), a: p.startMin, b: p.endMin, label: p.routeLabel, trips: t.map(x => [x.s, x.septa ? 1 : 0, x.route, String(x.dir)]) });
          }
          return { ...j, pieces };
        } catch (e) { return { ...j, err: String(e) }; }
      }));
    }, chunk);
    for (const r of res) out.write(JSON.stringify(r) + '\n');
    console.log(i + chunk.length, new Date().toISOString());
  }
  await b.close();
})();
