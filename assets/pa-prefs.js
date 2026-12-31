// ==========================================================================
// An account holder's paddle preferences (deen, Dec 28 2026): routes they like
// / don't like, and the hours, pay and swing they want, the same for all days
// or apart for Weekday, Saturday and Sunday. Set on My Run's PREFERENCES tab
// (pa-prefs-tab.js), listed in the Account window; the Paddles page colors and
// ranks every run by them. Nothing here hides a run. Nothing is tied to a
// pick, so a new pick is colored as soon as its paddles are there.
// A classic script (global PaPrefs). Needs pa-tags.js and pa-run-search.js.
//
//   PaPrefs.empty()                      nothing set
//   PaPrefs.isSet(prefs)
//   PaPrefs.score(run, prefs)            { pct, color, why, held } or null
//   PaPrefs.rank(runs, prefs)            Map(run -> { n, ...score })
//   PaPrefs.explain(run, fit, total)     the pop-up that says why
//   PaPrefs.listHtml(prefs)              the preferences as a list to read
//   PaPrefs.quick()                      this phone's copy, before sign-in is known
//   PaPrefs.local(uid)                   this phone's copy
//   PaPrefs.atOwnDepot(slug)            is this the signed-in person's own depot? Runs are
//                                        ranked only there (deen, Dec 31 2026)
//   PaPrefs.load(uid)                    newest of phone and account (a promise)
//   PaPrefs.save(uid, prefs)             phone and account
//
// prefs: { same: true, days: { all, Weekday, Saturday, Sunday }, updatedAtMs }
// each day: { routes: { '21-42': 1, '30': 2, '52': 3 }, mid, kept,
//             ranges: { start: [min, max], finish, pay, swing } }
// routes: every route's place, 1 = best, the highest number = worst; several can
// share one. All in place 1 = no choice made. mid: the place of routes not in
// the list (only in what was saved before Dec 28 2026, 8 PM). kept: routes that
// are not at the depot now, with their worth 0-1, for when they come back.
// same: 'all' counts for every day; else each day has its own.
// ==========================================================================
(function () {
  'use strict';
  if (window.PaPrefs) return;
  const SELF = (document.currentScript && document.currentScript.src) || new URL('assets/pa-prefs.js', location.href).href;
  const KEY = 'pa_prefs_v1_', WHO = 'pa_prefs_uid';
  const RANGE_KEYS = ['start', 'finish', 'pay', 'swing'];
  // How far outside the wanted range a run may be before that part is worth nothing.
  const REACH = { start: 180, finish: 180, pay: 2, swing: 120 };
  const GREEN = 75, YELLOW = 40;

  const DAYS = ['Weekday', 'Saturday', 'Sunday'];
  const emptyDay = () => ({ routes: {}, mid: null, kept: {}, ranges: Object.fromEntries(RANGE_KEYS.map(k => [k, [null, null]])) });
  const empty = () => ({ same: true, days: Object.fromEntries(['all', ...DAYS].map(d => [d, emptyDay()])), updatedAtMs: 0 });
  function cleanDay(d) {
    const p = emptyDay();
    const src = (d && d.routes) || {}, place = v => Number.isInteger(v) && v > 0 && v < 100;
    for (const [r, v] of Object.entries(src)) if (place(v)) p.routes[r] = v;
    for (const [r, v] of Object.entries((d && d.kept) || {})) if (v >= 0 && v <= 1) p.kept[r] = v;
    if (d && place(d.mid)) p.mid = d.mid;
    else if (d && !('mid' in d) && Object.keys(src).length) {     // the older form: -1 = don't like, not listed = in between
      p.mid = Math.max(0, ...Object.values(p.routes)) + 1;
      for (const r in src) if (src[r] === -1) p.routes[r] = p.mid + 1;
    }
    for (const k of RANGE_KEYS) {
      const r = ((d && d.ranges) || {})[k];
      if (Array.isArray(r)) p.ranges[k] = [0, 1].map(i => typeof r[i] === 'number' ? r[i] : null);
    }
    return p;
  }
  /** Whatever was stored, in the shape above. The first version had one set, for all days. */
  function clean(d) {
    const p = empty();
    if (!d || typeof d !== 'object') return p;
    p.same = d.same !== false;
    if (d.days) for (const k in p.days) p.days[k] = cleanDay(d.days[k]);
    else p.days.all = cleanDay(d);
    p.updatedAtMs = Number(d.updatedAtMs) || 0;
    return p;
  }
  const hasRange = r => r[0] != null || r[1] != null;
  /** What each place is worth, 1 the best to 0 the last. The top 4 in 10 places
   *  are green (1 to 0.75), the bottom 3 in 10 red (0.3 to 0), at least one each,
   *  the rest yellow (0.65 to 0.45). With only two places the lower one is red
   *  when few routes are down there (those they don't like), else yellow (a few
   *  best ones on top of all the others). */
  function places(d) {
    const v = Object.values(d.routes), last = Math.max(1, d.mid || 1, ...v), n = k => v.filter(x => x === k).length + (d.mid === k ? 99 : 0);
    const green = Math.max(1, Math.round(last * 0.4)), red = Math.max(1, Math.floor(last * 0.3)), mid = last - green - red;
    const step = (i, of, from, to, one) => of === 1 ? one : from + (to - from) * i / (of - 1);
    return { last, worth: k => last === 1 ? 0.5
      : last === 2 ? (k === 1 ? 1 : n(2) >= n(1) ? 0.5 : 0)
      : k <= green ? step(k - 1, green, 1, 0.75, 1)
      : k <= green + mid ? step(k - green - 1, mid, 0.65, 0.45, 0.5)
      : step(k - green - mid - 1, red, 0.3, 0, 0) };
  }
  const tone = w => w >= GREEN / 100 ? 'green' : w >= YELLOW / 100 ? 'yellow' : 'red';
  const daySet = d => places(d).last > 1 || RANGE_KEYS.some(k => hasRange(d.ranges[k]));
  const inUse = p => p.same ? ['all'] : DAYS;
  const isSet = p => !!p && inUse(p).some(k => daySet(p.days[k]));

  // ---- how well a run fits ----
  const routeKey = r => window.PaTags.shortRoute(r);

  // Each route by the time the run spends on it, so 2 hours of their last route
  // in a 10 hour run cost little. A route they never placed is in the middle.
  function routePart(run, p) {
    const by = new Map();
    let all = 0;
    for (let i = 1; i <= 10; i++) {
      const r = String(run['r' + i] || '').trim();
      if (!r) continue;
      const w = Math.max(1, parseInt(run['stimeint' + i], 10) || 0), k = routeKey(r);
      by.set(k, (by.get(k) || 0) + w); all += w;
    }
    const P = places(p);
    const list = [...by].map(([route, min]) => {
      const v = p.routes[route] || p.mid || 0;
      return { route, min, v, part: v ? P.worth(v) : route in p.kept ? p.kept[route] : 0.5 };
    });
    const share = is => all ? list.filter(is).reduce((a, x) => a + x.min, 0) / all : 0;
    return { list, all, last: P.last, liked: share(x => x.part >= GREEN / 100), worst: share(x => x.part === 0) };
  }
  // 1 inside the range, less and less outside it.
  function rangePart(run, k, r) {
    const v = window.PaRunSearch.RANGES[k].of(run), [lo, hi] = r;
    if (v == null) return null;
    let off;
    if (k === 'start') {                      // a clock: 11 PM to 4 AM goes over midnight
      const fwd = (a, b) => ((b - a) % 1440 + 1440) % 1440;
      if (lo != null && hi != null) off = fwd(lo, v) <= fwd(lo, hi) ? 0 : Math.min(fwd(v, lo), fwd(hi, v));
      else off = lo != null ? Math.max(0, lo - v) : Math.max(0, v - hi);
    } else off = Math.max(0, lo != null ? lo - v : 0, hi != null ? v - hi : 0);
    return { part: Math.max(0, 1 - off / REACH[k]), off, v, over: k === 'start' && lo != null && hi != null
      ? ((v - hi) % 1440 + 1440) % 1440 < ((lo - v) % 1440 + 1440) % 1440 : hi != null && v > hi };
  }

  /**
   * 0-100, its color, and why. Routes count double, each range once.
   *  - half the run or more on the routes at the very bottom: red
   *  - under half the run on their top (green) routes: yellow at best
   * why: [{ tone, text, lost }], lost = the points that part takes off.
   * null when nothing they set says anything about this run.
   */
  const hm = m => (m >= 60 ? Math.floor(m / 60) + ' hr' : '') + (m % 60 || !m ? (m >= 60 ? ' ' : '') + Math.round(m % 60) + ' min' : '');
  function score(run, prefs) {
    const p = prefs.days[prefs.same ? 'all' : window.PaTags.dayName(run.day)], parts = [];
    let cap = 100, held = '';
    if (places(p).last > 1) {
      const r = routePart(run, p);
      r.list.forEach(x => parts.push({ w: 2 * x.min / (r.all || 1), part: x.part, tone: tone(x.part),
        text: 'Route ' + x.route + ', ' + (r.list.length > 1 ? hm(x.min) + ' of ' + hm(r.all) + ': ' : '')
          + (!x.v ? 'not on your list' : 'your #' + x.v + ' of ' + r.last) }));
      if (r.worst >= 0.5) { cap = YELLOW - 1; held = 'Half the run or more is on routes at the bottom of your list, so it stays red.'; }
      else if (r.liked < 0.5) { cap = GREEN - 1; held = 'Less than half the run is on your top routes, so it stays yellow at best.'; }
    }
    for (const k of RANGE_KEYS) {
      if (!hasRange(p.ranges[k])) continue;
      const x = rangePart(run, k, p.ranges[k]);
      if (!x) continue;
      const R = window.PaRunSearch.RANGES[k], time = k === 'start' || k === 'finish';
      const value = time ? String(run[k]).split(' ').slice(1, 3).join(' ') : k === 'pay' ? run.pay + ' hr' : x.v ? hm(x.v) : 'none';
      const by = k === 'pay' ? Math.round(x.off * 10) / 10 + ' hr' : hm(x.off);
      parts.push({ w: 1, part: x.part, tone: !x.off ? 'green' : x.part >= 0.5 ? 'yellow' : 'red',
        text: R.tag + ' ' + value + ': ' + (!x.off ? 'what you want' : by + (time ? (x.over ? ' later' : ' earlier') : (x.over ? ' more' : ' less')) + ' than you want') });
    }
    if (!parts.length) return null;
    const all = parts.reduce((a, x) => a + x.w, 0), raw = parts.reduce((a, x) => a + x.w * x.part, 0) / all;
    const plain = Math.round(raw * 100), pct = Math.min(cap, plain);
    return { pct, raw, color: pct >= GREEN ? 'green' : pct >= YELLOW ? 'yellow' : 'red',
      why: parts.map(x => ({ tone: x.tone, text: x.text, lost: Math.round(x.w * (1 - x.part) / all * 100) })), held: plain > cap ? held : '' };
  }

  /** The runs of one day, best first; equal ones by the higher pay, then the run number. */
  function rank(runs, p) {
    const out = new Map();
    if (!isSet(p)) return out;
    runs.map(run => ({ run, s: score(run, p) })).filter(x => x.s)
      .sort((a, b) => b.s.pct - a.s.pct || b.s.raw - a.s.raw
        || (parseFloat(b.run.pay) || 0) - (parseFloat(a.run.pay) || 0) || (parseInt(a.run.runno, 10) || 0) - (parseInt(b.run.runno, 10) || 0))
      .forEach((x, i) => out.set(x.run, { n: i + 1, ...x.s }));
    return out;
  }

  // ---- "why is this #5": the pop-up behind the rank on a paddle card ----
  function explain(run, fit, total) {
    const esc = window.PaTags.esc, back = document.activeElement, bg = document.createElement('div');
    const top = fit.pct === 100 ? 'It fits everything you want.'
      : fit.n === 1 ? 'No run fits everything you want. This one is the closest.' : '';
    bg.className = 'pf-bg';
    bg.innerHTML = `<div class="pf-pop" role="dialog" aria-modal="true" aria-labelledby="pf-pop-t">
      <div class="pf-pop-h"><h2 id="pf-pop-t">Run ${esc(run.runno)} is #${fit.n} of ${total}</h2><span class="pf-rank ${fit.color}">${fit.pct}%</span></div>
      ${top ? `<p>${top}</p>` : ''}
      <ul>${fit.why.map(w => `<li><i class="${w.tone}"></i><span>${esc(w.text)}</span>${!w.lost ? '' : `<b>&minus;${w.lost}%</b>`}</li>`).join('')}</ul>
      ${fit.held ? `<p>${esc(fit.held)}</p>` : ''}
      <div class="pf-foot"><a class="fs-clear" href="home.html?view=prefs">Change preferences</a><button type="button" class="fs-go">Close</button></div></div>`;
    const close = () => { bg.remove(); document.removeEventListener('keydown', key); if (back && back.focus) back.focus({ preventScroll: true }); };
    const key = e => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') { e.preventDefault(); const [a, b] = bg.querySelectorAll('.pf-foot > *'); (document.activeElement === b ? a : b).focus(); }
    };
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('button')) close(); });
    document.addEventListener('keydown', key);
    document.body.appendChild(bg);
    bg.querySelector('button').focus({ preventScroll: true });
  }

  // ---- the preferences as a list to read (My Run and the Account window) ----
  function rangeText(k, [min, max]) {
    const R = window.PaRunSearch.RANGES[k], n = R.name, time = !!R.ends;
    return k === 'swing' && max === 0 ? 'No swing' : min == null ? (time ? 'By ' : 'Up to ') + n(max)
      : max == null ? n(min) + (time ? ' or later' : ' or more') : min === max ? n(min) : n(min) + ' to ' + n(max);
  }
  function listHtml(p) {
    const esc = window.PaTags.esc;
    return inUse(p).map(key => {
      const d = p.days[key], P = places(d);
      const chips = v => Object.keys(d.routes).filter(r => d.routes[r] === v).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .map(r => `<span class="${tone(P.worth(v))}">${esc(r)}</span>`).join('') || (d.mid === v ? 'All other routes' : '');
      const rows = (P.last > 1 ? Array.from({ length: P.last }, (_, i) => ['#' + (i + 1), chips(i + 1)]) : [])
        .concat(RANGE_KEYS.map(k => [window.PaRunSearch.RANGES[k].title, hasRange(d.ranges[k]) ? esc(rangeText(k, d.ranges[k])) : '']))
        .filter(r => r[1]);
      return `<div class="pf-list"><h4>${key === 'all' ? 'All days' : key}</h4>${rows.length
        ? '<dl>' + rows.map(([t, v]) => `<dt${t[0] === '#' ? ' class="pf-n"' : ''}>${t}</dt><dd>${v}</dd>`).join('') + '</dl>' : '<p class="pf-p">Nothing set.</p>'}</div>`;
    }).join('');
  }

  // ---- where it is kept: this phone, and users/{uid}/prefs/paddles ----
  let who = null;                           // whose preferences were read last
  function local(uid) { who = uid; try { return clean(JSON.parse(localStorage.getItem(KEY + uid))); } catch (_) { return empty(); } }
  function setLocal(uid, p) { try { localStorage.setItem(KEY + uid, JSON.stringify(p)); localStorage.setItem(WHO, uid); } catch (_) {} }
  function quick() {
    try {
      const uid = localStorage.getItem('pa_signed_in') === '1' && localStorage.getItem(WHO);
      return uid ? local(uid) : empty();
    } catch (_) { return empty(); }
  }
  // The account's depot is in the profile copy pa-store.js keeps on this phone
  // (it sends 'pa:profile' when that changes). Slug: 'callowhillb-fall-2026',
  // 'callowhillb-alt-fall-2026'. No depot known = no ranking.
  function atOwnDepot(slug) {
    const key = s => String(s || '').replace(/(-alt)?-(fall|spring|summer|winter)-?\d{4}$/, '');
    let own = '';
    try { own = JSON.parse(localStorage.getItem('pa_profile_v1_' + who)).depotKey; } catch (_) {}
    const a = key(slug), b = key(own);      // spring picks said 'callowhill' for 'callowhillb'
    return !!a && !!b && (a === b || a + 'b' === b || a === b + 'b');
  }
  async function cloud(uid) {
    const [{ initFirebase }, F] = await Promise.all([import(new URL('pa-firebase.js', SELF).href),
      import('https://www.gstatic.com/firebasejs/12.17.0/firebase-firestore.js')]);
    const fb = initFirebase();
    if (!fb) throw new Error('no firebase');
    return { F, ref: F.doc(fb.db, 'users', uid, 'prefs', 'paddles') };
  }
  async function push(uid, p) { const { F, ref } = await cloud(uid); await F.setDoc(ref, p); }

  async function load(uid) {
    const mine = local(uid);
    try {
      const { F, ref } = await cloud(uid);
      const snap = await F.getDoc(ref), theirs = clean(snap.exists() ? snap.data() : null);
      const now = local(uid);                 // changed while the account was answering?
      if (theirs.updatedAtMs > now.updatedAtMs) { setLocal(uid, theirs); return theirs; }
      if (now.updatedAtMs > theirs.updatedAtMs) push(uid, now).catch(() => {});
      return now;
    } catch (e) {
      console.warn('[pa] preferences', e.code || e.message);
      return mine;
    }
  }

  // A change that never reached the account goes up the next time load() runs.
  function save(uid, p) {
    p.updatedAtMs = Date.now();
    setLocal(uid, p);
    push(uid, JSON.parse(JSON.stringify(p))).catch(e => console.warn('[pa] preferences save', e.code || e.message));
  }

  window.PaPrefs = { empty, clean, isSet, daySet, places, tone, score, rank, explain, listHtml, routeKey, quick, local, atOwnDepot, load, save, RANGE_KEYS, DAYS };
})();
