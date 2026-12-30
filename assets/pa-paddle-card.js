// ==========================================================================
// Paddles scorecard (the run card of index.html) + its sort choices, for
// pages that show the same card outside Paddles: overtime.html.
// Copied from index.html's render() / miles code (2026-12-17) - keep the
// two in step when the Paddles card changes. Styles: pa-paddle-card.css.
// Needs pa-tags.js (window.PaTags).
//
//   paddleCardHtml(run, { miles, paddleUrl, printUrl, fit, why })  the card's HTML
//       paddleUrl = SEPTA's PDF (the PADDLE button); printUrl = our printable
//       paddle, print-paddle.html (the run tag; without it the tag opens the PDF)
//       fit = the run's rank and match (PaPrefs.rank): shows the rank and colors the
//       PADDLE button; why = what the rank button carries in data-why
//       differs = the texts of the "!" lines (runDiffers in pa-schedule.js)
//       run = a paddle CSV row (runno, r1, b1, pot1 ...) with .day set
//       ('Weekday' / 'Saturday' / 'Sunday'); miles = data/<depot>/miles.json
//   SORTS                                       [[value, label]] for the dropdown
//   defaultTie(sortValue)                       the sort for runs the first one leaves equal
//   compareRuns(sortValue, miles)               (a, b) => n, Paddles' order
// ==========================================================================

const esc = s => window.PaTags.esc(s);

export const SORTS = [
  ['run-asc', 'Run'],
  ['pay-desc', 'Pay (Highest)'],
  ['pay-asc', 'Pay (Lowest)'],
  ['start-asc', 'Earliest Start'],
  ['start-desc', 'Latest Start'],
  ['finish-asc', 'Earliest Finish'],
  ['finish-desc', 'Latest Finish'],
  ['swing-desc', 'Swing (Longest)'],
  ['ppm-desc', 'Highest Pay per Mile'],
  ['ppm-asc', 'Lowest Pay per Mile'],
  ['drv-asc', 'Less Driving'],
  ['lay-desc', 'Most Layover'],
  ['rat-desc', 'Highest Layover % of Service'],
];
// Runs a sort leaves equal go by the earliest start (by the highest pay when
// the sort itself is by start). Same rule as tieSort() in index.html.
export const defaultTie = sort => String(sort).startsWith('start') ? 'pay-desc' : 'start-asc';

// "2026-09-01 11:54 PM" -> Date (night runs that start the evening before sort first).
function parseFullDateTime(s) {
  if (!s) return new Date(0);
  try {
    const parts = s.split(' ');
    const [year, month, day] = parts[0].split('-').map(Number);
    const [hours, minutes] = parts[1].split(':').map(Number);
    let hour = hours;
    if (parts[2] === 'AM' && hours === 12) hour = 0;
    if (parts[2] === 'PM' && hours !== 12) hour += 12;
    return new Date(year, month - 1, day, hour, minutes);
  } catch (e) { return new Date(0); }
}
// "1:17 PM" -> minutes after midnight (null if not a time).
function clockMin(t) {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*([AP])M/i);
  if (!m) return null;
  return (Number(m[1]) % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2]);
}
const hhmm = dt => String(dt || '').split(' ').slice(1, 3).join(' ');
const hmOf = min => Math.floor(min / 60) + ':' + String(Math.round(min % 60)).padStart(2, '0');
const r1 = x => (Math.round(x * 10) / 10).toFixed(1);

// ---- scheduled miles (data/<depot>/miles.json, tools/run-miles.py) ---------
// In-service miles from SEPTA's GTFS shapes; pull out / pull in deadhead is
// not in the feed, so it is not counted.
function pieceMiles(run, i, miles) {
  const day = miles && miles[String(run.day || '').toLowerCase()];
  if (!day) return null;
  return day[[run['b' + i], run['pot' + i], run['pit' + i]].map(v => String(v || '').trim()).join('|')] || null;
}
function runMiles(run, miles) {
  let mi = 0;
  for (let i = 1; i <= 10; i++) {
    if (!run['r' + i] || !run['b' + i]) break;
    const m = pieceMiles(run, i, miles);
    if (m) mi += m.mi;
  }
  return mi;
}
function payPerMile(run, miles) {
  const mi = miles ? runMiles(run, miles) : 0, pay = parseFloat(run.pay) || 0;
  return mi && pay ? pay / mi : null;
}
function drvLay(run, miles) {
  if (!miles) return null;
  let drv = 0, lay = 0;
  for (let i = 1; i <= 10; i++) {
    if (!run['r' + i] || !run['b' + i]) break;
    const m = pieceMiles(run, i, miles);
    if (m) { drv += m.drv || 0; lay += m.lay || 0; }
  }
  return drv || lay ? { drv, lay } : null;
}
const drivingMin = (run, miles) => { const x = drvLay(run, miles); return x ? x.drv : null; };
const layoverMin = (run, miles) => { const x = drvLay(run, miles); return x ? x.lay : null; };
const layoverRatio = (run, miles) => { const x = drvLay(run, miles); return x && x.drv + x.lay ? x.lay / (x.drv + x.lay) : null; };

/** Paddles' sort: the same keys and order as index.html's render(). */
export function compareRuns(sort, miles) {
  const [sk, sd] = String(sort || 'run-asc').split('-');
  return (a, b) => {
    let av, bv;
    if (sk === 'run') return (parseInt(a.runno) || 0) - (parseInt(b.runno) || 0);
    else if (sk === 'pay') { av = parseFloat(a.pay) || 0; bv = parseFloat(b.pay) || 0; }
    else if (sk === 'start') { av = parseFullDateTime(a.start).getTime(); bv = parseFullDateTime(b.start).getTime(); }
    else if (sk === 'finish') { av = parseFullDateTime(a.finish).getTime(); bv = parseFullDateTime(b.finish).getTime(); }
    else if (sk === 'swing') { av = parseInt(a.swingdursec) || 0; bv = parseInt(b.swingdursec) || 0; }
    else if (sk === 'ppm' || sk === 'drv' || sk === 'lay' || sk === 'rat') {
      // Runs with no mileage (not in the GTFS feed) always go last.
      const f = { ppm: payPerMile, drv: drivingMin, lay: layoverMin, rat: layoverRatio }[sk];
      av = f(a, miles); bv = f(b, miles);
      if (av == null || bv == null) return av == null && bv == null ? 0 : av == null ? 1 : -1;
    } else return 0;
    return sd === 'asc' ? av - bv : bv - av;
  };
}

const DIR_ABBR = { eastbound: 'EB', westbound: 'WB', northbound: 'NB', southbound: 'SB', inbound: 'IB', outbound: 'OB', clockwise: 'CW', counterclockwise: 'CCW' };
const dirAbbr = d => DIR_ABBR[String(d).toLowerCase()] || d;

// Bottom line of the card: miles per pay hour, total miles and service hours;
// tap it for trips per route, driving, layover and pay per mile.
function milesTotalHtml(run, miles) {
  if (!miles) return '';
  let mi = 0, svc = 0, drv = 0, lay = 0, missing = false;
  const byRoute = {};
  for (let i = 1; i <= 10; i++) {
    if (!run['r' + i] || !run['b' + i]) break;
    svc += parseInt(run['stimeint' + i], 10) || 0;
    const m = pieceMiles(run, i, miles);
    if (!m) { if (String(run['pot' + i]).trim() !== String(run['pit' + i]).trim()) missing = true; continue; }
    mi += m.mi; drv += m.drv || 0; lay += m.lay || 0;
    const rts = Object.keys(m.rt || {});
    const joined = rts.length <= 1 ? (rts[0] || '—') : rts.join('+');
    const rd = m.rd || { [joined]: m.dir || {} };
    for (const [rt, dd] of Object.entries(rd)) {
      const e = byRoute[rt] || (byRoute[rt] = { mi: 0, dirs: {} });
      for (const [d, c] of Object.entries(dd)) e.dirs[d] = (e.dirs[d] || 0) + c;
    }
    for (const [rt, v] of Object.entries(m.rt || {})) {
      const k = m.rd ? rt : joined;
      (byRoute[k] || (byRoute[k] = { mi: 0, dirs: {} })).mi += (m.rd ? v : (rt === rts[0] ? m.mi : 0));
    }
  }
  const pay = parseFloat(run.pay) || 0;
  if (!mi) return '';
  const part = missing ? ' <span class="mt-part" title="Some pieces are not in the GTFS feed">+?</span>' : '';
  const routes = Object.entries(byRoute);
  const tripRows = routes.map(([rt, e]) => {
    const legs = Object.values(e.dirs).reduce((a, b) => a + b, 0);
    const trips = legs / 2;
    const nTxt = Number.isInteger(trips) ? String(trips) : trips.toFixed(1);
    const dirTxt = Object.entries(e.dirs).map(([d, c]) => `${c} ${esc(dirAbbr(d))}`).join(', ');
    return `<dt>${routes.length > 1 ? 'Route ' + esc(rt) : 'Trips'}</dt>
      <dd><b>${nTxt}</b> ${trips === 1 ? 'trip' : 'trips'}${dirTxt ? ` (${dirTxt})` : ''} · <b>${trips && e.mi ? r1(e.mi / trips) : '&mdash;'}</b> mi/trip</dd>`;
  }).join('');
  return `
    <details class="miles-total">
      <summary title="Tap for trips, driving time and layover">
        <span class="mt-rate">${pay ? r1(mi / pay) : '&mdash;'} miles/pay hour</span>
        <span class="mt-nums">
          <span class="seg-miles mt-sum">${r1(mi)} miles${part}</span>
          <span class="seg-sched mt-sum">${svc ? hmOf(svc) : '&mdash;'}</span>
        </span>
      </summary>
      <dl class="mt-more">
        ${tripRows}
        <dt>Driving</dt><dd><b>${hmOf(drv)}</b> · <b>${drv ? r1(mi / (drv / 60)) : '&mdash;'}</b> mph</dd>
        <dt>Layover</dt><dd><b>${hmOf(lay)}</b>${drv + lay ? ` · <b>${Math.round(lay / (drv + lay) * 100)}%</b> of service` : ''}</dd>
        <dt>Pay</dt><dd><b>${pay ? (Math.round(pay / mi * 100) / 100).toFixed(2) : '&mdash;'}</b> hr/mi · <b>${pay ? r1(mi / pay) : '&mdash;'}</b> mi/hr</dd>
      </dl>
    </details>`;
}

/** The Paddles card of one run. */
export function paddleCardHtml(run, opts) {
  const o = opts || {}, miles = o.miles || null, link = o.paddleUrl || '', print = o.printUrl || '';
  const T = window.PaTags;
  const fit = o.fit || null;
  const paddleBtn = link ? `<a class="btn-paddle show${fit ? ' pf-' + fit.color : ''}" href="${esc(link)}" target="_blank" rel="noopener">PADDLE</a>` : '';
  const routes = [];
  for (let i = 1; i <= 10; i++) { const r = String(run['r' + i] || '').trim(); if (r) routes.push(r); }
  let segs = '';
  for (let i = 1; i <= 10; i++) {
    const r = run['r' + i], b = run['b' + i];
    if (!r || !b) break;
    const ps = clockMin(run['pot' + i]), pe0 = clockMin(run['pit' + i]);
    const pe = ps != null && pe0 != null && pe0 < ps ? pe0 + 1440 : pe0;
    const blk = T.blockTag(null, b, { label: r, day: run.day, at: ps, s: ps, e: pe });
    const mi = pieceMiles(run, i, miles);
    segs += `
      <div class="seg">
        <div class="seg-connector"><div class="seg-dot"></div><div class="seg-line"></div></div>
        <div class="seg-body">
          <div class="seg-top">
            ${blk}
            ${miles ? `<span class="seg-miles">${mi ? mi.mi.toFixed(1) + ' miles' : (run['pot' + i] === run['pit' + i] ? '' : '&mdash;')}</span>` : ''}
            <span class="seg-sched">${esc(run['stime' + i] || '')}</span>
          </div>
          <div class="seg-times">
            <span class="seg-time-tag">${esc(run['potype' + i] || '')}</span>
            <span>${esc(run['pot' + i] || '')}</span>
            <span class="seg-arrow">-&gt;</span>
            <span class="seg-time-tag">${esc(run['pitype' + i] || '')}</span>
            <span>${esc(run['pit' + i] || '')}</span>
          </div>
        </div>
      </div>`;
  }
  const swing = run.pullout2
    ? `<div class="swing-section"><div class="swing-label">Swing:</div><div class="swing-value">${esc(run.swingdur) || '&mdash;'}</div></div>` : '';
  return `
    <div class="card day-${esc(run.day)}">
      <div class="card-head">
        <div class="card-head-top">
          ${T.runTag(run.runno, run.day, print || link, print ? { cls: 'pa-print' } : null)}
          <div class="run-actions">${fit ? `<button type="button" class="pf-rank ${fit.color}" data-why="${esc(o.why)}" aria-label="Number ${fit.n}, ${fit.pct}% match. Why?">#${fit.n}<small>${fit.pct}%</small></button>` : ''}${paddleBtn}</div>
        </div>
        <div class="card-head-bottom">
          <div class="run-routes">${esc([...new Set(routes)].join(' | ')) || '&mdash;'}</div>
        </div>
      </div>
      <div class="stats-row">
        <div class="stat"><div class="stat-label">Start</div><div class="stat-val">${esc(hhmm(run.start)) || '&mdash;'}</div></div>
        <div class="stat"><div class="stat-label">Finish</div><div class="stat-val">${esc(hhmm(run.finish)) || '&mdash;'}</div></div>
        <div class="stat"><div class="stat-label">Pay hrs</div><div class="stat-val pay">${esc(run.pay) || '&mdash;'}</div></div>
      </div>
      ${swing}
      ${(o.differs || []).map(t => `<div class="at-diff"><b class="pa-warn" aria-label="Attention">!</b> ${esc(t)}</div>`).join('')}
      ${segs ? `<div class="timeline">${segs}${milesTotalHtml(run, miles)}</div>` : ''}
    </div>`;
}
