// ==========================================================================
// Trip numbers on the trip sheets (Trip Sheets page and My Run), one rule
// for both so a trip has the same number everywhere:
//   "#1 EB"  - the trip's number in its direction for the service day, by
//              start time (after-midnight trips are the day's last, highest)
//   "2/4 WB" - its place among its block's trips in that direction
//
//   PaTripNum.number([{ blk, s, e, dir }])  one route, one service day
//     -> { num: Map 'blk|s' -> n, pos: Map 'blk|s' -> [place, total] }
// A trip listed twice (same block and start) counts once. Strictly by start
// time; the same minute: the earlier end, then the lower block.
// ==========================================================================
(function () {
  'use strict';
  function number(list) {
    const all = new Map();
    for (const x of list || []) {
      if (!x || x.s == null || x.e == null) continue;
      const blk = String(x.blk), k = blk + '|' + x.s;
      if (!all.has(k)) all.set(k, { k, blk, s: x.s, e: x.e, dir: String(x.dir) });
    }
    const num = new Map(), count = new Map(), pos = new Map(), per = new Map();
    [...all.values()].sort((a, b) => a.s - b.s || a.e - b.e || a.blk.localeCompare(b.blk)).forEach(x => {
      const n = (count.get(x.dir) || 0) + 1;
      count.set(x.dir, n);
      num.set(x.k, n);
      const bk = x.blk + '|' + x.dir, p = (per.get(bk) || 0) + 1;
      per.set(bk, p);
      pos.set(x.k, [p, bk]);
    });
    for (const [k, v] of pos) pos.set(k, [v[0], per.get(v[1])]);
    return { num, pos };
  }
  globalThis.PaTripNum = { number };
})();
