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
const out = fs.createWriteStream(WORK + '/page-' + (process.argv[3] || 'all') + '.jsonl', { flags: 'a' });
const done = new Set();
try { for (const l of fs.readFileSync(WORK + '/page-' + (process.argv[3] || 'all') + '.jsonl', 'utf8').split('\n')) if (l) { const o = JSON.parse(l); done.add(o.depot + '|' + o.day + '|' + o.run); } } catch (_) {}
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
  const queue = todo.filter(j => !done.has(j.depot + '|' + j.day + '|' + j.run));
  console.log('todo', queue.length);
  let n = 0;
  const worker = async () => {
    const pg = await ctx.newPage();
    while (queue.length) {
      const j = queue.shift();
      let res;
      try {
        await pg.goto(`http://localhost:${PORT}/print-paddle.html?depot=${j.depot}&run=${encodeURIComponent(j.run)}&date=${j.date}&day=${j.day}&layout=tight`, { waitUntil: 'domcontentloaded' });
        await pg.waitForSelector('.cp-piece, .msg.err, form.pick', { timeout: 90000, state: 'attached' }); // hidden runs (NOT_VERIFIED) are in the page, just not shown
        await pg.waitForTimeout(100);
        res = await pg.evaluate(() => ({
          hidden: document.body.classList.contains('hide-ours'),
          err: (document.querySelector('.msg.err, form.pick .msg, .msg') || {}).textContent || '',
          top: (document.querySelector('.cp-top') || {}).textContent || '',
          pieces: [...document.querySelectorAll('.cp-piece')].map(p => ({
            h: p.querySelector('.cp-h').textContent,
            rows: [...p.querySelectorAll('tbody tr')].map(tr => ({ rn: (tr.querySelector('td.rn') || {}).textContent || '', times: [...tr.querySelectorAll('td.t:not(.x)')].map(td => td.textContent.trim()).filter(Boolean) }))
          }))
        }));
      } catch (e) { res = { err: 'harness: ' + e.message.split('\n')[0] }; }
      out.write(JSON.stringify({ ...j, ...res }) + '\n');
      if (++n % 50 === 0) console.log(n, new Date().toISOString());
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await b.close();
})();
