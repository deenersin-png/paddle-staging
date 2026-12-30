// ==========================================================================
// Paddle App — first-run setup, the only thing between a new account and a
// working schedule.
//
// Creating the account asks for an email and a password and nothing else, so
// everything the app needs to be useful is asked here instead, in three
// steps: who you are (depot + driver type), your runs, and then, only if they
// want to, their vacation weeks (deen, Dec 28: runs first, vacation is asked
// last and can wait). The runs step is shaped by the driver type, because the three kinds
// of operator know their work in completely different units:
//
//   Regular   one set of runs for the whole pick — ask the days off, the
//             weekday run, and the Saturday / Sunday runs only when those
//             days are worked.
//   Holddown  the same questions, but a holddown does not cover the whole
//             pick: it is held for this week, next week, or until dispatch
//             changes it.
//   Slate     day by day. Ask today and tomorrow, plus a whole week when
//             they are covering someone (a sick run), this week or next.
//
// Nothing is written until the last step, and the PROFILE is written last of
// all: a profile with a depot and a driver type is what marks setup as
// finished, so an abandoned run-through leaves the operator back here rather
// than in a half-built account.
// ==========================================================================

import * as S from './pa-schedule.js';
import * as A from './pa-assignments.js';
import * as E from './pa-edit-sheet.js';
import * as SR from './pa-short-runs.js';
import { saveProfile } from './pa-store.js';

export const DRIVER_TYPES = [
  { id: 'regular', label: 'REGULAR',  blurb: 'You hold the same runs for the whole pick.' },
  { id: 'relief',  label: 'HOLDDOWN', blurb: 'You hold runs by the week until dispatch changes them.' },
  { id: 'slate',   label: 'SLATE',    blurb: 'Dispatch gives you your runs day by day.' }
];

/** Setup is finished once the profile knows the depot and the driver type. */
export function needsSetup(profile) {
  return !profile || !profile.depotKey || !profile.driverType;
}

/** A set-up account must also hold a run: a pattern, or a day with a run number. */
export function hasRuns(state) {
  return state.patterns.length > 0 || [...state.assignments.values()].some(a => a && a.runNo);
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const DRAFT_PREFIX = 'pa_setup_v1_';

// ---- styles ---------------------------------------------------------------
// Scoped to .pa-su so the wizard can live on any page without touching it.

function css() {
  if (document.getElementById('pa-setup-css')) return;
  const st = el('style'); st.id = 'pa-setup-css';
  st.textContent = `
  .pa-su{max-width:560px;margin:0 auto}
  .pa-su-steps{display:flex;gap:6px;margin-bottom:14px}
  .pa-su-step{flex:1 1 0;height:3px;border-radius:2px;background:var(--pa-line2)}
  .pa-su-step.on{background:var(--pa-amber)}
  .pa-su-h{font-family:var(--pa-mono);font-size:17px;font-weight:600;color:var(--pa-bright);letter-spacing:.02em}
  .pa-su-sub{font-family:var(--pa-sans);font-size:13px;color:var(--pa-mid);margin:6px 0 16px;line-height:1.5}
  .pa-su-opts{display:flex;flex-direction:column;gap:8px;margin-bottom:6px}
  .pa-su-opt{display:block;width:100%;text-align:left;padding:12px 14px;background:var(--pa-ink);border:1px solid var(--pa-line2);
    border-radius:var(--pa-radius);color:var(--pa-text);cursor:pointer}
  .pa-su-opt:hover{border-color:var(--pa-line3)}
  .pa-su-opt.on{border-color:var(--pa-amber);background:var(--pa-amber-dim)}
  .pa-su-opt b{display:block;font-family:var(--pa-mono);font-size:13px;font-weight:600;letter-spacing:.08em;color:var(--pa-bright)}
  .pa-su-opt.on b{color:var(--pa-amber)}
  .pa-su-opt span{display:block;font-family:var(--pa-sans);font-size:12px;color:var(--pa-mid);margin-top:3px;line-height:1.4}
  .pa-su-days{display:flex;gap:5px;flex-wrap:nowrap}
  .pa-su-day{flex:1 1 0;min-width:0;padding:8px 0;background:var(--pa-ink);border:1px solid var(--pa-line2);border-radius:var(--pa-radius);
    color:var(--pa-mid);font-family:var(--pa-mono);font-size:11px;font-weight:600;letter-spacing:.04em;cursor:pointer;text-align:center}
  .pa-su-day small{display:block;font-size:9px;font-weight:400;letter-spacing:.06em;color:var(--pa-dim);margin-top:3px}
  .pa-su-day.off{border-color:rgba(245,166,35,.35);background:var(--pa-amber-dim);color:var(--pa-amber)}
  .pa-su-day.off small{color:var(--pa-amber)}
  /* week calendar: a tap anywhere in a week takes the week */
  .pa-cal{border:1px solid var(--pa-line);border-radius:var(--pa-radius);padding:10px}
  .pa-cal-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
  .pa-cal-title{font-family:var(--pa-mono);font-size:13px;font-weight:600;letter-spacing:.04em;color:var(--pa-bright)}
  .pa-cal-nav{width:34px;height:34px;background:none;border:1px solid var(--pa-line2);border-radius:var(--pa-radius);
    color:var(--pa-mid);font-size:18px;line-height:1;cursor:pointer}
  .pa-cal-nav:hover:not(:disabled){color:var(--pa-amber);border-color:var(--pa-line3)}
  .pa-cal-nav:disabled{opacity:.3;cursor:default}
  .pa-cal-dow{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;margin-bottom:4px}
  .pa-cal-dow span{text-align:center;font-family:var(--pa-mono);font-size:9px;font-weight:600;letter-spacing:.08em;color:var(--pa-dim)}
  .pa-cal-dow span.sun{color:var(--pa-amber)}
  .pa-cal-row{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;border-radius:var(--pa-radius);margin-bottom:2px}
  .pa-cal-row.on{background:var(--pa-amber-dim)}
  .pa-cal-row.tap{cursor:pointer}
  @media (hover:hover){.pa-cal-row.tap:hover{background:var(--pa-amber-dim)}}
  .pa-vac-n{font-family:var(--pa-sans);font-size:15px;font-weight:600;color:var(--pa-bright);margin:12px 0 4px}
  .pa-vac-r{font-family:var(--pa-sans);font-size:13px;color:var(--pa-mid);margin-bottom:10px}
  .pa-vac-q{border:1px solid var(--pa-line2);border-left:4px solid var(--pa-amber);border-radius:8px;background:var(--pa-amber-dim);padding:14px;margin:12px 0}
  .pa-vac-q b{display:block;font-family:var(--pa-sans);font-size:17px;color:var(--pa-bright);line-height:1.35}
  .pa-vac-q p{font-family:var(--pa-sans);font-size:14px;color:var(--pa-text);line-height:1.45;margin:6px 0 12px}
  .pa-vac-q .pa-su-nav{margin-top:0}.pa-vac-q .pa-su-nav > button{flex:1 1 0;margin:0}
  /* the question is answered before anything else can be pressed */
  :has(> .pa-vac .pa-vac-q) ~ .pa-su-nav,:has(.pa-vac-q) ~ .se-foot{display:none}
  .pa-vac .win.moving{background:var(--pa-amber-dim)}
  .pa-cal-row.hand .pa-cal-sun{box-shadow:inset 0 -3px 0 var(--pa-red)}
  .pa-cal-d{text-align:center;padding:10px 0;font-family:var(--pa-mono);font-size:12px;color:var(--pa-mid)}
  .pa-cal-d.out{opacity:.35}
  .pa-cal-d.today{color:var(--pa-bright);font-weight:600}
  .pa-cal-sun{padding:10px 0;font-family:var(--pa-mono);font-size:12px;font-weight:600;color:var(--pa-text);
    background:var(--pa-ink);border:1px solid var(--pa-line2);border-radius:var(--pa-radius);cursor:pointer}
  .pa-cal-sun:hover:not(:disabled){border-color:var(--pa-amber);color:var(--pa-amber)}
  .pa-cal-sun.out{opacity:.5}
  .pa-cal-sun.today{border-color:var(--pa-line3)}
  .pa-cal-sun:disabled{opacity:.25;cursor:default}
  .pa-cal-row.on .pa-cal-sun{background:var(--pa-amber);border-color:var(--pa-amber);color:var(--pa-ink)}
  .pa-cal-row.on .pa-cal-d{color:var(--pa-amber)}
  .pa-cal-d.hol,.pa-cal-sun.hol{background:#e3f4e9;color:#12753a;font-weight:700;border-radius:6px;box-shadow:inset 0 -3px 0 #12753a}
  .pa-cal-d.alt,.pa-cal-sun.alt{background:#fde8eb;color:#c8102e;font-weight:700;border-radius:6px;box-shadow:inset 0 -3px 0 #c8102e}
  .pa-cal-d.hol.alt,.pa-cal-sun.hol.alt{background:linear-gradient(135deg,#e3f4e9 50%,#fde8eb 50%);box-shadow:inset 0 -3px 0 #c8102e}
  .pa-cal-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-top:8px;font-family:var(--pa-sans);font-size:13px;color:var(--pa-mid)}
  .pa-cal-legend span{display:inline-flex;align-items:center;gap:5px}
  .pa-cal-legend span::before{content:"";width:12px;height:12px;border-radius:3px}
  .pa-cal-legend span.hol::before{background:#e3f4e9;box-shadow:inset 0 -3px 0 #12753a}
  .pa-cal-legend span.alt::before{background:#fde8eb;box-shadow:inset 0 -3px 0 #c8102e}
  .pa-cal-legend a{margin-left:auto;color:var(--pa-blue,#0b4ea2);font-weight:600}
  .pa-su-nav{display:flex;gap:8px;margin-top:18px}
  .pa-su-nav .pa-submit{margin-top:0}
  .pa-su-nav .pa-ghost{width:auto;flex:0 0 auto;padding-left:18px;padding-right:18px}
  .pa-su-nav .pa-submit{flex:1 1 auto}
  .pa-su-note{font-family:var(--pa-sans);font-size:12px;color:var(--pa-dim);line-height:1.5;margin-top:10px}
  .pa-su-sum{font-family:var(--pa-mono);font-size:12px;color:var(--pa-mid);border:1px solid var(--pa-line);border-radius:var(--pa-radius);
    padding:12px 14px;margin-top:12px;line-height:1.9}
  .pa-su-sum b{color:var(--pa-amber);font-weight:600}
  .pa-su-link{background:none;border:none;padding:0;margin-top:2px;color:var(--pa-mid);font-family:var(--pa-mono);font-size:11px;
    text-decoration:underline;cursor:pointer}
  .pa-su-link:hover{color:var(--pa-amber)}`;
  document.head.appendChild(st);
}

// ---- draft ----------------------------------------------------------------
// Setup is several screens long and phones lock. The answers so far live on
// the device until the last step writes them, so a locked screen or a closed
// tab does not mean starting again.

function loadDraft(uid) {
  try {
    const j = JSON.parse(localStorage.getItem(DRAFT_PREFIX + uid) || 'null');
    if (j && j.offDays) j.offDays = new Set(j.offDays);
    return j;
  } catch (_) { return null; }
}
function saveDraft(uid, w) {
  try {
    // The answers only — the season and the depot list are reloaded, not kept.
    const { depotKey, depotLabel, driverType, vacAllowance, vacWeeks, runs, perDay, scope, slate, shortRuns, alt } = w;
    localStorage.setItem(DRAFT_PREFIX + uid, JSON.stringify({
      depotKey, depotLabel, driverType, vacAllowance, vacWeeks, runs, perDay, scope, slate, shortRuns, alt,
      offDays: [...w.offDays]
    }));
  } catch (_) {}
}
function clearDraft(uid) { try { localStorage.removeItem(DRAFT_PREFIX + uid); } catch (_) {} }

// ---- the wizard -----------------------------------------------------------

/**
 * Render setup into `node`.
 * @param node      container, emptied and owned by the wizard
 * @param user      the signed-in Firebase user
 * @param profile   whatever profile exists (may be null)
 * @param onDone    called with the saved profile once setup finishes
 * @param runsOnly  the account is set up but holds no run: ask the runs step
 *                  alone, with the depot and driver type from the profile
 */
export async function openSetup(node, { user, profile, overrides, onDone, runsOnly = false }) {
  css();
  const today = S.todayIso();
  const ov = overrides || {};
  const draft = loadDraft(user.uid) || {};
  const w = {
    step: runsOnly ? 1 : 0,
    vacAsked: false,       // said yes to adding vacation now
    depotKey:   runsOnly ? profile.depotKey : draft.depotKey || (profile && profile.depotKey) || '',
    depotLabel: runsOnly ? profile.depotLabel : draft.depotLabel || (profile && profile.depotLabel) || '',
    driverType: runsOnly ? profile.driverType : draft.driverType || '',
    vacAllowance: draft.vacAllowance != null ? draft.vacAllowance : null,
    vacWeeks:   (Array.isArray(draft.vacWeeks) ? draft.vacWeeks : []).filter(v => /^\d{4}-\d{2}-\d{2}$/.test(v)),
    offDays:    draft.offDays instanceof Set ? draft.offDays : new Set([0, 6]),
    runs:       draft.runs || { weekday: '', saturday: '', sunday: '' },
    perDay:     draft.perDay || null,
    // Short runs by kind of day (districts with short runs): a weekday one
    // goes with every weekday run, a Saturday / Sunday one with that run.
    shortRuns:  { weekday: draft.shortRun || '', saturday: '', sunday: '', ...(draft.shortRuns || {}) },
    scope:      draft.scope || null,
    // A different run on SEPTA's alternate weekdays: has null = not answered.
    alt:        draft.alt || { has: null, run: '' },
    slate:      draft.slate || { today: '', todayRun: '', tomorrow: '', tomorrowRun: '', week: 'none' },
    // Filled in from the pick sheet; the runs step needs the pick it is filling.
    season: null, depots: []
  };

  // Attach in the background: nothing is written before the last step, but
  // the save must not then wait on a first connection.
  if (!A.isAttached()) A.attach(user.uid).catch(() => {});

  const seasonsIn = S.loadSeasons()
    .then(async seasons => {
      w.season = S.seasonFor(seasons, today);
      w.depots = w.season ? await S.loadManifest(w.season) : [];
      if (w.step === 0) draw();            // never redraw under someone mid-answer
    })
    .catch(() => {});

  const root = el('div', 'pa-su pa-root');
  node.textContent = '';
  node.appendChild(root);

  const STEPS = runsOnly ? ['Your runs'] : ['You', 'Your runs', 'Vacation'];

  function draw() {
    root.textContent = '';
    const bar = el('div', 'pa-su-steps');
    STEPS.forEach((_, i) => bar.appendChild(el('div', 'pa-su-step' + (i <= w.step - (runsOnly ? 1 : 0) ? ' on' : ''))));
    root.appendChild(bar);
    [stepWho, stepRuns, stepVacation, stepSaving][w.step](root);
    saveDraft(user.uid, w);
  }

  function nav(parent, { next, nextLabel, back, disabled }) {
    const row = el('div', 'pa-su-nav');
    if (back) {
      const b = el('button', 'pa-ghost', 'Back'); b.type = 'button';
      b.addEventListener('click', back);
      row.appendChild(b);
    }
    const n = el('button', 'pa-submit', nextLabel || 'Next'); n.type = 'button';
    n.disabled = !!disabled;
    n.addEventListener('click', next);
    row.appendChild(n);
    parent.appendChild(row);
    return n;
  }

  // ---- step 1: depot + driver type ----------------------------------------

  function stepWho(parent) {
    parent.appendChild(el('div', 'pa-su-h', 'Where do you work?'));
    parent.appendChild(el('div', 'pa-su-sub', 'Your depot decides which paddle your run numbers come from.'));

    const f = el('div', 'pa-field');
    f.appendChild(el('label', 'pa-label', 'Home depot'));
    const sel = el('select', 'pa-select');
    const o0 = el('option', null, 'Choose your depot…'); o0.value = ''; sel.appendChild(o0);
    depotOptions(w.depots).forEach(d => {
      const o = el('option', null, d.label); o.value = d.key;
      if (d.key === w.depotKey) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', () => {
      w.depotKey = sel.value;
      w.depotLabel = sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '';
      saveDraft(user.uid, w);
      go.disabled = !ready();
    });
    f.appendChild(sel);
    parent.appendChild(f);

    parent.appendChild(el('label', 'pa-label', 'What kind of operator are you?'));
    const opts = el('div', 'pa-su-opts');
    DRIVER_TYPES.forEach(dt => {
      const b = el('button', 'pa-su-opt' + (dt.id === w.driverType ? ' on' : '')); b.type = 'button';
      b.append(el('b', null, dt.label), el('span', null, dt.blurb));
      b.addEventListener('click', () => {
        w.driverType = dt.id;
        [...opts.children].forEach(c => c.classList.remove('on'));
        b.classList.add('on');
        saveDraft(user.uid, w);
        go.disabled = !ready();
      });
      opts.appendChild(b);
    });
    parent.appendChild(opts);

    const ready = () => !!w.depotKey && !!w.driverType;
    const go = nav(parent, { next: () => { w.step = 1; draw(); }, disabled: !ready() });
  }

  // ---- step 2: runs -------------------------------------------------------

  function stepRuns(parent) {
    const isSlate = w.driverType === 'slate';
    const isRegular = w.driverType === 'regular';
    parent.appendChild(el('div', 'pa-su-h', 'Your runs'));
    if (runsOnly) parent.appendChild(el('div', 'pa-su-sub', 'Your account has no runs yet. Add them to start using the app.'));
    parent.appendChild(el('div', 'pa-su-sub', isRegular
      ? 'Your pick fills in every week by itself once the app knows it.'
      : isSlate
        ? 'Whatever dispatch has given you so far. Add the rest as you get it.'
        : 'What you are holding right now. Enter the next one when dispatch changes it.'));

    const msg = el('div', 'msgline');
    if (isSlate) slateFields(parent, msg); else weekFields(parent, msg, isRegular);
    parent.appendChild(msg);
    parent.oninput = () => { msg.textContent = ''; };      // answering clears the complaint

    nav(parent, {
      back: runsOnly ? null : () => { w.step = 0; draw(); },
      nextLabel: runsOnly ? 'Finish' : 'Next',
      next: () => {
        const problem = validate(w, msg);
        if (problem) { msg.textContent = problem; msg.className = 'msgline err'; return; }
        w.step = runsOnly ? 3 : 2; draw();
      }
    });
  }

  /** Days off + runs: the Regular and Holddown questions, and the Slate's
   *  week when they are covering someone. The Slate has already said which
   *  weeks it covers, so it passes withScope false. */
  function weekFields(parent, msg, isRegular, withScope = true) {
    parent.appendChild(el('label', 'pa-label', 'Which days are you off?'));
    const days = el('div', 'pa-su-days');
    parent.appendChild(days);
    parent.appendChild(el('div', 'hint', 'Tap the days you do not work.'));

    const runsWrap = el('div'); runsWrap.style.marginTop = '14px';
    const altWrap = el('div'); altWrap.style.marginTop = '14px';
    parent.append(runsWrap, altWrap);

    function drawDays() {
      days.textContent = '';
      for (let i = 0; i < 7; i++) {
        const off = w.offDays.has(i);
        const b = el('button', 'pa-su-day' + (off ? ' off' : '')); b.type = 'button';
        b.append(document.createTextNode(S.DAY_SHORT[i].toUpperCase()), el('small', null, off ? 'OFF' : 'WORK'));
        b.addEventListener('click', () => {
          off ? w.offDays.delete(i) : w.offDays.add(i);
          if (w.perDay) delete w.perDay[i];
          drawDays(); drawRuns(); saveDraft(user.uid, w);
        });
        days.appendChild(b);
      }
    }

    // "Do you have a different run on alternate days?" Asked only while the
    // depot has alternate days ahead that these answers cover.
    let altToken = 0;
    async function drawAlt() {
      const my = ++altToken;
      let dates = [];
      try { dates = await altDatesFor(w, today); } catch (_) {}
      if (my !== altToken) return;
      w.altDates = dates;
      altWrap.textContent = '';
      if (!dates.length) return;
      altWrap.appendChild(el('label', 'pa-label', 'Do you have a different run on alternate days?'));
      altWrap.appendChild(el('div', 'hint', 'Days SEPTA runs its alternate weekday schedule. Still to come: ' + dates.map(d => S.fmtDate(d)).join(', ') + '.'));
      const seg = el('div', 'pa-seg'), more = el('div'); more.style.marginTop = '10px';
      [[false, 'NO, SAME RUN'], [true, 'YES']].forEach(([v, lab]) => {
        const b = el('button', 'pa-seg-btn' + (w.alt.has === v ? ' pa-on' : ''), lab); b.type = 'button';
        b.addEventListener('click', () => {
          w.alt.has = v;
          [...seg.children].forEach(c => c.classList.remove('pa-on'));
          b.classList.add('pa-on');
          drawAltRun(); saveDraft(user.uid, w);
        });
        seg.appendChild(b);
      });
      altWrap.append(seg, more);
      function drawAltRun() {
        more.textContent = '';
        if (w.alt.has === true) runField(more, { label: 'Alternate run #', dayType: 'weekday', date: dates[0], get: () => w.alt.run, set: v => { w.alt.run = v; } });
        else if (w.alt.has === false) more.appendChild(el('div', 'hint', 'Your weekday run number is used, with its alternate paddle.'));
      }
      drawAltRun();
    }

    function drawRuns() {
      drawAlt();
      runsWrap.textContent = '';
      const weekdays = [1, 2, 3, 4, 5].filter(i => !w.offDays.has(i));
      // A Regular pick has ONE weekday run for every weekday worked; a swap
      // or an off-day run is changed later, one day at a time.
      if (isRegular && w.perDay) {
        w.runs.weekday = w.runs.weekday || weekdays.map(i => w.perDay[i]).find(Boolean) || '';
        w.perDay = null;
      }
      if (!weekdays.length && w.offDays.has(0) && w.offDays.has(6)) {
        runsWrap.appendChild(el('div', 'hint', 'Every day is marked off — tap at least one working day above.'));
        return;
      }
      if (weekdays.length) {
        // The short-run chooser below lists only short runs clear of these
        // runs' times, so it is looked at again after each change.
        let ch = null, chT;
        const again = () => { clearTimeout(chT); chT = setTimeout(() => ch && ch.refresh(), 600); };   // weekday chooser
        if (w.perDay) {
          weekdays.forEach(i => runField(runsWrap, {
            label: S.DAY_NAMES[i] + ' run #', dayType: 'weekday',
            get: () => w.perDay[i] || '', set: v => { w.perDay[i] = v; again(); }
          }));
        } else {
          runField(runsWrap, {
            label: 'Weekday run # · ' + weekdays.map(i => S.DAY_SHORT[i]).join(' '), dayType: 'weekday',
            get: () => w.runs.weekday, set: v => { w.runs.weekday = v; again(); }
          });
        }
        if (isRegular) {
          runsWrap.appendChild(el('div', 'hint', 'The same run on all ' + weekdays.length + ' weekday' + (weekdays.length === 1 ? '' : 's') + ' you work. A swap or a run on an off day: change that day later on its own.'));
        } else {
          const t = el('button', 'pa-su-link', w.perDay ? 'Same run every weekday' : 'Different run on some weekdays?');
          t.type = 'button';
          t.addEventListener('click', () => {
            if (w.perDay) w.perDay = null;
            else { w.perDay = {}; weekdays.forEach(i => { w.perDay[i] = w.runs.weekday || ''; }); }
            drawRuns(); saveDraft(user.uid, w);
          });
          runsWrap.appendChild(t);
        }
        // Districts with short runs: guide the operator to add theirs.
        ch = shortFor('weekday', () => (w.perDay ? weekdays.map(i => w.perDay[i]) : [w.runs.weekday]));
      }
      for (const [i, dt, label] of [[6, 'saturday', 'Saturday run #'], [0, 'sunday', 'Sunday run #']]) {
        if (w.offDays.has(i)) continue;
        let c = null, t;
        runField(runsWrap, { label, dayType: dt, get: () => w.runs[dt], set: v => { w.runs[dt] = v; clearTimeout(t); t = setTimeout(() => c && c.refresh(), 600); } });
        c = shortFor(dt, () => [w.runs[dt]]);
      }
      // One short-run chooser for a kind of day; it shows itself only where
      // the district allows short runs and that day's paddle has some.
      function shortFor(dt, regular) {
        const c = E.shortRunChooser({
          depotKey: w.depotKey, dayType: dt, iso: (w.season && w.season.start) || today, value: w.shortRuns[dt],
          exclude: () => regular().filter(Boolean),
          onChange: x => { w.shortRuns[dt] = x; saveDraft(user.uid, w); }
        });
        c.node.style.marginTop = '12px';
        runsWrap.appendChild(c.node);
        return c;
      }
    }

    drawDays(); drawRuns();

    // Holddown: the relief packages the depot publishes fill the whole week.
    if (!isRegular) {
      const pkg = el('div', 'pa-field'); pkg.style.marginTop = '14px';
      parent.appendChild(pkg);
      E.slugForDate(w.depotKey, today)
        .then(({ slug }) => (slug ? S.loadReliefPackages(slug) : new Map()))
        .then(pk => {
          if (!pk || !pk.size) return;
          pkg.appendChild(el('label', 'pa-label', 'Or fill it from a relief package'));
          const sel = el('select', 'pa-select');
          const o0 = el('option', null, 'Choose a package…'); o0.value = ''; sel.appendChild(o0);
          for (const [id, d] of pk) {
            const o = el('option', null, 'Relief ' + id + ' · ' + S.DAY_NAMES.map(n => d[n.toLowerCase()] || 'off').join(' '));
            o.value = id; sel.appendChild(o);
          }
          sel.addEventListener('change', () => {
            const d = pk.get(sel.value);
            if (!d) return;
            w.offDays = new Set();
            w.perDay = {};
            S.DAY_NAMES.forEach((n, i) => {
              const run = d[n.toLowerCase()] || '';
              if (!run) { w.offDays.add(i); return; }
              if (i === 0) w.runs.sunday = run; else if (i === 6) w.runs.saturday = run; else w.perDay[i] = run;
            });
            if (!Object.keys(w.perDay).length) w.perDay = null;
            drawDays(); drawRuns(); saveDraft(user.uid, w);
          });
          pkg.appendChild(sel);
        })
        .catch(() => {});
    }

    // How far the answers reach.
    if (!withScope) return;
    const scopeWrap = el('div'); scopeWrap.style.marginTop = '16px';
    parent.appendChild(scopeWrap);
    if (isRegular) {
      if (!w.scope) w.scope = 'pick';
      scopeWrap.appendChild(el('div', 'pa-su-note', pickNote(w)));
    } else {
      scopeWrap.appendChild(el('label', 'pa-label', 'How long do you have this?'));
      const opts = el('div', 'pa-su-opts');
      if (!w.scope) w.scope = 'open';
      [
        ['week',  'THIS WEEK ONLY',        weekLabel(S.weekStartOf(today))],
        ['2week', 'THIS WEEK AND NEXT',    weekLabel(S.weekStartOf(today)) + ' → ' + weekLabel(S.addDays(S.weekStartOf(today), 7))],
        ['open',  'UNTIL I CHANGE IT',     'Every week from this one. Enter the new week when dispatch moves you.']
      ].forEach(([id, label, blurb]) => {
        const b = el('button', 'pa-su-opt' + (id === w.scope ? ' on' : '')); b.type = 'button';
        b.append(el('b', null, label), el('span', null, blurb));
        b.addEventListener('click', () => {
          w.scope = id;
          drawAlt();
          [...opts.children].forEach(c => c.classList.remove('on'));
          b.classList.add('on');
          saveDraft(user.uid, w);
        });
        opts.appendChild(b);
      });
      scopeWrap.appendChild(opts);
    }
  }

  /** Slate: today, tomorrow, and a week when they are covering someone. */
  function slateFields(parent, msg) {
    const tomorrow = S.addDays(today, 1);

    dayChoice(parent, 'Today · ' + S.fmtDate(today), 'today', 'todayRun');
    dayChoice(parent, 'Tomorrow · ' + S.fmtDate(tomorrow), 'tomorrow', 'tomorrowRun');

    parent.appendChild(el('label', 'pa-label', 'Are you covering a run for a whole week?'));
    parent.appendChild(el('div', 'hint', 'A sick run or any hold dispatch gave you for the week.'));
    const opts = el('div', 'pa-su-opts');
    const weekWrap = el('div');
    [
      ['none', 'NO', 'Just the days above.'],
      ['this', 'THIS WEEK', weekLabel(S.weekStartOf(today))],
      ['both', 'THIS WEEK AND NEXT', weekLabel(S.weekStartOf(today)) + ' → ' + weekLabel(S.addDays(S.weekStartOf(today), 7))]
    ].forEach(([id, label, blurb]) => {
      const b = el('button', 'pa-su-opt' + (id === w.slate.week ? ' on' : '')); b.type = 'button';
      b.append(el('b', null, label), el('span', null, blurb));
      b.addEventListener('click', () => {
        w.slate.week = id;
        [...opts.children].forEach(c => c.classList.remove('on'));
        b.classList.add('on');
        drawWeek(); saveDraft(user.uid, w);
      });
      opts.appendChild(b);
    });
    parent.append(opts, weekWrap);

    function drawWeek() {
      weekWrap.textContent = '';
      if (w.slate.week === 'none') return;
      w.scope = w.slate.week === 'both' ? '2week' : 'week';
      const box = el('div'); box.style.marginTop = '14px';
      weekFields(box, msg, false, false);
      weekWrap.appendChild(box);
    }
    drawWeek();

    function dayChoice(parent, label, modeKey, runKey) {
      const f = el('div', 'pa-field');
      f.appendChild(el('label', 'pa-label', label));
      const seg = el('div', 'pa-seg');
      const runWrap = el('div');
      [['run', 'RUN'], ['off', 'OFF'], ['unknown', 'NOT YET']].forEach(([id, lab]) => {
        const b = el('button', 'pa-seg-btn' + (w.slate[modeKey] === id ? ' pa-on' : '')); b.type = 'button';
        b.textContent = lab;
        b.addEventListener('click', () => {
          w.slate[modeKey] = id;
          [...seg.children].forEach(c => c.classList.remove('pa-on'));
          b.classList.add('pa-on');
          drawRun(); saveDraft(user.uid, w);
        });
        seg.appendChild(b);
      });
      f.append(seg, runWrap);
      parent.appendChild(f);

      function drawRun() {
        runWrap.textContent = '';
        if (w.slate[modeKey] !== 'run') return;
        const date = modeKey === 'today' ? today : S.addDays(today, 1);
        runField(runWrap, {
          label: '', dayType: S.dayTypeFor(date, ov), date,
          get: () => w.slate[runKey], set: v => { w.slate[runKey] = v; }
        });
      }
      drawRun();
    }
  }

  /** One run number with the paddle's answer under it. */
  function runField(parent, { label, dayType, date, get, set }) {
    const f = el('div', 'pa-field');
    if (label) f.appendChild(el('label', 'pa-label', label));
    const inp = el('input', 'pa-input');
    inp.type = 'text'; inp.inputMode = 'numeric'; inp.maxLength = 4; inp.placeholder = 'e.g. 209';
    inp.value = get() || '';
    if (label) inp.setAttribute('aria-label', label);
    const look = el('div', 'lookup');
    let t;
    const lookup = () => E.lookupLine(look, dayType, (get() || '').trim(), date || today, w.depotKey, !!date);   // date: one real day
    inp.addEventListener('input', () => {
      set(inp.value.trim());
      saveDraft(user.uid, w);
      clearTimeout(t); t = setTimeout(lookup, 350);
    });
    f.append(inp, look);
    parent.appendChild(f);
    if (get()) lookup();
    return inp;
  }

  // ---- step 3: vacation, only if they want to add it now ------------------

  function stepVacation(parent) {
    const back = () => { w.step = 1; draw(); };
    const finish = () => { w.step = 3; draw(); };
    if (!w.vacAsked && !w.vacWeeks.length) {
      parent.appendChild(el('div', 'pa-su-h', 'Add your vacation?'));
      parent.appendChild(el('div', 'pa-su-sub', 'Your runs are in. If you know your vacation weeks, add them now so they stay off your schedule. You can add or change them any time in your Account.'));
      const opts = el('div', 'pa-su-opts');
      [['YES, ADD MY WEEKS', 'Tap them on a calendar.', () => { w.vacAsked = true; draw(); }],
       ['NOT NOW', 'Go straight to your schedule.', finish]].forEach(([label, blurb, on]) => {
        const b = el('button', 'pa-su-opt'); b.type = 'button';
        b.append(el('b', null, label), el('span', null, blurb));
        b.addEventListener('click', on);
        opts.appendChild(b);
      });
      parent.appendChild(opts);
      const row = el('div', 'pa-su-nav');
      const bk = el('button', 'pa-ghost', 'Back'); bk.type = 'button';
      bk.addEventListener('click', back);
      row.appendChild(bk);
      parent.appendChild(row);
      return;
    }
    parent.appendChild(el('div', 'pa-su-h', 'Your vacation weeks'));
    parent.appendChild(el('div', 'pa-su-sub', 'Tap each week you are off. Every vacation week is paid 44 hours.'));
    const box = el('div');
    parent.appendChild(box);
    vacationYears(today).then(years => {
      if (!box.isConnected) return;
      const staged = new Set(w.vacWeeks);
      weekPicker(box, {
        today, years, staged, allowance: w.vacAllowance,
        onChange: allowance => { w.vacWeeks = [...staged].sort(); w.vacAllowance = allowance; saveDraft(user.uid, w); }
      });
    });
    nav(parent, { back: () => { if (w.vacWeeks.length) back(); else { w.vacAsked = false; draw(); } }, nextLabel: 'Finish', next: finish });
  }

  // ---- step 4: save -------------------------------------------------------

  function stepSaving(parent) {
    parent.appendChild(el('div', 'pa-su-h', 'Setting up your schedule'));
    const line = el('div', 'pa-su-sub', 'Saving…');
    parent.appendChild(line);
    const summary = el('div', 'pa-su-sum');
    summary.innerHTML = summaryHtml(w, today, runsOnly);
    parent.appendChild(summary);
    const msg = el('div', 'msgline');
    parent.appendChild(msg);

    let retry = null;
    const run = async () => {
      msg.textContent = ''; msg.className = 'msgline';
      if (retry) { retry.remove(); retry = null; }
      try {
        const saved = await commit(w, user, profile, today, ov, s => { line.textContent = s; }, runsOnly);
        clearDraft(user.uid);
        line.textContent = 'Done.';
        // Hand back the profile just written, so the page never has to read it
        // again to carry on — that read is exactly what fails on a bad signal.
        if (onDone) onDone(saved);
      } catch (err) {
        line.textContent = 'Nothing was lost — your answers are still here.';
        msg.textContent = err && err.code === 'permission-denied'
          ? 'The server refused that save. Check you are still signed in.'
          : 'Could not save: ' + ((err && (err.code || err.message)) || 'unknown error');
        msg.className = 'msgline err';
        const row = el('div', 'pa-su-nav');
        const back = el('button', 'pa-ghost', 'Back'); back.type = 'button';
        back.addEventListener('click', () => { w.step = runsOnly ? 1 : 2; draw(); });
        const again = el('button', 'pa-submit', 'Try again'); again.type = 'button';
        again.addEventListener('click', run);
        row.append(back, again);
        parent.appendChild(row);
        retry = row;
      }
    };
    run();
  }

  // The runs step needs the pick it is filling, and it is never redrawn under
  // someone mid-answer, so it waits for the pick before it is drawn at all.
  if (runsOnly) {
    root.appendChild(el('div', 'pa-su-sub', 'Loading…'));
    await seasonsIn;
  }
  draw();
}

// ---- the week calendar ----------------------------------------------------

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                     'August', 'September', 'October', 'November', 'December'];

/**
 * Pick whole weeks off a month calendar. A vacation week IS a week, so a tap
 * on any day takes its whole week (the Sunday is the button a keyboard or
 * screen reader uses). A picked week is filled across the row, which
 * is what a week off looks like on paper.
 *
 * @param node      container, owned by the calendar
 * @param today     ISO date "now"
 * @param selected  () => array of week-start Sundays currently picked
 * @param onToggle  (weekStart) => void, called when a day of the week is tapped
 * @param from/to   optional ISO bounds (default: all of this year and next —
 *                  vacation is picked for the whole year, not for one pick)
 * @returns { redraw }
 */
// Official SEPTA holidays (the same data as the Holidays page, PaHoliday):
// a day on the Sunday (or Saturday) schedule is marked for everyone. An
// alternate schedule is marked only by a caller that knows the user's runs
// (dayMark), because it only matters when the user's own route runs it.
let holData = null, holLoading = null;
let userAltFn = null;
/** My Run tells every calendar which days the user's own run is on an alternate schedule. */
export function setUserAlt(fn) { userAltFn = fn; }
function officialMark(iso) {
  const H = window.PaHoliday;
  if (!H || !holData) return null;
  const i = H.info(iso, [], holData);
  return i.changed ? { cls: 'hol', title: (i.name || 'Holiday') + ': SEPTA runs the ' + i.dayLabel + ' schedule' } : null;
}
/** Marks for a day: { cls: 'hol' | 'alt' | 'hol alt', title } or null. */
export function holidayMark(iso, userAlt) {
  const m = officialMark(iso);
  const a = userAlt ? userAlt(iso) : null;
  if (!a) return m;
  return { cls: (m ? 'hol ' : '') + 'alt', title: (m ? m.title + '. ' : '') + a };
}

export function weekCalendar(node, { today, selected, onToggle, from, to, start, marks, dayMark }) {
  css();
  const markOf = iso => (dayMark ? dayMark(iso) : holidayMark(iso, userAltFn));
  const first = iso => iso.slice(0, 8) + '01';
  const monthOf = iso => iso.slice(0, 7);
  const shift = (iso, months) => {
    const d = S.fromIso(first(iso));
    d.setMonth(d.getMonth() + months);
    return S.isoDate(d);
  };
  const year = +today.slice(0, 4);
  const lo = from || year + '-01-01';
  const hi = to || (year + 1) + '-12-31';
  // Opens on `start` (or today), kept inside the bounds.
  let cursor = first(start || today);
  if (cursor < first(lo)) cursor = first(lo);
  if (cursor > first(hi)) cursor = first(hi);

  function draw() {
    node.textContent = '';
    const cal = el('div', 'pa-cal');
    const picked = new Set(selected() || []);

    const head = el('div', 'pa-cal-head');
    const prev = el('button', 'pa-cal-nav', '‹'); prev.type = 'button';
    prev.setAttribute('aria-label', 'Previous month');
    prev.disabled = monthOf(cursor) <= monthOf(lo);
    prev.addEventListener('click', () => { cursor = shift(cursor, -1); draw(); });
    const next = el('button', 'pa-cal-nav', '›'); next.type = 'button';
    next.setAttribute('aria-label', 'Next month');
    next.disabled = monthOf(cursor) >= monthOf(hi);
    next.addEventListener('click', () => { cursor = shift(cursor, 1); draw(); });
    const d0 = S.fromIso(cursor);
    head.append(prev, el('div', 'pa-cal-title', MONTH_NAMES[d0.getMonth()] + ' ' + d0.getFullYear()), next);
    cal.appendChild(head);

    const dow = el('div', 'pa-cal-dow');
    S.DAY_SHORT.forEach((n, i) => dow.appendChild(el('span', i === 0 ? 'sun' : null, n[0])));
    cal.appendChild(dow);

    const month = monthOf(cursor);
    const lastOfMonth = S.addDays(shift(cursor, 1), -1);
    for (let ws = S.weekStartOf(cursor); ws <= lastOfMonth; ws = S.addDays(ws, 7)) {
      const on = picked.has(ws);
      const mk = marks ? marks(ws) : '';           // e.g. 'warn': hand-entered days in it
      const row = el('div', 'pa-cal-row' + (on ? ' on' : '') + (mk ? ' ' + mk : ''));
      if (ws >= S.weekStartOf(lo) && ws <= hi) { row.classList.add('tap'); row.addEventListener('click', () => onToggle(ws)); }
      for (let i = 0; i < 7; i++) {
        const date = S.addDays(ws, i);
        const num = String(+date.slice(8, 10));
        const outside = monthOf(date) !== month;
        if (i === 0) {
          const hm = markOf(date);
          const b = el('button', 'pa-cal-sun' + (outside ? ' out' : '') + (date === today ? ' today' : '') + (hm ? ' ' + hm.cls : ''), num);
          if (hm) b.title = hm.title;
          b.type = 'button';
          b.disabled = ws < S.weekStartOf(lo) || ws > hi;
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
          b.setAttribute('aria-label', (on ? 'Remove vacation week ' : 'Take vacation the week of ') + weekLabel(ws));
          row.appendChild(b);
        } else {
          const hm = markOf(date);
          const c = el('div', 'pa-cal-d' + (outside ? ' out' : '') + (date === today ? ' today' : '') + (hm ? ' ' + hm.cls : ''), num);
          if (hm) { c.title = hm.title; c.setAttribute('aria-label', num + ', ' + hm.title); }
          row.appendChild(c);
        }
      }
      cal.appendChild(row);
    }
    // Legend, only when the month has a marked day.
    const days = [...cal.querySelectorAll('.hol,.alt')].filter(n => !n.classList.contains('out'));
    if (days.length) {
      const lg = el('div', 'pa-cal-legend');
      if (days.some(n => n.classList.contains('hol'))) lg.appendChild(el('span', 'hol', 'SEPTA holiday · Sunday schedule'));
      if (days.some(n => n.classList.contains('alt'))) lg.appendChild(el('span', 'alt', 'Alternate schedule on your route'));
      const a = el('a', null, 'All holidays'); a.href = 'holidays.html';
      lg.appendChild(a);
      cal.appendChild(lg);
    }
    node.appendChild(cal);
  }

  draw();
  // The holiday data comes from SEPTA's calendar; draw again once it is here.
  if (!holData && window.PaHoliday) {
    if (!holLoading) holLoading = window.PaHoliday.load().then(d => { holData = d; return d; }).catch(() => null);
    holLoading.then(d => { if (d && node.isConnected) draw(); });
  }
  return { redraw: draw };
}

// ---- picking vacation weeks -------------------------------------------------
// One picker for setup, the Account window and Schedule -> Edit.

/** Years with SEPTA needed for this many vacation weeks a year. TWU Local 234
 *  City Transit agreement of Oct 28 2021, section 601 (Frontier and Victory:
 *  the same): 5 years 3 weeks, 13 years 4 weeks, 23 years 5 weeks, completed
 *  before the end of that calendar year. Two weeks or fewer are never
 *  questioned; five is the most there is. */
export const SERVICE_YEARS = { 3: 5, 4: 13, 5: 23 };
const MOST_WEEKS = 5;

const plural = n => n + (n === 1 ? ' week' : ' weeks');

/** This work year and the next: [{ start, last, label }], from the pick sheet
 *  (plain calendar years when it cannot be read). */
export async function vacationYears(today) {
  try {
    await S.loadSeasons();
    const P = window.PaPicks;
    const years = P && P.loadYears ? await P.loadYears() : [];
    if (years.length) { const y = P.workYearFor(years, today); return [y, P.workYearNext(years, y, 1)]; }
  } catch (_) {}
  const y = +today.slice(0, 4);
  return [y, y + 1].map(n => ({ start: n + '-01-01', last: n + '-12-31', label: String(n) }));
}

/**
 * Year tabs, the calendar and the weeks picked. `staged` (a Set of Sundays)
 * is changed in place; onChange(allowance) follows every change. Going past
 * two weeks, or past the number already confirmed, asks once whether they
 * have the years for it: No leaves the week out. `allowance` is the most
 * weeks a year confirmed so far (null = never asked).
 */
export function weekPicker(node, { today, years, staged, original, allowance = null, hand, onChange }) {
  css();
  let y = years[0], month = null, moving = null, ask = null, info = '';
  const inYear = (yr, ws) => ws >= S.weekStartOf(yr.start) && ws <= yr.last && !(yr !== years[0] && ws < yr.start);
  const weeksOf = (yr, set = staged) => [...set].filter(ws => inYear(yr, ws)).sort();
  const button = (cls, text, on) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', on); return b; };

  function put(ws) {
    if (moving) staged.delete(moving);
    staged.add(ws); moving = null;
    const n = weeksOf(y).length;
    if (allowance != null && n > allowance) allowance = n;
    onChange(allowance);
  }
  function toggle(ws) {
    month = ws; info = '';
    if (staged.has(ws)) {
      if (moving) moving = null; else { staged.delete(ws); onChange(allowance); }
    } else {
      const n = weeksOf(y).filter(x => x !== moving).length + 1;
      if (n > MOST_WEEKS) info = MOST_WEEKS + ' weeks a year is the most. To pick this week, remove another one first.';
      else if (n > Math.max(2, allowance || 0)) ask = { ws, n }; else put(ws);
    }
    draw();
  }

  function question() {
    const need = SERVICE_YEARS[ask.n];
    const q = el('div', 'pa-vac-q');
    q.setAttribute('role', 'group');
    q.appendChild(el('b', null, 'Will you have ' + need + ' years at SEPTA by the end of ' + y.label + '?'));
    q.appendChild(el('p', null, 'You need at least ' + need + ' years to have ' + ask.n + ' weeks of vacation a year. '
      + 'This would be week ' + ask.n + ' for ' + y.label + ': ' + weekLabel(ask.ws) + '.'));
    const row = el('div', 'pa-su-nav');
    row.append(
      button('pa-ghost', 'No', () => { info = 'That week was not added. To pick it, remove another week first.'; ask = null; moving = null; draw(); }),
      button('pa-submit', 'Yes, add it', () => { allowance = ask.n; const ws = ask.ws; ask = null; put(ws); draw(); }));
    q.appendChild(row);
    return q;
  }

  function draw() {
    node.textContent = '';
    const root = el('div', 'pa-vac');
    node.appendChild(root);
    if (ask) { const q = question(); root.appendChild(q); q.scrollIntoView({ block: 'nearest' }); return; }

    const seg = el('div', 'pa-seg');
    years.forEach(yr => seg.appendChild(button('pa-seg-btn' + (yr === y ? ' pa-on' : ''), yr.label + ' · ' + plural(weeksOf(yr).length), () => {
      y = yr; month = null; moving = null; info = ''; draw();
    })));
    root.appendChild(seg);

    const weeks = weeksOf(y);
    const left = allowance != null ? allowance - weeks.length : 0;
    root.appendChild(el('div', 'pa-vac-n', moving ? 'Tap the new week for ' + weekLabel(moving) + '.'
      : weeks.length ? plural(weeks.length) + ' picked' + (left > 0 ? ', ' + left + ' left' : '') : 'Tap a week to add it.'));
    root.appendChild(el('div', 'pa-vac-r', 'Work year ' + S.fmtDate(y.start) + ', ' + y.start.slice(0, 4) + ' to ' + S.fmtDate(y.last) + ', ' + y.last.slice(0, 4)));
    if (info) root.appendChild(el('div', 'msgline err', info));

    const cal = el('div');
    root.appendChild(cal);
    weekCalendar(cal, {
      today, from: y.start, to: y.last,
      start: month || moving || (inYear(y, today) ? today : y.start),
      selected: () => [...staged],
      marks: ws => (hand && !staged.has(ws) && hand(ws) ? 'hand' : ''),
      onToggle: toggle
    });

    if (weeks.length) {
      const list = el('div', 'wins'); list.style.marginTop = '10px';
      weeks.forEach(ws => {
        const row = el('div', 'win' + (moving === ws ? ' moving' : ''));
        const d = el('div', 'win-d', weekLabel(ws));
        const thisWeek = S.weekStartOf(today);
        const notes = [original && !original.has(ws) ? 'new' : '', ws < thisWeek ? 'taken' : ws === thisWeek ? 'this week' : '',
          hand && original && !original.has(ws) && hand(ws) ? 'has days entered by hand' : ''].filter(Boolean);
        if (notes.length) d.appendChild(el('small', null, notes.join(' · ')));
        const acts = el('div', 'win-acts');
        acts.append(
          button('rowbtn', moving === ws ? 'CANCEL' : 'CHANGE', () => { moving = moving === ws ? null : ws; month = ws; info = ''; draw(); }),
          button('rowbtn rm', 'REMOVE', () => { staged.delete(ws); moving = null; info = ''; onChange(allowance); draw(); }));
        row.append(d, acts);
        list.appendChild(row);
      });
      root.appendChild(list);
    }
  }
  draw();
}

// ---- pure helpers ---------------------------------------------------------

/** The vacation weeks picked, as week-start Sundays, deduped. */
export function pickedWeeks(w) {
  return [...new Set(w.vacWeeks || [])].sort();
}

/** What is missing before setup can be saved, or '' when it is complete. */
export function validate(w, _msg) {
  if (w.driverType === 'slate') {
    if (!w.slate.today) return 'Say what you are doing today.';
    if (w.slate.today === 'run' && !w.slate.todayRun) return 'Enter today’s run number.';
    if (!w.slate.tomorrow) return 'Say what you are doing tomorrow.';
    if (w.slate.tomorrow === 'run' && !w.slate.tomorrowRun) return 'Enter tomorrow’s run number.';
    if (w.slate.week === 'none') {
      return w.slate.today === 'run' || w.slate.tomorrow === 'run'
        ? '' : 'Enter at least one run — today, tomorrow, or a week you are covering.';
    }
  }
  const working = [0, 1, 2, 3, 4, 5, 6].filter(i => !w.offDays.has(i));
  if (!working.length) return 'Tap at least one working day.';
  const missing = [];
  const weekdays = [1, 2, 3, 4, 5].filter(i => !w.offDays.has(i));
  if (weekdays.length) {
    if (w.perDay) weekdays.forEach(i => { if (!w.perDay[i]) missing.push(S.DAY_SHORT[i]); });
    else if (!w.runs.weekday) missing.push('weekday');
  }
  if (!w.offDays.has(6) && !w.runs.saturday) missing.push('Saturday');
  if (!w.offDays.has(0) && !w.runs.sunday) missing.push('Sunday');
  if (missing.length) return 'Enter the run number for: ' + missing.join(', ') + '.';
  return w.altDates && w.altDates.length && w.alt.has === true && !String(w.alt.run || '').trim()
    ? 'Enter your alternate run number, or choose No, same run.' : '';
}

/** The alternate weekdays still to come that the answers cover: inside the
 *  window, not a day off, not in a vacation week. */
async function altDatesFor(w, today) {
  const win = windowFor(w, today);
  const { slug } = await E.slugForDate(w.depotKey, today);
  const vac = new Set(pickedWeeks(w));
  return (await S.alternateDaysAhead(slug, today > win.from ? today : win.from, win.to))
    .filter(d => !w.offDays.has(S.dowOf(d)) && !vac.has(S.weekStartOf(d)));
}

/** The pattern days/runByDayType the answers describe. */
export function patternFrom(w) {
  const days = {}, runByDayType = {};
  const weekdays = [1, 2, 3, 4, 5].filter(i => !w.offDays.has(i));
  weekdays.forEach(i => {
    const run = w.perDay ? (w.perDay[i] || '') : w.runs.weekday;
    if (run) days[String(i)] = { runNo: String(run).trim() };
  });
  if (weekdays.length && !w.perDay && w.runs.weekday) runByDayType.weekday = String(w.runs.weekday).trim();
  if (!w.offDays.has(6) && w.runs.saturday) { days['6'] = { runNo: String(w.runs.saturday).trim() }; runByDayType.saturday = String(w.runs.saturday).trim(); }
  if (!w.offDays.has(0) && w.runs.sunday)   { days['0'] = { runNo: String(w.runs.sunday).trim() };   runByDayType.sunday = String(w.runs.sunday).trim(); }
  const sr = w.shortRuns || {};
  return { days: SR.withShortRun(days, {
    weekday: weekdays.length ? sr.weekday || '' : '',
    saturday: !w.offDays.has(6) ? sr.saturday || '' : '',
    sunday: !w.offDays.has(0) ? sr.sunday || '' : ''
  }), runByDayType };
}

/** The window a pattern covers, from the scope the operator chose. */
export function windowFor(w, today) {
  const ws = S.weekStartOf(today);
  if (w.driverType === 'regular') {
    const from = w.season && w.season.start ? w.season.start : ws;
    // The pick sheet gives the pick's last day. A pick with none runs until
    // the operator enters their next one.
    const to = w.season && w.season.last ? w.season.last : null;
    return { from, to, preset: 'pick' };
  }
  const preset = w.driverType === 'slate' ? 'slate-week' : 'relief-week';
  if (w.scope === 'week')  return { from: ws, to: S.addDays(ws, 6),  preset };
  if (w.scope === '2week') return { from: ws, to: S.addDays(ws, 13), preset };
  return { from: ws, to: null, preset };
}

function pickNote(w) {
  const win = windowFor(w, S.todayIso());
  return w.season
    ? 'This fills your whole ' + w.season.label + ' pick: from ' + S.fmtDate(win.from)
      + (win.to ? ' to ' + S.fmtDate(win.to) + '.' : ' until your next pick.')
    : 'This fills every week from ' + S.fmtDate(win.from) + ' until you change it.';
}

export const weekLabel = ws => S.fmtDate(ws) + ' – ' + S.fmtDate(S.addDays(ws, 6));

function summaryHtml(w, today, runsOnly) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dt = DRIVER_TYPES.find(d => d.id === w.driverType);
  const rows = [['Depot', w.depotLabel || w.depotKey], ['Type', dt ? dt.label : w.driverType]];
  const weeks = pickedWeeks(w);
  if (!runsOnly) rows.push(['Vacation', weeks.length
    ? weeks.length + (weeks.length === 1 ? ' week' : ' weeks') + ' · ' + A.fmtHours(weeks.length * A.VACATION_WEEK_PAY_MIN) + ' h'
    : 'none yet']);
  if (w.driverType === 'slate') {
    rows.push(['Today', w.slate.today === 'run' ? 'Run ' + w.slate.todayRun : w.slate.today === 'off' ? 'Off' : 'not known yet']);
    rows.push(['Tomorrow', w.slate.tomorrow === 'run' ? 'Run ' + w.slate.tomorrowRun : w.slate.tomorrow === 'off' ? 'Off' : 'not known yet']);
  }
  if (w.driverType !== 'slate' || w.slate.week !== 'none') {
    const { days } = patternFrom(w);
    const runs = Object.keys(days).map(Number).sort((a, b) => a - b).map(i => S.DAY_SHORT[i] + ' ' + days[i].runNo);
    rows.push(['Runs', runs.join(' · ') || '—']);
    if (w.alt.has === true && w.alt.run && (w.altDates || []).length) rows.push(['Alternate days', 'Run ' + w.alt.run]);
    const win = windowFor(w, today);
    rows.push(['Covers', S.fmtDate(win.from) + (win.to ? ' – ' + S.fmtDate(win.to) : ' onwards')]);
  }
  return rows.map(([k, v]) => esc(k) + ' <b>' + esc(v) + '</b>').join('<br>');
}

/** Depot list for the picker: this season's manifest, else the known depots. */
function depotOptions(districts) {
  const seen = new Map();
  (districts || []).forEach(d => {
    const k = S.depotKeyOf(d.name);
    if (!seen.has(k)) seen.set(k, d.label || d.name);
  });
  if (!seen.size) {
    [['callowhillb', 'Callowhill Bus'], ['allegheny', 'Allegheny'], ['victory', 'Victory Bus'],
     ['frontier', 'Frontier'], ['southern', 'Southern'], ['elmwood', 'Elmwood'], ['comly', 'Comly'],
     ['frankfordb', 'Frankford Bus'], ['frankford-rail', 'Frankford Rail'], ['midvale', 'Midvale']]
      .forEach(([k, l]) => seen.set(k, l));
  }
  return [...seen].map(([key, label]) => ({ key, label }));
}

// ---- the one write --------------------------------------------------------

/**
 * Write the answers: vacation weeks if any were added, then runs, then the profile LAST,
 * because the profile is what says setup is finished. Every write waits for
 * the server to confirm it (E.confirmWrite), so "Done" is the truth.
 */
async function commit(w, user, profile, today, ov, say, runsOnly) {
  const slow = what => () => say('Waiting for signal… keep this page open — ' + what);

  if (!A.isAttached()) { say('Connecting…'); await A.attach(user.uid); }

  // Runs only: the vacation and the profile on record were never asked again,
  // so they are left exactly as they are.
  // "Not now" leaves whatever is on record alone.
  if (!runsOnly && (w.vacAsked || w.vacWeeks.length)) {
    say('Saving your vacation weeks…');
    await E.confirmWrite(A.saveVacation(pickedWeeks(w), w.vacAllowance), slow('saving vacation'));
  }

  const hasWeek = w.driverType !== 'slate' || w.slate.week !== 'none';
  if (hasWeek) {
    say('Saving your runs…');
    const { days, runByDayType } = patternFrom(w);
    const win = windowFor(w, today);
    await E.confirmWrite(A.savePattern({
      periodDays: 7, days, runByDayType, depotKey: w.depotKey,
      effectiveFrom: win.from, effectiveTo: win.to, preset: win.preset,
      label: win.preset === 'pick' && w.season ? w.season.label + ' pick' : 'week of ' + win.from
    }), slow('saving runs'));

    // A different run on alternate days: saved on those days alone, so the
    // pick keeps the regular run. A day already changed by hand stays.
    const altRun = w.alt.has === true ? String(w.alt.run || '').trim() : '';
    if (altRun) {
      const byHand = d => { const a = A.getState().assignments.get(d); return !!a && a.source !== 'manual'; };
      const dates = (await altDatesFor(w, today)).filter(d => !byHand(d) && !A.isVacationWeek(d));
      if (dates.length) {
        say('Saving your alternate run…');
        await E.confirmWrite(A.saveDays(dates.map(date => ({ date, runNo: altRun, runDayType: 'alternate', status: 'scheduled', kind: 'normal',
          source: 'manual', depotKey: w.depotKey, dayType: 'weekday' }))), slow('saving your alternate run'));
      }
    }
  }

  if (w.driverType === 'slate') {
    // Today and tomorrow are single days, and they outrank any week above —
    // dispatch's latest word wins.
    const ops = [];
    [['today', 'todayRun', today], ['tomorrow', 'tomorrowRun', S.addDays(today, 1)]].forEach(([modeKey, runKey, date]) => {
      if (w.slate[modeKey] === 'run' && w.slate[runKey]) {
        ops.push({ date, runNo: String(w.slate[runKey]).trim(), status: 'scheduled', source: 'manual',
                   depotKey: w.depotKey, dayType: S.dayTypeFor(date, ov) });
      } else if (w.slate[modeKey] === 'off' && hasWeek) {
        // Off beats the week they just entered, so say so explicitly.
        ops.push({ date, runNo: null, status: 'off', kind: 'unpaid-off', source: 'manual',
                   depotKey: w.depotKey, dayType: S.dayTypeFor(date, ov) });
      }
    });
    if (ops.length) {
      say('Saving today and tomorrow…');
      await E.confirmWrite(A.saveDays(ops), slow('saving your days'));
    }
  }

  if (runsOnly) return profile;

  say('Finishing your account…');
  const saved = await E.confirmWrite(saveProfile({
    ...(profile || {}),
    email:       user.email || (profile && profile.email) || '',
    displayName: (profile && profile.displayName) || user.displayName || '',
    badgeNumber: (profile && profile.badgeNumber) || '',
    driverType:  w.driverType,
    depotKey:    w.depotKey,
    depotLabel:  w.depotLabel,
    defaultSeasonId: w.season ? w.season.id : (profile && profile.defaultSeasonId) || '',
    createdAt:   profile && profile.createdAt
  }), slow('finishing your account'));
  return saved;
}

// ---- vacation, after setup ------------------------------------------------

/** The "My vacation" card on the week-by-week page: the weeks still to come
 *  and the button that opens the one vacation editor. */
export function renderVacationCard(node, { onEdit }) {
  css();
  node.textContent = '';
  node.appendChild(el('h2', 'k', 'My vacation'));
  const weeks = A.vacationWeeks().filter(ws => ws >= S.weekStartOf(S.todayIso()));
  if (weeks.length) {
    const list = el('div', 'wins');
    weeks.forEach(ws => { const row = el('div', 'win'); row.appendChild(el('div', 'win-d', weekLabel(ws))); list.appendChild(row); });
    node.appendChild(list);
  } else node.appendChild(el('div', 'hint', 'No vacation weeks coming up.'));
  const b = el('button', 'pa-ghost', weeks.length ? 'Edit vacation' : 'Add vacation'); b.type = 'button';
  b.style.marginTop = '10px';
  b.addEventListener('click', onEdit);
  node.appendChild(b);
}
