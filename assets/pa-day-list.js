// ==========================================================================
// My Run > Today: the day as one list, in the order it is driven. Each row is
// a departure: its time, the stop it leaves from, and the leader's bus with the
// leader's departure time. A tap opens the trip's stops
// (the Stops panel of assets/pa-trip-stops.js). After the last trip before a
// break, and at the end of the day, a row says where and when it arrives.
//
// Below it, the detours on the run's routes in the same rows.
//
// Pure: card models in (pa-my-trips myTripCards + tripLeaders), HTML out.
// ==========================================================================
import { fmtClock, fmtDur, diffText } from './pa-schedule.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Stop names without SEPTA's stop codes ("- MBNS", "- FS"), as on the printed paddle.
export const stopName = n => String(n || '—').replace(/\s*-\s*(FS|NS|MBFS|MBNS|MB)\b.*$/i, '').replace(/Trans(it|portation) Center/i, 'TC').trim();
const stop = n => esc(stopName(n));
const row = (t, body, tail) => '<span class="dl-t">' + fmtClock(t) + '</span><span class="dl-dot"></span><span class="dl-body">' + body + '</span>' + (tail || '');

// lead: undefined = still loading, null = no bus ahead, { unknown } or the leader.
// same: the row above names this block already; its spot stays empty, so the
// departure times stay in line (deen).
function leaderHtml(lead, same) {
  if (lead === undefined) return 'Leader …';
  if (!lead) return 'No bus ahead';
  if (lead.unknown) return 'Leader not known';
  const T = globalThis.PaTags;
  // Its bus number (deen); route/block until the bus is known.
  const tag = T && lead.vid ? T.busTag(lead.vid) : T ? T.blockTag(lead.route, lead.block) : '<b>' + esc(lead.block) + '</b>';
  return 'Leader ' + '<span class="dl-tag' + (same ? ' dl-same' : '') + '">' + tag + '</span>' + ' <b>' + fmtClock(lead.s) + '</b>' +
    (lead.from ? '<span class="dl-from"> from ' + stop(lead.from) + '</span>' : '');   // it starts at another stop
}

function lateHtml(lv) {
  if (!lv || !lv.next_stop_name) return '';
  const late = parseInt(lv.late) || 0;
  const [cls, txt] = late === 0 ? ['ontime', 'On Time'] : late < 0 ? ['early', -late + 'm early'] : [late < 6 ? 'mild' : 'bad', '+' + late + 'm late'];
  return '<span class="dl-live"><span class="dl-live-n">➜ ' + esc(lv.next_stop_name) + '</span><span class="late-tag ' + cls + '">' + txt + '</span></span>';
}

// "!": this trip on the official paddle is not the one in SEPTA's live schedule.
const diffHtml = d => '<span class="dl-diff"><b class="pa-warn" aria-label="Attention">!</b> ' + esc(diffText(d)) + '</span>';

function tripHtml(c, lead, same, manyRoutes, mark) {
  const TS = globalThis.PaTripStops;
  const open = TS.open.has(c.key);
  const body = '<span class="dl-loc">' + stop(c.first) + '</span><span class="dl-lead">' + leaderHtml(lead, same) + '</span>' + (c.done ? '' : lateHtml(c.live)) + (mark && c.diff ? diffHtml(c.diff) : '');
  const tail = '<span class="dl-dir">' + esc((manyRoutes ? c.route + ' ' : '') + (c.dirShort === '—' ? '' : c.dirShort || '')) + '</span><span class="st-chev">▾</span>';
  return '<div class="dl-row' + (c.inService ? ' dl-now' : '') + (c.done ? ' dl-done' : '') + TS.openCls(c.key) + '" data-stops="' + esc(c.key) + '">' +
    '<button type="button" class="dl-main" data-k="main" data-exp="loc" aria-expanded="' + open + '">' + row(c.s, body, tail) + '</button>' +
    TS.stopsHtml(c.key, c.item) + '</div>';
}

// Where the trip that ends a stretch of work arrives, and what comes then.
function arriveHtml(c, endPiece) {
  const then = endPiece.endMin == null || endPiece.endType === 'CG' ? '' : ' · ' + (endPiece.endType === 'I' ? 'Pull in ' : 'Relief ') + fmtClock(endPiece.endMin);
  return '<div class="dl-row dl-end' + (c.done ? ' dl-done' : '') + '" data-k="end' + esc(c.key) + '"><div class="dl-main">' +
    row(c.e, '<span class="dl-loc">' + stop(c.last) + '</span><span class="dl-lead">Arrive' + then + '</span>') + '</div></div>';
}

//   cards    the day's trips in order; finished ones stay, grayed out
//   leaders  Map card key -> leader (see leaderHtml), null while loading
export function dayListHtml(cards, leaders) {
  const manyRoutes = new Set(cards.map(c => c.route)).size > 1;
  // A run whose every trip is missing from the live schedule says so once, under
  // the scorecard (home.html paintDiffer), not on every row.
  const mark = !cards.every(c => c.diff && c.diff.kind === 'missing');
  let above = null, h = '';               // above: the leader's block on the row above
  cards.forEach((c, i) => {
    const nx = cards[i + 1];
    const lead = leaders ? leaders.get(c.key) : undefined, block = (lead && lead.block) || null;
    // The first trip not finished names its leader again: the grayed rows are not
    // where the operator looks for it.
    if (!c.done && i && cards[i - 1].done) above = null;
    h += tripHtml(c, lead, !!block && block === above, manyRoutes, mark);
    above = block;
    // A route change (CG) keeps the same bus: no break in the list.
    const breaks = !nx || nx.runNo !== c.runNo || (nx.piece !== c.piece && c.piece.endType !== 'CG');
    if (!breaks) return;
    h += arriveHtml(c, c.piece);
    if (!nx) return;
    const gap = nx.piece.startMin != null && c.piece.endMin != null ? nx.piece.startMin - c.piece.endMin : 0;
    h += '<div class="dl-gap" data-k="gap' + esc(c.key) + '">' + (nx.runNo !== c.runNo ? 'Run ' + esc(nx.runNo) + ' · ' : gap > 0 ? 'Swing ' + esc(fmtDur(gap)) + ' · ' : '') +
      (nx.piece.startType === 'O' ? 'Pull out ' : 'Relief ') + (nx.piece.startMin != null ? fmtClock(nx.piece.startMin) : '') + '</div>';
  });
  return '<div class="dl" data-k="list">' + h + '</div>';
}

// ---- detours (cards of pa-live fetchDetours): one look for My Run, the
// Detours page and Live's Detours view (deen) ------------------------------
// SEPTA's "12/18/2026  12:30 PM" -> "Dec 18, 12:30 PM"; anything else as it is.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function when(t) {
  const m = /^(\d{1,2})\/(\d{1,2})\/\d{4}\s*(.*)$/.exec(t || '');
  return m && MON[m[1] - 1] ? MON[m[1] - 1] + ' ' + Number(m[2]) + (m[3] ? ', ' + m[3].trim() : '') : String(t || '');
}
/**
 * SEPTA's detour text as lines (deen): the days and dates first, then the
 * direction and street ("SB via 17th"), then every left and right turn on its
 * own line. "Reg Rt" ends the detour: it and what follows stay on the last
 * turn's line. A text with no "via" and no turns stays one line.
 */
export function detourLines(msg) {
  const NL = '\n';
  const clean = s => s.replace(/^[\s,]+|[\s,]+$/g, '');
  const text = String(msg || '').replace(/\s+/g, ' ');
  const turns = s => s
    .replace(/(^|[\s,/])(L|R|Left|Right) ?-+ ?(?=\S)/gi, (m, a, t) => NL + t.charAt(0).toUpperCase() + ' - ')
    .replace(/[\s,/]+((?:turn|bare|bear) (?:left|right)\b)/gi, NL + '$1');
  const via = /(?:\b[NSEW]\/?B )?\bvia\b/i.exec(text);
  const head = via ? text.slice(0, via.index) : '', way = via ? text.slice(via.index) : text;
  return [head, ...turns(way).split(NL)].map(clean).filter(Boolean);
}
const detourRow = d => {
  const place = [d.startLocation && 'From ' + d.startLocation, d.endLocation && 'to ' + d.endLocation].filter(Boolean).join(' ');
  const dates = [d.startDate && 'From ' + when(d.startDate), d.endDate && 'until ' + when(d.endDate)].filter(Boolean).join(' ');
  return '<div class="dl-row dl-detour"><div class="dl-main"><span class="dl-t">' + esc(d.routeId + ' ' + d.direction) + '</span><span class="dl-dot"></span><span class="dl-body">' +
    '<span class="dl-loc">' + esc(d.reason || 'Detour') + '</span>' +
    (place ? '<span class="dl-lead">' + esc(place.charAt(0).toUpperCase() + place.slice(1)) + '</span>' : '') +
    (dates ? '<span class="dl-lead">' + esc(dates.charAt(0).toUpperCase() + dates.slice(1)) + '</span>' : '') +
    detourLines(d.message).map(l => '<span class="dl-msg' + (/^[LR] - /.test(l) ? ' dl-turn' : '') + '">' + esc(l) + '</span>').join('') + '</span></div></div>';
};
export const detoursHtml = cards => cards.map(detourRow).join('');
/** A boxed list with its heading, for the Detours page and Live's Detours
 *  (My Run builds the same box itself). */
export const detourBoxHtml = (cards, title) => '<div class="dl"><div class="dl-gap">' + esc(title) + '</div>' + detoursHtml(cards) + '</div>';
export const detourNoteHtml = (text, bad) => '<div class="dl-row dl-note' + (bad ? ' dl-bad' : '') + '">' + esc(text) + '</div>';
