// ==========================================================================
// My Run's PREFERENCES tab: what the operator likes to work. Opens locked, as
// a list of what is saved; Edit opens the form, and nothing changes until Save
// (deen, Dec 28 2026). The Paddles page is colored and ranked by it.
//
//   const tab = mount(root, { getUser, getProfile });   tab.show();
// ==========================================================================
import * as S from './pa-schedule.js';
import { button } from './pa-swap-ui.js';

const PAY_STEPS = Array.from({ length: 21 }, (_, i) => 5 + i / 2);          // 5 to 15 hours
const esc = s => window.PaTags.esc(s);
const copy = x => JSON.parse(JSON.stringify(x));

export function mount(root, o) {
  const P = window.PaPrefs, R = window.PaRunSearch.RANGES, DAYS = P.DAYS;
  // draft: what the form holds while editing, null while locked. held: the route being moved.
  let held = '';
  let uid = '', prefs = P.empty(), draft = null, day = 'Weekday', saved = false, depot = null, token = 0;

  async function show() {
    const user = o.getUser(), profile = o.getProfile();
    if (!user || !profile) return;
    const t = ++token;
    if (uid !== user.uid) draft = null;                    // someone else signed in
    uid = user.uid;
    prefs = P.local(uid);
    saved = false;
    if (depot && depot.key === profile.depotKey) draw(); else { depot = null; root.innerHTML = '<div class="gate">Loading your preferences&hellip;</div>'; }
    try {
      const d = depot || await loadDepot(profile);
      if (t !== token) return;
      depot = d;
    } catch (_) {
      if (t !== token) return;
      root.innerHTML = '<div class="gate">Can&rsquo;t load your depot&rsquo;s paddles. Check your signal, then try again.</div>';
      root.firstChild.appendChild(button('pa-submit', 'Try again', show));
      return;
    }
    // Changed on another phone: take the newer one, unless they just saved here.
    const before = prefs.updatedAtMs, waiting = P.load(uid);
    if (P.isSet(prefs) || draft) draw();
    const newest = await waiting;
    if (t !== token) return;
    if (prefs.updatedAtMs === before) prefs = newest;
    if (!draft) draw();
  }

  /** The depot's runs this pick: { key, label, runs (each with .day) }. */
  async function loadDepot(profile) {
    const { slug, district } = await S.slugFor(profile.depotKey, S.todayIso());
    if (!slug) throw new Error('no depot');
    const runs = [];
    await Promise.all(DAYS.filter(d => !district.days || district.days.includes(d)).map(async d => {
      const res = await fetch('data/' + slug + '/' + d.toLowerCase() + '.csv');
      if (!res.ok) return;
      const seen = new Set();
      S.parseCSV(await res.text()).forEach(r => { if (r.runno && !seen.has(r.runno)) { seen.add(r.runno); runs.push({ ...r, day: d }); } });
    }));
    if (!runs.length) throw new Error('no runs');
    return { key: profile.depotKey, label: profile.depotLabel || profile.depotKey, runs };
  }

  const cur = () => draft.days[draft.same ? 'all' : day];
  const isBad = (d, k) => { const [a, b] = d.ranges[k]; return a != null && b != null && a > b && !R[k].wraps; };
  const badDay = () => (draft.same ? ['all'] : DAYS).find(d => P.RANGE_KEYS.some(k => isBad(draft.days[d], k)));

  function draw() {
    // Nothing saved yet: straight to the form.
    if (!draft && !P.isSet(prefs)) draft = copy(prefs);
    if (draft) drawForm(); else drawList();
  }

  // ---- locked: what is saved ----
  function drawList() {
    root.innerHTML = `<div class="card sect pf">
      <section class="fs-sec"><h3>My preferences${saved ? ' <span class="pf-saved" role="status">Saved</span>' : ''}</h3>
        <p class="pf-p">Only you can see these. They stay when a new picking starts.</p>${P.listHtml(prefs)}</section>
      <section class="fs-sec"><h3>Runs at ${esc(depot.label)}</h3><div class="pf-sum">${sumHtml(prefs)}</div></section>
      <div class="pf-foot"><button type="button" class="fs-clear" data-act="edit">Edit</button>
        <a class="fs-go" data-act="best" href="index.html?sort=best">See my best paddles</a></div></div>`;
  }

  // ---- the form ----
  function drawForm() {
    const d = cur();
    const here = routesHere();
    fill(d, here);
    const places = P.places(d), last = places.last;
    const row = n => {
      const c = last === 1 ? 'yellow' : P.tone(places.worth(n));
      return `<div class="pf-row" data-to="${n}"><button type="button" class="pf-no" data-put="${n}" aria-label="Number ${n}">#${n}${last === 1 ? '<small>all same</small>' : n === 1 ? '<small>best</small>' : n === last ? '<small>last</small>' : ''}</button>
        <div class="fs-chips">${here.filter(r => d.routes[r] === n).map(r =>
          `<button type="button" class="pf-chip ${c}" data-route="${esc(r)}" aria-label="Route ${esc(r)}, number ${n}" aria-pressed="${r === held}">${esc(r)}</button>`).join('')}</div></div>`;
    };
    const gap = n => `<button type="button" class="pf-gap" data-to="new${n}" data-put="new${n}" aria-label="New number ${n} here"${held ? '' : ' tabindex="-1"'}></button>`;
    const drop = (n, t) => `<button type="button" class="pf-drop" data-to="new${n}" data-put="new${n}">${t}</button>`;
    const ladder = (last === 1 ? drop(1, 'Slide your best routes here') + '<div class="pf-gap off"></div>' : gap(1))
      + Array.from({ length: last }, (_, x) => (x ? gap(x + 1) : '') + row(x + 1)).join('')
      + '<div class="pf-gap off"></div>' + drop(last + 1, last === 1 ? 'Slide routes you don&rsquo;t like here' : 'Slide here for #' + (last + 1));
    const range = k => {
      const [lo, hi] = R[k].ends || ['Min', 'Max'], pay = k === 'pay';
      const sel = i => `<select data-k="${k}" data-i="${i}" class="${d.ranges[k][i] != null ? 'set' : ''}"><option value="">${R[k].any || 'Any'}</option>`
        + (pay ? PAY_STEPS : R[k].steps[i]).map(v => `<option value="${v}"${d.ranges[k][i] === v ? ' selected' : ''}>${pay ? v + ' hr' : R[k].label(v)}</option>`).join('') + '</select>';
      return `<fieldset class="fs-sec" data-range="${k}" aria-label="${R[k].title}"><h3>${R[k].title}</h3>
        <div class="fs-pair"><label>${lo}${sel(0)}</label><label>${hi}${sel(1)}</label></div>
        <p class="fs-err" role="alert"${isBad(d, k) ? '' : ' hidden'}>${R[k].ends ? 'Earliest is after latest.' : 'Min is higher than max.'}</p></fieldset>`;
    };
    const seg = (attr, list, on) => `<div class="pf-seg">${list.map(([v, t]) => `<button type="button" ${attr}="${v}" aria-pressed="${v === on}">${t}</button>`).join('')}</div>`;
    root.innerHTML = `<div class="card sect pf">
      <section class="fs-sec"><h3>${P.isSet(prefs) ? 'Edit my preferences' : 'Set my preferences'}</h3>
        <p class="pf-p">On the Paddles page every run gets a color and a rank by these. Number 1 is your best match.</p>
        ${seg('data-same', [['1', 'Same for all days'], ['0', 'Different by day']], draft.same ? '1' : '0')}
        ${draft.same ? '' : seg('data-day', DAYS.map(x => [x, x]), day)}
        <div class="pf-sum" id="pf-sum" role="status"></div></section>
      <section class="fs-sec"><h3>Routes${draft.same ? '' : ' on ' + day}</h3>
        <p class="pf-p">Best on top, the ones you don&rsquo;t like at the bottom. Slide a route up or down. Routes in the same row are equal for you.</p>
        <div class="pf-ladder${held ? ' moving' : ''}" id="pf-ladder">${ladder}</div></section>
      ${P.RANGE_KEYS.map(range).join('')}
      <button type="button" class="pf-clear" data-act="clear">Clear ${draft.same ? 'all' : day}</button>
      <div class="pf-foot pf-stick">${P.isSet(prefs) ? '<button type="button" class="fs-clear" data-act="cancel">Cancel</button>' : ''}<button type="button" class="fs-go" data-act="save">Save</button></div></div>`;
    sync();
  }
  // Counts, and Save only when no range is upside down.
  function sync() {
    root.querySelector('#pf-sum').innerHTML = sumHtml(draft);
    const wrong = badDay(), b = root.querySelector('[data-act="save"]');
    b.disabled = !!wrong;
    b.textContent = wrong && wrong !== 'all' && wrong !== day ? 'Check ' + wrong : 'Save';
  }

  // How many runs come out green, yellow and red on each day.
  function sumHtml(p) {
    return DAYS.map(d => {
      const n = { green: 0, yellow: 0, red: 0 };
      depot.runs.forEach(r => { const s = r.day === d && P.score(r, p); if (s) n[s.color]++; });
      return n.green + n.yellow + n.red ? `<div><b>${d}</b>${Object.entries(n).map(([c, x]) => `<span class="${c}">${x} ${c}</span>`).join('')}</div>` : '';
    }).join('');
  }

  // ---- ranking the routes ----
  /** This day's routes at the depot. */
  const routesHere = () => [...new Set(window.PaRunSearch.routesIn(depot.runs.filter(r => draft.same || r.day === day)).map(P.routeKey))];
  // A row left empty closes up: 1, 2, 3 with no holes.
  function closeUp(d) {
    const used = [...new Set(Object.values(d.routes))].sort((a, b) => a - b);
    for (const k in d.routes) d.routes[k] = used.indexOf(d.routes[k]) + 1;
  }
  // Every route of the depot gets a place, so the list is whole. One never placed
  // (new this pick) goes to the middle; one not at the depot now is put aside.
  function fill(d, here) {
    const { last, worth } = P.places(d);
    const near = w => { let best = 1; for (let n = 2; n <= last; n++) if (Math.abs(worth(n) - w) < Math.abs(worth(best) - w)) best = n; return best; };
    const next = {};
    here.forEach(r => { next[r] = d.routes[r] || d.mid || near(r in d.kept ? d.kept[r] : 0.5); });
    if (last > 1) for (const r in d.routes) if (!here.includes(r)) d.kept[r] = worth(d.routes[r]);
    here.forEach(r => { delete d.kept[r]; });
    d.routes = next; d.mid = null;
    closeUp(d);
  }
  // to: '2' that row, 'new2' a new number 2 (the ones from 2 on move down).
  function place(r, to) {
    const d = cur(), set = d.routes;
    delete set[r];
    if (to.startsWith('new')) {
      const n = Number(to.slice(3));
      Object.keys(set).forEach(k => { if (set[k] >= n) set[k]++; });
      set[r] = n;
    } else set[r] = Number(to);
    closeUp(d);
  }

  // Sliding a route: it follows the finger, the row (or the line between two
  // rows) under it lights up, and the page scrolls near the top and bottom.
  let drag = null, justDragged = false;
  function aim() {
    const at = document.elementFromPoint(drag.x, drag.y), hit = at && at.closest('#pf-ladder [data-to]');
    if (hit === drag.over) return;
    if (drag.over) drag.over.classList.remove('over');
    drag.over = hit;
    if (hit) hit.classList.add('over');
  }
  function follow() {
    if (!drag || !drag.ghost) return;
    const head = 130, foot = window.innerHeight - 110;
    const by = drag.y < head ? drag.y - head : drag.y > foot ? drag.y - foot : 0;
    if (by) { window.scrollBy(0, Math.max(-14, Math.min(14, by / 4))); aim(); }
    drag.frame = requestAnimationFrame(follow);
  }
  function endDrag(drop) {
    if (!drag) return;
    const { chip, ghost, over, frame } = drag, r = chip.dataset.route;
    drag = null;
    if (!ghost) return;
    cancelAnimationFrame(frame);
    ghost.remove();
    justDragged = true;                                     // the click that follows is not a tap
    setTimeout(() => { justDragged = false; }, 60);
    if (drop && over) place(r, over.dataset.to);
    keepPlace(drawForm);
  }
  root.addEventListener('pointerdown', e => {
    const chip = e.target.closest('[data-route]');
    if (!draft || !chip || drag || e.button) return;
    drag = { chip, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, ghost: null, over: null };
  });
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.ghost) {
      if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 7) return;
      held = '';
      const box = drag.chip.getBoundingClientRect(), g = drag.chip.cloneNode(true);
      g.removeAttribute('data-route');
      g.classList.add('pf-ghost');
      g.style.width = box.width + 'px';
      document.body.appendChild(g);
      drag.ghost = g; drag.dx = drag.x0 - box.left; drag.dy = drag.y0 - box.top;
      drag.chip.classList.add('gone');
      root.querySelector('#pf-ladder').classList.add('moving');
      drag.frame = requestAnimationFrame(follow);
    }
    drag.ghost.style.transform = `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px)`;
    aim();
  });
  window.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) endDrag(true); });
  window.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) endDrag(false); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') endDrag(false); });

  const keepPlace = f => { const y = window.scrollY; f(); window.scrollTo(0, y); };
  const ACTS = {
    edit() { draft = copy(prefs); held = ''; saved = false; draw(); window.scrollTo(0, 0); },
    cancel() { draft = null; draw(); window.scrollTo(0, 0); },
    save() {
      prefs = draft; draft = null; held = '';
      P.save(uid, prefs);
      saved = true; draw(); window.scrollTo(0, 0);
    },
    clear() { draft.days[draft.same ? 'all' : day] = P.empty().days.all; keepPlace(draw); },
    // Paddles opens on the depot last looked at; these are for their own.
    best() { try { localStorage.setItem('bt_depot', depot.label); } catch (_) {} }
  };
  root.addEventListener('click', e => {
    if (justDragged) return;
    const b = e.target.closest('button, a') || (held && e.target.closest('.pf-row') && e.target.closest('.pf-row').querySelector('[data-put]'));
    if (!b || !depot) return;
    if (b.dataset.act) { ACTS[b.dataset.act](); return; }
    if (!draft) return;
    let again = '';
    if (b.dataset.route && !held) {                         // tap a route, then a row
      held = b.dataset.route;
      again = `[data-route="${CSS.escape(held)}"]`;
    } else if (b.dataset.route || b.dataset.put) {
      if (!held) return;
      const r = held;
      const to = b.dataset.put || b.closest('[data-to]').dataset.to;
      held = '';
      if (b.dataset.route !== r) place(r, to);
      again = `[data-route="${CSS.escape(r)}"]`;
    } else if (b.dataset.day) {
      day = b.dataset.day; held = '';
      again = `[data-day="${day}"]`;
    } else if (b.dataset.same) {
      draft.same = b.dataset.same === '1'; held = '';
      // Days not set apart before start from what counts for all days, so nothing is lost.
      if (!draft.same && !DAYS.some(d => P.daySet(draft.days[d]))) DAYS.forEach(d => { draft.days[d] = copy(draft.days.all); });
      again = `[data-same="${b.dataset.same}"]`;
    } else return;
    keepPlace(drawForm);
    const el = root.querySelector(again);
    if (el) el.focus({ preventScroll: true });
  });
  root.addEventListener('change', e => {
    const s = e.target;
    if (!draft || !s.dataset.k) return;
    cur().ranges[s.dataset.k][s.dataset.i] = s.value === '' ? null : Number(s.value);
    s.classList.toggle('set', s.value !== '');
    root.querySelector(`[data-range="${s.dataset.k}"] .fs-err`).hidden = !isBad(cur(), s.dataset.k);
    sync();
  });

  return { show };
}
