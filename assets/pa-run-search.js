// ==========================================================================
// The run search of Paddles (index.html) and Holiday Overtime (overtime.html):
// one component, so both pages search the same way (deen, Dec 22 2026).
// Needs pa-tags.js. Styles: pa-run-search.css. A run is a paddle CSV row
// (runno, start, finish, pay, pullout2, swingdur, r1.., b1..).
//
//   const search = PaRunSearch.create({
//     ready()        true when there are runs to search
//     where()        the line under the screen's title ("Callowhill Bus · Weekday")
//     routes()       the runs whose routes can be picked
//     count(filter)  how many runs a filter would show (not counting the number box)
//     saveKey()      favorite / excluded routes are remembered under this name
//     change()       the filter changed: draw the runs again
//   });
//   search.filter                 { ranges, fav, no, mode }
//   search.matches(run, filter?)  does the run pass
//   search.inUse()  search.clear()  search.dropRoutes()  search.draw()
//   search.emptyHtml(number, on, withCombos)   what to say when nothing is left
//
//   const number = PaRunSearch.numberBox({ pool(), key(run), change() });
//     pool()  the runs that pass everything else; key(run)  what counts as one run
//   number.digits()  .matcher() -> run => bool  .drawTypes()  .clear()  .notFound()
//
// The page holds the controls: #fs-open (with #fs-open-txt), #fs-on, #search-num,
// #type-row. The search screen itself is added here.
// ==========================================================================
(function () {
  'use strict';
  if (window.PaRunSearch) return;
  const $ = id => document.getElementById(id);
  const esc = s => window.PaTags.esc(s);
  const COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  // ---- a run's values ----
  const clockMin = t => {
    const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*([AP])M/i);
    return m ? (Number(m[1]) % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2]) : null;
  };
  const timeOf = dt => clockMin(String(dt || '').split(' ').slice(1, 3).join(' '));
  const valuesOf = (run, k) => COLS.map(i => String(run[k + i] || '').trim()).filter(Boolean);
  const runRoutes = run => valuesOf(run, 'r');
  const blocksOf = run => valuesOf(run, 'b');
  const runNoOf = run => String(run.runno || '').trim();
  // Every route the runs work - ALL pieces (r1..r10), not just the first, so a
  // route that is only a later leg of a combination run can be picked too.
  function routesIn(runs) {
    return [...new Set(runs.flatMap(runRoutes))].sort((a, b) => {
      const na = parseInt(a, 10), nb = parseInt(b, 10);
      const aNum = !isNaN(na) && /^\d/.test(a), bNum = !isNaN(nb) && /^\d/.test(b);
      if (aNum && bNum && na !== nb) return na - nb;
      if (aNum !== bNum) return aNum ? -1 : 1;
      return a.localeCompare(b);
    });
  }

  // ---- the filter ----
  // Four ranges and two route lists. Both ends of a range count (9 to 10 keeps
  // 9.0 and 10.0); null is no limit.
  const HOUR_NAME = h => h % 24 === 0 ? 'midnight' : (h % 12 || 12) + ' ' + (h % 24 < 12 ? 'AM' : 'PM');
  const swingName = m => m === 0 ? 'No swing' : (Math.floor(m / 60) ? Math.floor(m / 60) + ' hr' : '') + (m % 60 ? (m >= 60 ? ' ' : '') + m % 60 + ' min' : '');
  // Finish times run from 6 AM through 5 AM the next morning, so "by midnight"
  // or "by 1 AM" keeps the evening runs.
  const FINISH_FROM = 6 * 60;
  const hourSteps = from => Array.from({ length: 24 }, (_, i) => from + i * 60);
  const hourLabel = m => m % 1440 === 0 ? '12 AM (midnight)' : HOUR_NAME(m / 60) + (m === 720 ? ' (noon)' : m > 1440 ? ' (next day)' : '');
  const swingSteps = Array.from({ length: 12 }, (_, i) => (i + 1) * 30);
  const RANGES = {
    pay: { title: 'Pay hours', tag: 'Pay', name: v => v + ' hr', of: r => parseFloat(r.pay) || 0 },
    start: { title: 'Start time', tag: 'Start', ends: ['Earliest', 'Latest'], any: 'Anytime', steps: [hourSteps(0), hourSteps(0)], label: hourLabel,
      name: m => HOUR_NAME(m / 60), of: r => timeOf(r.start),
      // A start from 10 PM to 4 AM goes over midnight.
      wraps: true },
    finish: { title: 'Finish time', tag: 'Finish', ends: ['Earliest', 'Latest'], any: 'Anytime', steps: [hourSteps(FINISH_FROM), hourSteps(FINISH_FROM)], label: hourLabel,
      name: m => HOUR_NAME(m / 60),
      of: r => { const m = timeOf(r.finish); return m != null && m < FINISH_FROM ? m + 1440 : m; } },
    swing: { title: 'Swing', tag: 'Swing', any: 'Any', steps: [swingSteps, [0, ...swingSteps]], label: swingName, name: swingName,
      of: r => { const m = r.pullout2 && String(r.swingdur || '').match(/(\d+)\s*Hrs?\s+(\d+)\s*Min/i); return m ? m[1] * 60 + Number(m[2]) : 0; } }
  };
  // mode 'any': a run shows if it works at least one favorite route, alone or
  // combined with others (112 also shows 112 + 118). 'only': every route it
  // works must be a favorite.
  const noFilter = () => ({ ranges: Object.fromEntries(Object.keys(RANGES).map(k => [k, [null, null]])), fav: new Set(), no: new Set(), mode: 'any' });
  const isSet = r => r[0] != null || r[1] != null;
  const isBad = (k, r) => r[0] != null && r[1] != null && r[0] > r[1] && !RANGES[k].wraps;
  const filterInUse = f => f.fav.size > 0 || f.no.size > 0 || Object.values(f.ranges).some(isSet);

  function filterMatches(run, f) {
    if (f.fav.size) {
      const mine = runRoutes(run);
      if (!mine.length || !(f.mode === 'only' ? mine.every(r => f.fav.has(r)) : mine.some(r => f.fav.has(r)))) return false;
    }
    if (f.no.size && runRoutes(run).some(r => f.no.has(r))) return false;
    for (const k in RANGES) {
      const [min, max] = f.ranges[k];
      if (min == null && max == null) continue;
      const v = RANGES[k].of(run);
      if (v == null) return false;
      const over = min == null || v >= min, under = max == null || v <= max;
      if (min != null && max != null && min > max ? !(over || under) : !(over && under)) return false;
    }
    return true;
  }

  // Favorite and excluded routes are remembered, so they are already picked the
  // next time the screen opens. They only count after Search.
  const FS_KEY = 'paddle2Routes';
  function savedRoutes() { try { return JSON.parse(localStorage.getItem(FS_KEY)) || {}; } catch (_) { return {}; } }
  function saveRoutes(key, f) {
    const all = savedRoutes();
    all[key] = { fav: [...f.fav], no: [...f.no], mode: f.mode };
    try { localStorage.setItem(FS_KEY, JSON.stringify(all)); } catch (_) {}
  }

  function create(o) {
    let filter = noFilter(), draft = null, isOpen = false;
    const opener = $('fs-open'), tagsEl = $('fs-on');

    // Nothing changes on the page until Search is pressed.
    const fs = document.createElement('div');
    fs.className = 'fs'; fs.id = 'fs';
    fs.setAttribute('role', 'dialog'); fs.setAttribute('aria-modal', 'true'); fs.setAttribute('aria-labelledby', 'fs-title');
    fs.innerHTML = `<form class="fs-box" id="fs-form" novalidate>
      <div class="fs-head">
        <div><h2 id="fs-title">Detailed search</h2><p id="fs-where"></p></div>
        <button type="button" class="fs-x" id="fs-x" aria-label="Close without searching">&times;</button>
      </div>
      <div class="fs-body" id="fs-body"></div>
      <div class="fs-foot">
        <button type="button" class="fs-clear" id="fs-clear">Clear</button>
        <button type="submit" class="fs-go" id="fs-go">Search</button>
      </div></form>`;
    document.body.appendChild(fs);
    const box = $('fs-body');

    // The tags under the search button: what the runs are narrowed to.
    function draw() {
      const on = filterInUse(filter);
      const tags = Object.keys(RANGES).filter(k => isSet(filter.ranges[k])).map(k => {
        const [min, max] = filter.ranges[k], n = RANGES[k].name, time = !!RANGES[k].ends;
        return [k, max === 0 && k === 'swing' ? 'No swing'
          : RANGES[k].tag + ' ' + (min == null ? (time ? 'by ' : 'up to ') + n(max) : max == null ? n(min) + (time ? ' or later' : ' or more') : n(min) + ' to ' + n(max))];
      });
      const list = set => [...set].map(PaTags.shortRoute).join(', ');
      if (filter.fav.size) tags.push(['fav', (filter.mode === 'only' ? 'Only ' : 'Routes ') + list(filter.fav)]);
      if (filter.no.size) tags.push(['no', 'Not ' + list(filter.no)]);
      tagsEl.innerHTML = tags.map(([k, t]) => `<button type="button" class="fs-tag" data-fs-drop="${k}" aria-label="Remove: ${esc(t)}"><span>${esc(t)}</span><i aria-hidden="true">&times;</i></button>`).join('')
        + (tags.length > 1 ? '<button type="button" class="fs-tag clear" data-fs-drop="all">Clear all</button>' : '');
      tagsEl.hidden = !on;
      $('fs-open-txt').textContent = on ? 'Change search' : 'Detailed search';
    }
    function changed() {
      if (!filter.fav.size) filter.mode = 'any';
      draw();
      o.change();
    }
    function clear() { filter = noFilter(); changed(); }

    // ---- the screen ----
    function newDraft() {
      const mine = savedRoutes()[o.saveKey()];
      const use = filterInUse(filter) || !mine ? filter : mine;
      return { ranges: Object.fromEntries(Object.entries(filter.ranges).map(([k, v]) => [k, v.slice()])),
        fav: new Set(use.fav), no: new Set(use.no), mode: use.mode === 'only' ? 'only' : 'any' };
    }
    function drawScreen() {
      const pair = (k, field) => {
        const R = RANGES[k], [lo, hi] = R.ends || ['Min', 'Max'];
        return `<fieldset class="fs-sec" data-range="${k}" aria-label="${R.title}"><h3>${R.title}</h3>
          <div class="fs-pair"><label>${lo}${field(k, 0)}</label><label>${hi}${field(k, 1)}</label></div>
          <p class="fs-err" role="alert" hidden>${R.ends ? 'Earliest is after latest.' : 'Min is higher than max.'}</p></fieldset>`;
      };
      const num = (k, i) => `<input type="text" inputmode="decimal" autocomplete="off" maxlength="5" placeholder="No limit" data-k="${k}" data-i="${i}" value="${draft.ranges[k][i] ?? ''}">`;
      const sel = (k, i) => `<select data-k="${k}" data-i="${i}"><option value="">${RANGES[k].any}</option>`
        + RANGES[k].steps[i].map(v => `<option value="${v}"${draft.ranges[k][i] === v ? ' selected' : ''}>${RANGES[k].label(v)}</option>`).join('') + '</select>';
      // The routes of the runs, plus any picked one that is not among them today.
      const here = routesIn(o.routes());
      const routes = here.concat([...draft.fav, ...draft.no].filter(r => !here.includes(r)));
      const chips = kind => '<div class="fs-chips">' + routes.map(r =>
        `<button type="button" class="fs-chip ${kind}" data-list="${kind}" data-route="${esc(r)}">${esc(PaTags.shortRoute(r))}</button>`).join('') + '</div>';
      box.innerHTML = pair('pay', num) + pair('start', sel) + pair('finish', sel) + pair('swing', sel)
        + `<section class="fs-sec"><h3>Favorite routes <small>show only runs with these</small></h3>${chips('fav')}
            <label class="fs-only" id="fs-only"><input type="checkbox"${draft.mode === 'only' ? ' checked' : ''}><span>Only these routes, no combinations with others</span></label></section>
          <section class="fs-sec"><h3>Exclude routes <small>hide runs with these</small></h3>${chips('no')}</section>`;
      sync();
    }
    function sync() {
      let bad = false;
      for (const k in RANGES) {
        const err = isBad(k, draft.ranges[k]);
        box.querySelector(`[data-range="${k}"] .fs-err`).hidden = !err;
        bad = bad || err;
      }
      box.querySelectorAll('[data-k]').forEach(el => el.classList.toggle('set', draft.ranges[el.dataset.k][el.dataset.i] != null));
      box.querySelectorAll('[data-route]').forEach(b => b.setAttribute('aria-pressed', draft[b.dataset.list].has(b.dataset.route)));
      $('fs-only').hidden = !draft.fav.size;
      const go = $('fs-go'), n = bad ? 0 : o.count(draft);
      go.disabled = bad;
      go.textContent = bad ? 'Search' : `Search · ${n} run${n === 1 ? '' : 's'}`;
    }
    function hide() {
      if (!isOpen) return;
      isOpen = false;
      fs.classList.remove('on');
      document.body.classList.remove('pam-lock');
      opener.focus({ preventScroll: true });
    }
    // The phone's back button closes the screen instead of leaving the page.
    const close = () => { if (history.state && history.state.fs) history.back(); hide(); };
    window.addEventListener('popstate', hide);
    opener.addEventListener('click', () => {
      if (!o.ready()) return;
      draft = newDraft();
      $('fs-where').textContent = o.where();
      drawScreen();
      box.scrollTop = 0;
      isOpen = true;
      fs.classList.add('on');
      document.body.classList.add('pam-lock');
      history.pushState({ fs: 1 }, '');
      $('fs-x').focus({ preventScroll: true });
    });
    $('fs-x').addEventListener('click', close);
    fs.addEventListener('click', e => { if (e.target === fs) close(); });
    document.addEventListener('keydown', e => {
      if (!isOpen) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      // Tab stays inside the screen.
      const all = [...fs.querySelectorAll('button, input, select')].filter(x => !x.disabled && x.offsetParent);
      const end = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    });
    box.addEventListener('input', e => {
      const el = e.target;
      if (el.closest('.fs-only')) { draft.mode = el.checked ? 'only' : 'any'; sync(); return; }
      if (!el.dataset.k) return;
      if (el.tagName === 'INPUT') {
        const v = el.value.replace(/,/g, '.').replace(/[^\d.]/g, '').replace(/^(\d*\.\d*).*$/, '$1');
        if (v !== el.value) el.value = v;
      }
      const n = parseFloat(el.value);
      draft.ranges[el.dataset.k][el.dataset.i] = Number.isNaN(n) ? null : n;
      sync();
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-route]');
      if (!b) return;
      const mine = draft[b.dataset.list], other = draft[b.dataset.list === 'fav' ? 'no' : 'fav'], r = b.dataset.route;
      if (mine.has(r)) mine.delete(r); else { mine.add(r); other.delete(r); }
      sync();
    });
    $('fs-clear').addEventListener('click', () => { draft = noFilter(); drawScreen(); });
    $('fs-form').addEventListener('submit', e => {
      e.preventDefault();
      if ($('fs-go').disabled) return;
      filter = draft;
      saveRoutes(o.saveKey(), filter);
      if (o.searched) o.searched();
      changed();
      close();
      window.scrollTo(0, 0);
    });
    tagsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-fs-drop]');
      if (!b) return;
      const k = b.dataset.fsDrop;
      if (k === 'all') { clear(); return; }
      if (k === 'fav' || k === 'no') filter[k] = new Set(); else filter.ranges[k] = [null, null];
      changed();
    });
    document.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-fs-act]');
      if (!b) return;
      if (b.dataset.fsAct === 'any') { filter.mode = 'any'; changed(); } else clear();
    });

    // Nothing left to show. number: number.notFound(); on: "on Weekday";
    // withCombos: how many runs the same search has without "Only these routes".
    function emptyHtml(number, on, withCombos) {
      const act = (a, t) => `<button type="button" class="fs-act" data-fs-act="${a}">${t}</button>`;
      const used = filterInUse(filter);
      if (filter.mode === 'only' && withCombos > 0) {
        const picked = esc([...filter.fav].map(PaTags.shortRoute).join(', '));
        return `<div class="fs-empty"><p>No runs match your search</p>
          <div class="fs-hint">Every run on <b>${picked}</b> is paired with another route, so nothing works <b>${picked}</b> alone.<br>
          Including combinations would show <b>${withCombos}</b> run${withCombos === 1 ? '' : 's'}.</div>${act('any', 'SHOW COMBINATIONS TOO')}</div>`;
      }
      return '<div class="fs-empty"><p>' + (number ? 'No ' + esc(number) + (on ? ' ' + esc(on) : '') + (used ? ' in this search' : '')
        : 'No runs match your ' + (used ? 'search' : 'filters')) + '</p>' + (used ? act('clear', 'CLEAR THE SEARCH') : '') + '</div>';
    }

    draw();
    return {
      get filter() { return filter; },
      matches: (run, f) => filterMatches(run, f || filter),
      inUse: f => filterInUse(f || filter),
      clear, draw, emptyHtml,
      // Another depot has other routes. Pay, times and swing stay.
      dropRoutes() { filter.fav = new Set(); filter.no = new Set(); filter.mode = 'any'; draw(); }
    };
  }

  // ---- Run / Block search (one numeric box) ----
  // Runs are 1-3 digits, blocks exactly 4.
  // While typing: every digit searches runs and blocks by prefix ("12" shows
  // run 12, run 120..129, block 1200..1299).
  // Once the number is final - 800 ms with no new digit, the keyboard's check
  // mark / Enter, leaving the box, or a whole block - it is an exact search:
  // 1-3 digits = that run only ("3" at Midvale = Run 3, not every 3xxx block),
  // 4 digits = that block. The keyboard closes then.
  const SETTLE_MS = 800;
  function numberBox(o) {
    const el = $('search-num'), row = $('type-row'), keyOf = o.key || runNoOf;
    let final = false, choice = '', timer = null;      // choice: the type the user tapped
    const digits = () => el.value.replace(/\D/g, '');
    function matchesAs(run, q, type) {
      if (type === 'run') return q.length <= 3 && (final ? runNoOf(run) === q : runNoOf(run).startsWith(q));
      return final ? q.length === 4 && blocksOf(run).includes(q) : blocksOf(run).some(b => b.startsWith(q));
    }
    // The Run / Block buttons above the results: which matched (with how many
    // runs), and which one is shown. No match = gray, can't be tapped.
    function types() {
      const q = digits();
      if (!q) return null;
      const n = { run: new Set(), block: new Set() };
      for (const r of o.pool()) for (const t of ['run', 'block']) if (matchesAs(r, q, t)) n[t].add(keyOf(r));
      const list = ['run', 'block'].map(t => ({ type: t, match: n[t].size > 0, n: n[t].size }));
      return { list, sel: PaTags.pickType(list, choice) };
    }
    // Nothing longer can follow: q is a run and no other run or block number
    // starts with it (e.g. "120" when there is no 120x block and no run 1200+).
    function isOnlyRun(q) {
      let run = false;
      for (const r of o.pool()) {
        const n = runNoOf(r);
        if (n === q) run = true;
        else if (n.startsWith(q)) return false;
        if (blocksOf(r).some(b => b.startsWith(q))) return false;
      }
      return run;
    }
    const stop = () => { clearTimeout(timer); timer = null; };
    // The number is final: exact search, keyboard closed.
    function settle() {
      stop();
      const was = final;
      final = !!digits();
      if (document.activeElement === el) el.blur();   // blur -> settle again, no-op
      if (final !== was) o.change();
    }
    el.addEventListener('input', () => {
      const q = digits().slice(0, 9);
      if (el.value !== q) el.value = q;
      stop();
      final = false;
      if (!q) choice = '';
      o.change();                                      // prefix results while typing
      if (!q) return;                                  // cleared: no timer, keyboard stays
      if ((q.length === 4 && o.pool().some(r => blocksOf(r).includes(q))) || isOnlyRun(q)) { settle(); return; }
      timer = setTimeout(settle, SETTLE_MS);
    });
    el.addEventListener('blur', settle);
    el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); settle(); } });
    row.addEventListener('click', e => {
      const b = e.target.closest('[data-pa-type]');
      if (!b || b.disabled) return;
      choice = b.dataset.paType;
      o.change();
    });
    return {
      digits,
      matcher() {
        const q = digits(), st = types();
        if (!st) return () => true;
        return st.sel ? r => matchesAs(r, q, st.sel) : r => matchesAs(r, q, 'run') || matchesAs(r, q, 'block');
      },
      drawTypes() {
        const st = types(), html = st ? PaTags.typeBar(st.list, st.sel) : '';
        if (row.innerHTML !== html) row.innerHTML = html;
        row.hidden = !st;
      },
      clear() { stop(); el.value = ''; final = false; choice = ''; },
      /** "Run 12" / "Block 9101" once the number is final, else ''. */
      notFound() {
        const q = digits();
        return !q || !final ? '' : q.length < 4 ? 'Run ' + q : q.length === 4 ? 'Block ' + q : 'run or block ' + q;
      }
    };
  }

  window.PaRunSearch = { create, numberBox, runRoutes, runNoOf, routesIn, RANGES };
})();
