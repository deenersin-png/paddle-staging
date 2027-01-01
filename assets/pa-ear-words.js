// What the app's own listener (pa-ear.js) can hear: sentences like the ones people
// ask. Its word model is made from these, so words that often follow each other
// here are heard more easily. Only words the listener's dictionary has.
const ONES = 'one two three four five six seven eight nine'.split(' ');
const TEENS = 'ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const two = n => n < 10 ? ONES[n - 1] : n < 20 ? TEENS[n - 10] : TENS[(n - n % 10) / 10 - 2] + (n % 10 ? ' ' + ONES[n % 10 - 1] : '');
const pair = n => n < 10 ? 'oh ' + two(n) : two(n);
const digits = s => [...s].map(c => c === '0' ? 'zero' : ONES[c - 1]).join(' ');
const DAYS = 'today tomorrow monday tuesday wednesday thursday friday saturday sunday weekday'.split(' ');
const DEPOTS = ['callow hill', 'callow hill bus', 'callow hill rail', 'frankford', 'mid vale', 'elmwood', 'allegheny', 'frontier', 'southern', 'victory'];
const ENDS = ['what time is it pulling out', 'what time does it pull out', 'what time does it pull in', 'what time is it pulling in', 'pull out', 'pull in', 'pull out time', 'pull in time',
  'what time does it finish', 'what time do i finish', 'when do i finish', 'finish', 'finish time', 'start time', 'what route is it on', 'what block is it on', 'route', 'block number', ...DAYS, ...DEPOTS];

export function sentences() {
  const out = [], runs = [], fours = [];
  for (let n = 1; n < 1000; n += n < 100 ? 3 : 7) {
    const h = Math.floor(n / 100), r = n % 100;
    runs.push(h ? ONES[h - 1] + ' ' + (r ? pair(r) : 'hundred') : two(n));
    if (n % 5 === 0) runs.push(digits(String(n)));
    if (h && r && n % 9 === 0) runs.push(ONES[h - 1] + ' hundred ' + two(r));
  }
  for (let n = 1003; n < 10000; n += 23) fours.push(n % 5 ? two(Math.floor(n / 100)) + ' ' + (n % 100 ? pair(n % 100) : 'hundred') : digits(String(n)));
  runs.forEach((r, i) => { out.push('run ' + r); out.push('run ' + r + ' ' + ENDS[i % ENDS.length]); });
  fours.forEach((f, i) => out.push((i % 2 ? 'bus ' : 'block ') + f));
  ENDS.forEach((e, i) => out.push(e));
  runs.forEach((r, i) => { if (i % 12 === 0) out.push('what time does run ' + r + ' ' + ['pull out', 'pull in', 'finish'][i / 12 % 3], 'what route is run ' + r + ' on', 'what block is run ' + r + ' on'); });
  fours.forEach((f, i) => { if (i % 20 === 0) out.push('where is bus ' + f, 'what run is bus ' + f + ' on', 'what bus is on block ' + f); });
  out.push('rail', 'bus', 'block', 'run', 'the bus', 'the block', 'the run', 'yes', 'trolley', 'zero', 'and', 'number', 'run number', 'bus number', 'block number', 'alternate', '[unk]');
  return out;
}

/** Heard words -> words for parseQuestion: sound-alikes between numbers are "one". */
export function clean(text) {
  const NUM = '(?:oh|zero|' + [...ONES, ...TEENS, ...TENS, 'hundred'].join('|') + ')';
  return (' ' + text + ' ').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ')
    .replace(new RegExp('(?<= ' + NUM + ' )(?:when|what|run)(?= ' + NUM + ' )', 'g'), 'one')
    .replace(new RegExp('^ (?:when|what)(?= ' + NUM + ' )'), ' one')             // "one twelve": parseQuestion knows it can be "run twelve"
    .replace(/ pulling $/, ' pull in ').trim();
}
