// ==========================================================================
// My Run's PREFERENCES tab: what the operator likes to work. Every change is
// saved at once (pa-prefs.js); the Paddles page is colored and ranked by it.
//
//   const tab = mount(root, { getUser, getProfile });   tab.show();
// ==========================================================================
import * as S from './pa-schedule.js';
import { el, button } from './pa-swap-ui.js';

const DAYS = ['Weekday', 'Saturday', 'Sunday'];
const PAY_STEPS = Array.from({ length: 21 }, (_, i) => 5 + i / 2);          // 5 to 15 hours
const esc = s => window.PaTags.esc(s);

export function mount(root, o) {
  const P = window.PaPrefs, R = window.PaRunSearch.RANGES;
  let uid = '', prefs = P.empty(), depot = null, token = 0, runDay = 'Weekday', runMsg = '';

  async function show() {
    const user = o.getUser(), profile = o.getProfile();
    if (!user || !profile) return;
    const t = ++token;
    uid = user.uid;
    prefs = P.local(uid);
    if (depot && depot.key === profile.depotKey) draw(); else { depot = null; root.innerHTML = '<div class="gate">Loading your depot&rsquo;s routes&hellip;</div>'; }
    try {
      const d = depot || await loadDepot(profile);
      if (t !== token) return;
      depot = d;
      draw();
    } catch (_) {
      if (t !== token) return;
      root.innerHTML = '<div class="gate">Can&rsquo;t load your depot&rsquo;s paddles. Check your signal, then try again.</div>';
      root.firstChild.appendChild(button('pa-submit', 'Try again', show));
      return;
    }
    // Changed on another phone: take the newer one, unless they are already changing it here.
    const before = prefs.updatedAtMs, newest = await P.load(uid);
    if (t === token && prefs.updatedAtMs === before && newest.updatedAtMs !== before) { prefs = newest; draw(); }
  }

  /** The depot's runs this pick: { key, slug, runs (each with .day), routes }. */
  async function loadDepot(profile) {
    const { slug, district } = await S.slugFor(profile.depotKey, S.todayIso());
    if (!slug) throw new Error('no depot');
    const runs = [];
    await Promise.all(DAYS.filter(d => !district.days || district.days.includes(d)).map(async day => {
      const res = await fetch('data/' + slug + '/' + day.toLowerCase() + '.csv');
      if (!res.ok) return;
      S.parseCSV(await res.text()).forEach(r => { if (r.runno) runs.push({ ...r, day }); });
    }));
    if (!runs.length) throw new Error('no runs');
    return { key: profile.depotKey, slug, label: profile.depotLabel || profile.depotKey, runs,
      routes: [...new Set(window.PaRunSearch.routesIn(runs).map(P.routeKey))] };
  }

  // ---- drawing ----
  function draw() {
    // A route picked at another depot still counts, so it stays on the list.
    const routes = depot.routes.concat(Object.keys(prefs.routes).filter(r => !depot.routes.includes(r)));
    const chip = r => {
      const v = prefs.routes[r] || 0;
      return `<button type="button" class="pf-chip ${v > 0 ? 'green' : v < 0 ? 'red' : 'yellow'}" data-route="${esc(r)}"
        aria-label="Route ${esc(r)}: ${v > 0 ? 'I like it' : v < 0 ? 'I don’t like it' : 'in between'}">${esc(r)}</button>`;
    };
    const steps = (k, i) => k === 'pay' ? PAY_STEPS : R[k].steps[i];
    const name = (k, v) => k === 'pay' ? v + ' hr' : R[k].label(v);
    const range = k => {
      const [lo, hi] = R[k].ends || ['Min', 'Max'];
      const sel = i => `<select data-k="${k}" data-i="${i}" class="${prefs.ranges[k][i] != null ? 'set' : ''}"><option value="">${R[k].any || 'Any'}</option>`
        + steps(k, i).map(v => `<option value="${v}"${prefs.ranges[k][i] === v ? ' selected' : ''}>${name(k, v)}</option>`).join('') + '</select>';
      return `<fieldset class="fs-sec" data-range="${k}" aria-label="${R[k].title}"><h3>${R[k].title}</h3>
        <div class="fs-pair"><label>${lo}${sel(0)}</label><label>${hi}${sel(1)}</label></div>
        <p class="fs-err" role="alert"${bad(k) ? '' : ' hidden'}>${R[k].ends ? 'Earliest is after latest.' : 'Min is higher than max.'}</p></fieldset>`;
    };
    const mine = prefs.runs[depot.slug] || [];
    root.innerHTML = `<div class="card sect pf">
      <section class="fs-sec"><h3>Preferences</h3>
        <p class="pf-p">Pick what you like to work. On the Paddles page every run at ${esc(depot.label)} gets a color and a rank, number 1 is your best match.</p>
        <div class="pf-sum" id="pf-sum" role="status"></div></section>
      <section class="fs-sec"><h3>Routes</h3>
        <p class="pf-p">Tap a route to change its color.</p>
        <div class="pf-key"><span class="green">I like it</span><span class="yellow">In between</span><span class="red">Don&rsquo;t like it</span></div>
        <div class="fs-chips">${routes.map(chip).join('')}</div></section>
      <section class="fs-sec"><h3>Favorite runs</h3>
        <form class="pf-add" id="pf-add"><select id="pf-day" aria-label="Day">${DAYS.map(d => `<option${d === runDay ? ' selected' : ''}>${d}</option>`).join('')}</select>
          <input id="pf-run" type="text" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="Run #" aria-label="Run number"><button type="submit">Add</button></form>
        <p class="fs-err" id="pf-run-msg" role="alert"${runMsg ? '' : ' hidden'}>${esc(runMsg)}</p>
        <div class="fs-chips">${mine.map(k => { const [d, n] = k.split('|');
          return `<button type="button" class="fs-tag" data-unrun="${esc(k)}" aria-label="Remove run ${esc(n)} ${esc(d)}"><span>${esc(n)} ${esc(d)}</span><i aria-hidden="true">&times;</i></button>`; }).join('')}</div></section>
      ${P.RANGE_KEYS.map(range).join('')}
      <div class="pf-foot"><button type="button" class="fs-clear" id="pf-clear">Clear all</button><a class="fs-go" id="pf-go" href="index.html?sort=best">See my best paddles</a></div>
    </div>`;
    sum();
  }
  const bad = k => { const [a, b] = prefs.ranges[k]; return a != null && b != null && a > b && !R[k].wraps; };

  // How many runs come out green, yellow and red on each day.
  function sum() {
    const box = root.querySelector('#pf-sum'), on = P.isSet(prefs);
    root.querySelector('#pf-go').hidden = root.querySelector('#pf-clear').hidden = !on;
    box.innerHTML = !on ? '' : DAYS.map(day => {
      const seen = new Set(), n = { green: 0, yellow: 0, red: 0 };
      depot.runs.forEach(r => {
        if (r.day !== day || seen.has(r.runno)) return;
        seen.add(r.runno);
        const s = P.score(r, prefs, depot.slug);
        if (s) n[s.color]++;
      });
      return seen.size ? `<div><b>${day}</b>${Object.entries(n).map(([c, x]) => `<span class="${c}">${x} ${c}</span>`).join('')}</div>` : '';
    }).join('');
  }

  function changed(redraw) {
    P.save(uid, prefs);
    if (redraw) draw(); else sum();
  }

  root.addEventListener('click', e => {
    const b = e.target.closest('button, a');
    if (!b || !depot) return;
    if (b.dataset.route) {                                  // in between -> like -> don't like -> in between
      const r = b.dataset.route, v = prefs.routes[r] || 0;
      if (v === 0) prefs.routes[r] = 1; else if (v === 1) prefs.routes[r] = -1; else delete prefs.routes[r];
      const y = window.scrollY;
      changed(true);
      window.scrollTo(0, y);
      const again = [...root.querySelectorAll('[data-route]')].find(x => x.dataset.route === r);
      if (again) again.focus({ preventScroll: true });
    } else if (b.dataset.unrun) {
      const left = (prefs.runs[depot.slug] || []).filter(k => k !== b.dataset.unrun);
      if (left.length) prefs.runs[depot.slug] = left; else delete prefs.runs[depot.slug];
      runMsg = '';
      changed(true);
    } else if (b.id === 'pf-clear') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to clear'; return; }
      prefs = P.empty();
      runMsg = '';
      changed(true);
    } else if (b.id === 'pf-go') {
      // Paddles opens on the depot last looked at; these are for their own.
      try { localStorage.setItem('bt_depot', depot.label); } catch (_) {}
    }
  });
  root.addEventListener('change', e => {
    const s = e.target;
    if (s.id === 'pf-day') { runDay = s.value; return; }
    if (!s.dataset.k) return;
    prefs.ranges[s.dataset.k][s.dataset.i] = s.value === '' ? null : Number(s.value);
    s.classList.toggle('set', s.value !== '');
    root.querySelector(`[data-range="${s.dataset.k}"] .fs-err`).hidden = !bad(s.dataset.k);
    changed(false);
  });
  root.addEventListener('submit', e => {
    e.preventDefault();
    const n = root.querySelector('#pf-run').value.replace(/\D/g, ''), key = runDay + '|' + n;
    if (!n) return;
    if (!depot.runs.some(r => P.runKey(r) === key)) { runMsg = 'There is no run ' + n + ' on ' + runDay + ' at ' + depot.label + '.'; draw(); return; }
    runMsg = '';
    const list = prefs.runs[depot.slug] || (prefs.runs[depot.slug] = []);
    if (!list.includes(key)) list.push(key);
    changed(true);
  });

  return { show };
}
