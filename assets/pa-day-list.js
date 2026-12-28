// ==========================================================================
// My Run > Today: the day as one list, in the order it is driven. Each row is
// a departure: its time, the stop it leaves from, and the leader's block with
// the leader's departure time. A tap opens the trip's stops (the Stops |
// Connections panel of assets/pa-trip-stops.js). After the last trip before a
// break, and at the end of the day, a row says where and when it arrives.
//
// Pure: card models in (pa-my-trips myTripCards + tripLeaders), HTML out.
// ==========================================================================
import { fmtClock, fmtDur } from './pa-schedule.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Stop names without SEPTA's stop codes ("- MBNS", "- FS"), as on the printed paddle.
const stop = n => esc(String(n || '—').replace(/\s*-\s*(FS|NS|MBFS|MBNS|MB)\b.*$/i, '').replace(/Trans(it|portation) Center/i, 'TC').trim());
const row = (t, body, tail) => '<span class="dl-t">' + fmtClock(t) + '</span><span class="dl-dot"></span><span class="dl-body">' + body + '</span>' + (tail || '');

// lead: undefined = still loading, null = no bus ahead, { unknown } or the leader.
function leaderHtml(lead) {
  if (lead === undefined) return 'Leader …';
  if (!lead) return 'No bus ahead';
  if (lead.unknown) return 'Leader not known';
  const T = globalThis.PaTags;
  return 'Leader ' + (T ? T.blockTag(lead.route, lead.block) : '<b>' + esc(lead.block) + '</b>') + ' <b>' + fmtClock(lead.s) + '</b>' +
    (lead.from ? '<span class="dl-from"> from ' + stop(lead.from) + '</span>' : '');   // it starts at another stop
}

function lateHtml(lv) {
  if (!lv || !lv.next_stop_name) return '';
  const late = parseInt(lv.late) || 0;
  const [cls, txt] = late === 0 ? ['ontime', 'On Time'] : late < 0 ? ['early', -late + 'm early'] : [late < 6 ? 'mild' : 'bad', '+' + late + 'm late'];
  return '<span class="dl-live"><span class="dl-live-n">➜ ' + esc(lv.next_stop_name) + '</span><span class="late-tag ' + cls + '">' + txt + '</span></span>';
}

function tripHtml(c, lead, manyRoutes) {
  const TS = globalThis.PaTripStops;
  const open = TS.open.has(c.key) || TS.openCx.has(c.key);
  const body = '<span class="dl-loc">' + stop(c.first) + '</span><span class="dl-lead">' + leaderHtml(lead) + '</span>' + (c.done ? '' : lateHtml(c.live));
  const tail = '<span class="dl-dir">' + esc((manyRoutes ? c.route + ' ' : '') + (c.dirShort === '—' ? '' : c.dirShort || '')) + '</span><span class="st-chev">▾</span>';
  return '<div class="dl-row' + (c.inService ? ' dl-now' : '') + (c.done ? ' dl-done' : '') + TS.openCls(c.key) + '" data-stops="' + esc(c.key) + '">' +
    '<button type="button" class="dl-main" data-k="main" data-exp="loc" aria-expanded="' + open + '">' + row(c.s, body, tail) + '</button>' +
    TS.panelsHtml(c.key, c.item) + '</div>';
}

// Where the trip that ends a stretch of work arrives, and what comes then.
function arriveHtml(c, endPiece) {
  const then = endPiece.endMin == null || endPiece.endType === 'CG' ? '' : ' · ' + (endPiece.endType === 'I' ? 'Pull in ' : 'Relief ') + fmtClock(endPiece.endMin);
  return '<div class="dl-row dl-end' + (c.done ? ' dl-done' : '') + '" data-k="end' + esc(c.key) + '"><div class="dl-main">' +
    row(c.e, '<span class="dl-loc">' + stop(c.last) + '</span><span class="dl-lead">Arrive' + then + '</span>') + '</div></div>';
}

//   cards    the day's trips in order
//   leaders  Map card key -> leader (see leaderHtml), null while loading
export function dayListHtml(cards, leaders, showDone) {
  const manyRoutes = new Set(cards.map(c => c.route)).size > 1;
  const done = [], rest = [];
  cards.forEach((c, i) => {
    const out = c.done ? done : rest, nx = cards[i + 1];
    out.push(tripHtml(c, leaders ? leaders.get(c.key) : undefined, manyRoutes));
    // A route change (CG) keeps the same bus: no break in the list.
    const breaks = !nx || nx.runNo !== c.runNo || (nx.piece !== c.piece && c.piece.endType !== 'CG');
    if (!breaks) return;
    out.push(arriveHtml(c, c.piece));
    if (!nx) return;
    const gap = nx.piece.startMin != null && c.piece.endMin != null ? nx.piece.startMin - c.piece.endMin : 0;
    out.push('<div class="dl-gap" data-k="gap' + esc(c.key) + '">' + (nx.runNo !== c.runNo ? 'Run ' + esc(nx.runNo) + ' · ' : gap > 0 ? 'Swing ' + esc(fmtDur(gap)) + ' · ' : '') +
      (nx.piece.startType === 'O' ? 'Pull out ' : 'Relief ') + (nx.piece.startMin != null ? fmtClock(nx.piece.startMin) : '') + '</div>');
  });
  const n = cards.filter(c => c.done).length;
  return (n ? '<button type="button" class="ts-done-bar" data-k="donebar" data-done-toggle aria-expanded="' + !!showDone + '">Finished trips (' + n + ')<span class="st-chev">▾</span></button>' : '') +
    '<div class="dl" data-k="list">' + (showDone ? done.join('') : '') + rest.join('') + '</div>';
}
