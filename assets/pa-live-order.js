// ==========================================================================
// Paddle App — Live: keep timetable-placed buses in number order.
//
// A black / gray bus has no live position, so it is drawn where its
// timetable puts it. When the bus ahead of it (the number before) is running
// late, the timetable spot can be AHEAD of that live bus — route 52,
// 2026-12-15: black #3 (block 9512) drawn past green #2 (9509, ~25 min late).
// So a timetable-placed bus never goes ahead of the bus with the number
// before its own, nor behind the next live bus after it.
//
//   keepOrder(list)   list: [{ seq, p, timed }]
//     seq   1, 2, 3… trip order (1 = earliest trip, furthest along)
//     p     progress along the line, 0…1 of the line, bigger = further along
//     timed true for a timetable-placed bus (its p may move)
//   Changes p of the timed entries in place.
// ==========================================================================

const EPS = 0.002;   // of the line

export function keepOrder(list) {
  const xs = list.filter(x => x && x.p != null && isFinite(x.p) && x.seq != null).sort((a, b) => a.seq - b.seq);
  for (let i = 0; i < xs.length; i++) {
    const g = xs[i];
    if (!g.timed) continue;
    // The bus just ahead in number (already settled if it was timed too) …
    const hi = i > 0 ? xs[i - 1].p : Infinity;
    // … and the next live bus behind it.
    let lo = -Infinity;
    for (let j = i + 1; j < xs.length; j++) if (!xs[j].timed) { lo = xs[j].p; break; }
    // Those two passed each other: staying behind the one ahead wins.
    if (lo > hi) lo = hi;
    // A hair behind the bus ahead, so its tag also lines up behind it.
    if (g.p >= hi) g.p = Math.max(lo, hi - EPS);
    g.p = Math.max(g.p, lo);
  }
  return list;
}
