// The single-week hours view: day rows, scheduled and actual hours, week
// totals. Weekly Hours (hours.html) shows it editable; the Schedule tab on
// My run shows it read-only until the operator taps Edit. Its classes are
// prefixed hv- so the host page's own .row / .hint styles never reach it.
import * as S from './pa-schedule.js';
import * as A from './pa-assignments.js';
import * as E from './pa-edit-sheet.js';
import { loadMilesFor, milesOfRun } from './pa-miles.js';

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

const HINT_EDIT = 'Tap a day to swap the run, mark it off, sick, vacation or holiday, or add overtime and bonuses. Hours come from the paddle for the run number; you never type them. Amber-edged days have something extra on them.';
const HINT_READ = 'Tap Edit to change a day: swap the run, mark it off, sick, vacation or holiday, or add overtime and bonuses. Hours come from the paddle for the run number. Amber-edged days have something extra on them.';

/**
 * My Run's Schedule tab fills a day in only once its work is done: a
 * working day when its run (and short run) has finished, any other day
 * when it is over. Until then Sched, Actual and Pay read "—" and the day
 * adds nothing to the week or year totals.
 */
function workDone(d, nowMs, today) {
  const { r, run, hours } = d;
  if (hours.working && run) {
    let fin = run.finishMin;
    if (run.shortRun && run.shortRun.finishMin != null) fin = Math.max(fin == null ? -Infinity : fin, run.shortRun.finishMin);
    if (fin != null && Number.isFinite(fin)) return nowMs >= S.minToMs(r.date, fin);
  }
  return r.date < today;
}
function afterWork(d, nowMs, today) {
  if (workDone(d, nowMs, today)) return d;
  return { ...d, hours: { ...d.hours, past: false, actualMin: null, paidMin: null, workMin: null, routeMin: 0 } };
}

// Scheduled miles driven that day (run + short run) and the pay hours that
// go with them: only for a day whose work is done (hours.past).
async function withMiles(d) {
  const run = d.run;
  if (!run || !d.hours.working || !d.hours.past) return d;
  const mi = milesOfRun(run, await loadMilesFor(run)) + (run.shortRun ? milesOfRun(run.shortRun, await loadMilesFor(run.shortRun)) : 0);
  return mi ? { ...d, mi, payH: d.hours.workedMin / 60 } : d;
}
// Days with miles, and days worked in all: older picks have no miles file, so
// their days are left out of both miles and pay hours, and the note says so.
const sumMiles = days => days.reduce((a, d) => ({
  mi: a.mi + (d.mi || 0), h: a.h + (d.mi ? d.payH : 0),
  n: a.n + (d.mi ? 1 : 0), w: a.w + (d.hours.working && d.hours.past ? 1 : 0) }), { mi: 0, h: 0, n: 0, w: 0 });
const milesNote = (m, sub) => (m.w > m.n ? m.n + ' of ' + m.w + ' days worked · current pick only' : sub);
// Desktop: two grid columns. Phone: one small line under the run (CSS).
const miBox = (a, b) => { const w = el('div', 'hv-mi'); w.append(a, b); return w; };
const fmtMi = x => (x ? (Math.round(x * 10) / 10).toFixed(1) : '—');
const fmtHpm = (h, mi) => (mi ? (h / mi).toFixed(2) : '—');

function statusLabel(r, run) {
  if (r.unregistered) return '—';
  const dt = (run && run.dayType) || r.runDayType;     // the paddle really used, 'alternate' on an alternate day
  if (!r.off) return 'RUN ' + r.runNo + (dt && dt !== r.dayType ? ' (' + dt + ')' : '');
  if (r.kind && A.KIND_LABELS[r.kind]) return A.KIND_LABELS[r.kind].toUpperCase();
  return ({ off: 'OFF', sick: 'SICK', vacation: 'EARNED PAID OFF DAY', holiday: 'HOLIDAY' })[r.status] || r.status.toUpperCase();
}

function extrasText(r, hours) {
  const bits = [];
  (r.extras || []).forEach(x => {
    if (x.kind === 'late') { bits.push('Late allowance ' + Math.abs(x.min) + 'm (+' + A.fmtHours(A.extraPayMin(x)) + 'h)'); return; }
    if (x.kind === 'ot' && r.kind === 'overtime') { bits.push('Overtime +' + A.fmtHours(x.min).replace(/\.?0+$/, '') + 'h paid'); return; }
    if (x.kind === 'ot') { bits.push('OT ' + x.min + 'm'); return; }
    const label = x.kind === 'holiday' ? (r.kind === 'holiday-worked' || r.kind === 'worked-holiday' ? A.KIND_LABELS[r.kind] : 'Holiday')
      : x.kind === 'other' && (r.kind === 'paid-off' || r.kind === 'personal-holiday') ? A.KIND_LABELS[r.kind]
      : x.note ? x.note.charAt(0).toUpperCase() + x.note.slice(1) : 'Extra';
    bits.push(label + ' +' + (x.min / 60).toFixed(2).replace(/\.?0+$/, '') + 'h');
  });
  if (hours && hours.earlyReportMin) bits.push('Early report +' + A.fmtHours(hours.earlyReportMin) + 'h');
  if (r.payOverrideMin != null) bits.push('Pay set by hand ' + A.fmtHours(r.payOverrideMin) + 'h');
  if (r.note) bits.push('“' + r.note + '”');
  return bits.join(' · ');
}

/**
 * Build the view inside `root`. opts:
 *   readOnly   rows do nothing when tapped (default false)
 *   getProfile () => the operator's profile (depotKey is needed)
 *   onEditDay  (r) => open the edit sheet for a day (default E.openEdit)
 *   onEditMenu (weekStart) => when set, an Edit button sits under the
 *              Saturday row, above the totals (My Run's Schedule tab)
 *   ytd        true: three more boxes under the totals, year to date (the
 *              work year from the pick sheet, through today)
 *   dayInfo    (iso, routes) => { alt } from the holiday calendar: a working
 *              day on an alternate schedule gets a "check" tag
 *   hint       text, or a DOM node, under the totals (replaces the
 *              read-only hint)
 *   workPaid   true: Actual is the REAL time worked (finish minus start,
 *              plus minutes held late) and a Paid column / box shows the pay
 *              (extras, holiday hours, vacation's 44 h). My Run only; Weekly
 *              Hours keeps Actual = pay.
 * Returns { render, setReadOnly, setOverrides, state }.
 */
export function mount(root, opts = {}) {
  const st = { readOnly: !!opts.readOnly, overrides: {}, seasons: [], seasonsLoaded: false, weekStart: null, token: 0 };
  const getProfile = opts.getProfile || (() => null);
  const onEditDay = opts.onEditDay || (r => E.openEdit(r));

  root.textContent = '';
  root.classList.add('pa-hours');
  const nav = el('div', 'hv-weeknav');
  const prev = el('button', 'hv-btn', '← PREV'); prev.type = 'button';
  const next = el('button', 'hv-btn', 'NEXT →'); next.type = 'button';
  const mid = el('div');
  const label = el('div', 'hv-label', '—');
  const pick = el('div', 'hv-pick');
  mid.append(label, pick);
  nav.append(prev, mid, next);

  const sheet = el('div', 'hv-sheet');
  const head = el('div', 'hv-hrow');
  const wp = !!opts.workPaid;
  // My Run's Schedule tab (workPaid): Sched = the day's route time (every
  // piece's pull-out / relief to pull-in / relief, short run included),
  // Actual = time really worked, Pay = what the day pays.
  if (wp) { head.append(el('span', null, 'Day'), el('span', null, 'Run'), el('span', 'n', 'Sched'), el('span', 'n', 'Actual'), el('span', 'n', 'Pay'), el('span', 'n hv-mi-h', 'Miles'), el('span', 'n hv-mi-h', 'Hr/mi')); root.classList.add('hv-wp'); }
  else head.append(el('span', null, 'Day'), el('span', null, 'Run'), el('span', 'n', 'Sched'), el('span', 'n', 'Actual'));
  const rows = el('div');
  sheet.append(head, rows);

  const totals = el('div', 'hv-totals');
  const tot = (k, cls, sub) => {
    const t = el('div', 'hv-tot');
    const v = el('div', 'hv-tot-v' + (cls ? ' ' + cls : ''), k === 'Days worked' ? '0' : '0.00');
    const s = el('div', 'hv-tot-s', sub);
    t.append(el('div', 'hv-tot-k', k), v, s);
    totals.appendChild(t);
    return { v, s };
  };
  const tSch = tot('Scheduled', '', wp ? 'route time · full week' : 'full week');
  const tAct = tot(wp ? 'Actual worked' : 'Actual', 'amber', 'through today');
  const tPaid = wp ? tot('Pay', '', 'through today') : null;
  const tDays = tot('Days worked', '', 'through today');
  const tMi = wp ? tot('Miles driven', '', 'scheduled · through today') : null;
  const tHpm = wp ? tot('Pay hrs / mile', '', 'through today') : null;
  if (wp) totals.classList.add('hv-six');
  const hintRead = opts.hint || HINT_READ;
  const hint = el('div', 'hv-hint');
  // A string hint is text; a node (My Run's Schedule guide) is shown as is.
  const setHint = v => { if (v && typeof v === 'object' && v.nodeType) hint.replaceChildren(v); else hint.textContent = v; };
  setHint(st.readOnly ? hintRead : HINT_EDIT);

  // Edit: under the Saturday row, above the totals.
  let editBar = null;
  if (opts.onEditMenu) {
    editBar = el('div', 'hv-editbar');
    const eb = el('button', 'hv-edit'); eb.type = 'button';
    eb.innerHTML = '<span aria-hidden="true">&#9998;</span> Edit schedule';
    eb.addEventListener('click', () => opts.onEditMenu(st.weekStart));
    editBar.appendChild(eb);
  }

  // Year to date: the same three boxes for the work year so far.
  let ytd = null;
  if (opts.ytd) {
    ytd = { head: el('div', 'hv-ytd-h', 'Year to date'), grid: el('div', 'hv-totals hv-ytd' + (wp ? ' hv-six' : '')), key: '', busy: null };
    const ytot = (k, cls, sub) => {
      const t = el('div', 'hv-tot');
      const v = el('div', 'hv-tot-v' + (cls ? ' ' + cls : ''), '…');
      t.append(el('div', 'hv-tot-k', k), v, el('div', 'hv-tot-s', sub));
      ytd.grid.appendChild(t);
      return v;
    };
    ytd.sch = ytot('YTD scheduled', '', 'through today');
    ytd.act = ytot(wp ? 'YTD actual worked' : 'YTD actual', 'amber', 'through today');
    ytd.paid = wp ? ytot('YTD pay', '', 'through today') : null;
    ytd.days = ytot('YTD days worked', '', 'through today');
    ytd.mi = wp ? ytot('YTD miles driven', '', 'through today') : null;
    ytd.hpm = wp ? ytot('YTD pay hrs / mile', '', 'through today') : null;
  }
  root.append(nav, sheet);
  if (editBar) root.appendChild(editBar);
  root.appendChild(totals);
  if (ytd) root.append(ytd.head, ytd.grid);
  root.appendChild(hint);

  prev.addEventListener('click', () => { st.weekStart = S.addDays(st.weekStart, -7); render(); });
  next.addEventListener('click', () => { st.weekStart = S.addDays(st.weekStart, 7); render(); });

  // The season list arrives in the background; the week renders from the
  // operator's own schedule without waiting for it.
  S.loadSeasons().then(s => { st.seasons = s || []; st.seasonsLoaded = true; render(); }).catch(() => {});

  async function render() {
    const profile = getProfile();
    if (!profile) return;
    const myToken = ++st.token;
    const today = S.todayIso();
    if (!st.weekStart) st.weekStart = S.weekStartOf(today);
    root.classList.toggle('hv-ro', st.readOnly);
    const ws = st.weekStart, we = S.addDays(ws, 6);
    const season = S.seasonFor(st.seasons, ws);
    const seasonEnd = S.seasonFor(st.seasons, we);
    label.textContent = S.fmtDate(ws) + ' – ' + S.fmtDate(we) + ', ' + S.fromIso(we).getFullYear();
    if (season) {
      pick.textContent = season.label + ' pick' + (seasonEnd && seasonEnd.id !== season.id ? ' → ' + seasonEnd.label : '');
      pick.className = 'hv-pick';
    } else { pick.textContent = st.seasonsLoaded ? 'before any pick on record' : ''; pick.className = 'hv-pick none'; }

    const resolved = A.resolveRange(ws, we, st.overrides);
    const nowMs = Date.now();
    const days = await Promise.all(resolved.map(async r => {
      const run = r.off ? null : await E.runFor(r, r.date, profile.depotKey).catch(() => null);
      const d = { r, run, hours: A.dayHours(r, run, today) };
      if (!run && d.hours.working) d.notRunning = await E.notOnAlternate(r, r.date, profile.depotKey).catch(() => false);
      return wp ? withMiles(afterWork(d, nowMs, today)) : d;
    }));
    if (myToken !== st.token) return;      // a newer render superseded this one

    rows.textContent = '';
    let anyRegistered = false;
    for (const d of days) {
      const { r, run, hours } = d;
      if (!r.unregistered) anyRegistered = true;
      const row = el('div', 'hv-row' + (r.date === today ? ' today' : '') + (hours.flagged ? ' flag' : '') + (!hours.past ? ' future' : ''));
      const dc = el('div', 'd', S.DAY_SHORT[S.dowOf(r.date)].toUpperCase());
      dc.appendChild(el('small', null, S.fmtDate(r.date).slice(4) + (r.date === today ? ' · today' : '')));

      const rc = el('div', 'run' + (r.off ? ' off' : ''));
      rc.appendChild(document.createTextNode(statusLabel(r, run)));
      if (!r.off && run && run.pieces[0]) rc.appendChild(document.createTextNode(' · ' + run.pieces.map(p => p.routeLabel).join(' / ')));
      if (r.extraShift) rc.appendChild(el('span', 'tag green', 'extra shift'));
      else if (r.source === 'assignment' && !r.off && r.patternRunNo && r.runNo !== r.patternRunNo) rc.appendChild(el('span', 'tag violet', 'swapped'));
      else if (r.source === 'assignment' && r.off && r.patternRunNo) rc.appendChild(el('span', 'tag red', 'override'));
      if (r.holidayDate && !r.unregistered) rc.appendChild(el('span', 'tag amber', 'holiday'));
      if (d.notRunning) rc.appendChild(el('span', 'tag red', 'not on the alternate schedule'));
      else if (hours.unknownRun) rc.appendChild(el('span', 'tag amber', 'not in paddle'));
      if (r.vacationWeek && r.source === 'assignment') rc.appendChild(el('span', 'tag amber', 'in vacation week'));
      if (opts.dayInfo && hours.working && !d.notRunning && !(run && run.dayType === 'alternate')) {   // already on the alternate paddle
        const inf = opts.dayInfo(r.date, run && run.pieces ? run.pieces.concat(run.shortRun && run.shortRun.pieces || []).map(p => p.routeLabel) : null);
        if (inf && inf.alt) rc.appendChild(el('span', 'tag red', 'alt schedule · check'));
      }
      const rowSeason = S.seasonFor(st.seasons, r.date);
      if (rowSeason && season && rowSeason.id !== season.id) rc.appendChild(el('span', 'tag', rowSeason.label));
      // The additional short run: a second line in the same form as the
      // regular run's (RUN 132 · 107), marked short.
      if (!r.off && r.shortRun) {
        const sr = run && run.shortRun;
        const l2 = el('div', 'run2');
        l2.appendChild(el('span', 'nw', 'RUN ' + r.shortRun.runNo + (sr && sr.pieces[0] ? ' · ' + sr.pieces.map(p => p.routeLabel).join(' / ') : '')));
        l2.appendChild(el('span', 'tag blue', 'short'));
        rc.appendChild(l2);
      }
      const ex = extrasText(r, hours);
      if (ex) rc.appendChild(el('span', 'ex', ex));

      const sc = el('div', 'n' + (hours.scheduledMin ? '' : ' dim') + (hours.unknownRun ? ' warn' : ''), hours.scheduledMin ? A.fmtHours(hours.scheduledMin) : '—');
      // Future days and plain days off show a dash; a day that was worked, or
      // that carries extras (holiday pay, sick pay logged as "other"), shows hours.
      const blank = hours.actualMin == null || (!hours.working && !(r.extras && r.extras.length) && !hours.payOverridden);
      if (wp) {
        // Actual = real time worked; Paid = what the day pays.
        const wBlank = hours.workMin == null || !hours.working;
        // Route time; pieces of 0:00 add nothing and a day without any shows a dash.
        const rt = el('div', 'n' + (hours.routeMin ? '' : ' dim') + (hours.unknownRun ? ' warn' : ''), hours.routeMin ? A.fmtHours(hours.routeMin) : '—');
        row.append(dc, rc, rt,
          el('div', 'n' + (wBlank ? ' dim' : ''), wBlank ? '—' : A.fmtHours(hours.workMin)),
          el('div', 'n paid' + (blank ? ' dim' : ''), blank ? '—' : A.fmtHours(hours.paidMin)),
          miBox(el('div', 'n mi-a' + (d.mi ? '' : ' dim'), fmtMi(d.mi)), el('div', 'n mi-b' + (d.mi ? '' : ' dim'), fmtHpm(d.payH, d.mi))));
      } else {
        const ac = el('div', 'n' + (blank ? ' dim' : ''), blank ? '—' : A.fmtHours(hours.actualMin));
        row.append(dc, rc, sc, ac);
      }
      if (!r.unregistered || r.date >= (st.seasons[0] ? st.seasons[0].start : '0000')) {
        // Checked at tap time, so switching modes needs no redraw.
        row.addEventListener('click', () => { if (!st.readOnly) onEditDay(r); });
      }
      rows.appendChild(row);
    }

    // Vacation is paid by the week, not by the day, so it is stated once
    // rather than smeared across seven rows that each read "VACATION".
    const t = A.weekTotals(days, today);
    if (t.vacationWeeks) {
      const vr = el('div', 'hv-row flag');
      const vd = el('div', 'd', 'VAC');
      vd.appendChild(el('small', null, 'week'));
      const vc = el('div', 'run');
      vc.appendChild(document.createTextNode('VACATION WEEK'));
      vc.appendChild(el('span', 'ex', 'Paid by the week, whatever the pick says.'));
      const started = ws <= today;
      if (wp) {
        vc.lastChild.textContent = 'Paid 44 hours by the week; nothing worked.';
        vr.append(vd, vc,
          el('div', 'n dim', '—'),
          el('div', 'n' + (started ? '' : ' dim'), started ? '0.00' : '—'),
          el('div', 'n paid' + (started ? '' : ' dim'), started ? A.fmtHours(t.vacationMin) : '—'),
          miBox(el('div', 'n mi-a dim', '—'), el('div', 'n mi-b dim', '—')));
      } else {
        vr.append(vd, vc,
          el('div', 'n', A.fmtHours(t.vacationMin)),
          el('div', 'n' + (started ? '' : ' dim'), started ? A.fmtHours(t.vacationMin) : '—'));
      }
      rows.appendChild(vr);
    }
    // Scheduled on My Run = route time: pull-out / relief to pull-in / relief
    // of every piece, short runs included.
    tSch.v.textContent = A.fmtHours(wp ? t.routeMin : t.scheduledMin);
    tAct.v.textContent = A.fmtHours(wp ? t.workMin : t.actualMin);
    if (tPaid) tPaid.v.textContent = A.fmtHours(t.paidMin);
    tDays.v.textContent = String(t.daysWorked);
    if (tMi) { const m = sumMiles(days); tMi.v.textContent = fmtMi(m.mi); tHpm.v.textContent = fmtHpm(m.h, m.mi); tMi.s.textContent = tHpm.s.textContent = milesNote(m, tMi.s.textContent); }
    const whole = we < today;
    tAct.s.textContent = whole ? 'full week' : (ws > today ? 'not started' : 'through today');
    // On My Run the Scheduled box adds up finished days too, like Actual.
    if (wp) tSch.s.textContent = 'route time · ' + (whole ? 'full week' : ws > today ? 'not started' : 'work done so far');
    tDays.s.textContent = tAct.s.textContent;
    if (tPaid) tPaid.s.textContent = tAct.s.textContent;
    if (tMi) { const m = sumMiles(days); tMi.s.textContent = milesNote(m, 'scheduled · ' + tAct.s.textContent); tHpm.s.textContent = milesNote(m, tAct.s.textContent); }
    if (ytd) renderYtd(profile, today, we).catch(() => {});
    const sync = A.getState().sync;
    setHint(anyRegistered
      ? (st.readOnly ? hintRead : HINT_EDIT)
      : sync.status === 'connecting' ? 'Loading your schedule…'
      : sync.status === 'error' && !A.getState().patterns.length ? 'Can’t load your schedule right now (' + sync.error + '). It will retry by itself.'
      : 'Nothing is registered for this week. Set up your pick on My run and every week from its start date fills in by itself.');
  }

  /** Year to date, from the work year's first day through today. Worked
   *  out again only when the schedule or the day changes. */
  async function renderYtd(profile, today, weekEnd) {
    // Year to date runs up to the end of the week on screen (never past today).
    // A week that has not started yet belongs to its own work year: the first
    // week of a new year reads 0, not the old year's total.
    const ahead = !!weekEnd && S.addDays(weekEnd, -6) > today;
    const ref = weekEnd && (weekEnd < today || ahead) ? weekEnd : today;
    let years = [];
    try { await S.loadSeasons(); years = window.PaPicks && window.PaPicks.loadYears ? await window.PaPicks.loadYears() : []; } catch (_) {}
    const y = years.length ? window.PaPicks.workYearFor(years, ref) : null;
    if (!y) {
      ytd.head.textContent = 'Year to date · set "New Work Year" in the pick sheet';
      ytd.sch.textContent = ytd.act.textContent = ytd.days.textContent = '—';
      if (ytd.paid) ytd.paid.textContent = '—';
      if (ytd.mi) ytd.mi.textContent = ytd.hpm.textContent = '—';
      return;
    }
    // The 10-minute slot lets today's run count once it has finished.
    const key = A.getState().version + '|' + ref + '|' + y.start + '|' + Object.keys(st.overrides || {}).length + '|' + Math.floor(Date.now() / 600000);
    const notYet = y.start > today;          // the whole work year is still ahead
    const upTo = ref < today ? ref : today;
    const to = upTo < y.last ? upTo : y.last;
    ytd.head.textContent = 'Year to date · since ' + S.fmtDate(y.start) + ', ' + S.fromIso(y.start).getFullYear() + (notYet ? ' · not started' : to < today ? ' · through ' + S.fmtDate(to) : '');
    const sub = notYet ? 'not started' : to < today ? 'through ' + S.fmtDate(to) : 'through today';
    ytd.grid.querySelectorAll('.hv-tot-s').forEach(n => { n.textContent = n.textContent.replace(/through .*|not started/, sub); });
    if (ytd.key === key) return;
    ytd.key = key;
    const from = y.start;
    const resolved = from <= to ? A.resolveRange(from, to, st.overrides) : [];
    const nowMs = Date.now();
    const days = await Promise.all(resolved.map(async r => {
      const run = r.off ? null : await E.runFor(r, r.date, profile.depotKey).catch(() => null);
      const d = { r, run, hours: A.dayHours(r, run, today) };
      return wp ? withMiles(afterWork(d, nowMs, today)) : d;
    }));
    if (ytd.key !== key) return;            // a newer one started meanwhile
    const t = A.weekTotals(days, to);
    // Scheduled through the chosen day: the vacation weeks that have started count
    // their 44 hours (weekTotals adds each week once).
    ytd.sch.textContent = A.fmtHours(wp ? t.routeMin : t.scheduledMin);
    ytd.act.textContent = A.fmtHours(wp ? t.workMin : t.actualMin);
    if (ytd.paid) ytd.paid.textContent = A.fmtHours(t.paidMin);
    ytd.days.textContent = String(t.daysWorked);
    if (ytd.mi) {
      const m = sumMiles(days); ytd.mi.textContent = fmtMi(m.mi); ytd.hpm.textContent = fmtHpm(m.h, m.mi);
      const subs = ytd.grid.querySelectorAll('.hv-tot-s'), note = milesNote(m, sub);
      subs[subs.length - 2].textContent = subs[subs.length - 1].textContent = note;
    }
  }

  return {
    render,
    state: st,
    setReadOnly(v) { st.readOnly = !!v; render(); },
    setOverrides(ov) { st.overrides = ov || {}; render(); }
  };
}
