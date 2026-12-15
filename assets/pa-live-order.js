// ==========================================================================
// Paddle App — Live: the order buses are drawn in along a direction's line.
//
// User rules (route 52, 2026-12-15):
//  - Live buses go in their ACTUAL order on the street: the stop they are
//    heading to (SEPTA's next_stop_sequence), the same order the tag colours
//    use (green / red / yellow). Two buses heading to the same stop are a tie
//    and the lower number leads - a GPS dot a few yards further on does not
//    put #4 ahead of #1 (9504 and 9509 both at stop 12 on 54th St, 9:52 AM).
//    Stop numbers only compare between trips that start at the same stop
//    (`pat`); otherwise the GPS spot decides.
//  - A black / gray bus (no live data) goes where its timetable puts it, but
//    keeps its number's slot: behind the bus before it, ahead of the next
//    live bus after it (black #2 right behind green #1, not past it).
//
//   placeInOrder(list)   list: [{ seq, p, timed, pos, pat }]
//     seq   1, 2, 3… trip order (1 = earliest trip)
//     p     progress along the line 0…1, bigger = further along (GPS spot
//           for a live bus, timetable spot for a timed one)
//     timed true for a timetable-placed (black / gray) bus
//     pos   live: the next stop's sequence number on its trip
//     pat   live: the trip's first stop (stop numbers compare only within one)
//   Sets p of every entry in place so the drawn order is that order; a live
//   bus moves only by the hair needed to stand behind the one ahead of it.
// ==========================================================================

const EPS = 0.002;   // of the line: a hair between two buses at one spot

// b should be drawn ahead of a (both live, same trip pattern).
const aheadByStop = (a, b) => a.pat != null && a.pat === b.pat && a.pos > 0 && b.pos > 0 &&
  (b.pos > a.pos || (b.pos === a.pos && b.seq < a.seq));

export function placeInOrder(list) {
  const ok = x => x && x.p != null && isFinite(x.p);
  // Live buses: furthest along first by GPS, then swapped where the stop
  // order says otherwise (only between neighbours on the same pattern).
  const live = list.filter(x => ok(x) && !x.timed).sort((a, b) => b.p - a.p || (a.seq || 0) - (b.seq || 0));
  for (let i = 1; i < live.length; i++) {
    for (let j = i; j > 0 && aheadByStop(live[j - 1], live[j]); j--) [live[j - 1], live[j]] = [live[j], live[j - 1]];
  }
  // Timetable buses take their number's slot: before the first bus with a
  // higher number (the order the cards use).
  const seq = live.slice();
  list.filter(x => ok(x) && x.timed && x.seq != null).sort((a, b) => a.seq - b.seq).forEach(g => {
    const k = seq.findIndex(x => x.seq != null && x.seq > g.seq);
    seq.splice(k < 0 ? seq.length : k, 0, g);
  });
  // Heights, front to back: never ahead of the bus before.
  let hi = Infinity;
  seq.forEach((x, i) => {
    if (x.timed) {
      // Where the timetable says, but not behind the next live bus.
      let lo = -Infinity;
      for (let j = i + 1; j < seq.length; j++) if (!seq[j].timed) { lo = seq[j].p; break; }
      if (lo > hi - EPS) lo = hi - EPS;
      x.p = Math.max(x.p, lo);
    }
    if (x.p > hi - EPS) x.p = hi - EPS;
    hi = x.p;
  });
  return list;
}
