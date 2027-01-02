// What the app's own listener (pa-ear.js) can hear: sentences like the ones people
// ask. Its word model is made from these, so words that often follow each other
// here are heard more easily. Only words the listener's dictionary has.
const ONES = 'one two three four five six seven eight nine'.split(' ');
const TEENS = 'ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const two = n => n < 10 ? ONES[n - 1] : n < 20 ? TEENS[n - 10] : TENS[(n - n % 10) / 10 - 2] + (n % 10 ? ' ' + ONES[n % 10 - 1] : '');
// How questions often begin. Without these, "tell me run 874" is heard as "twenty run 874".
const STARTS = ['tell me', 'okay', 'uh', 'um', 'hey', 'what about', 'show me', 'and'];
const pair = n => n < 10 ? 'oh ' + two(n) : two(n);
const digits = s => [...s].map(c => c === '0' ? 'zero' : ONES[c - 1]).join(' ');
const DAYS = 'today tomorrow monday tuesday wednesday thursday friday saturday sunday weekday'.split(' ');
const DEPOTS = ['callow hill', 'callow hill bus', 'callow hill rail', 'frankford', 'frankford bus', 'frankford rail', 'mid vale', 'elmwood', 'allegheny', 'frontier', 'southern',
  'victory', 'victory bus', 'victory trolley', 'calmly', 'comely'];     // Comly is not in the dictionary: these two sound like it
const ENDS = ['what time is it pulling out', 'what time does it pull out', 'what time does it pull in', 'what time is it pulling in', 'pull out', 'pull in', 'pull out time', 'pull in time',
  'what time does it finish', 'when does it finish', 'when does it pull out', 'what time do i finish', 'when do i finish', 'finish', 'finish time', 'start time', 'what route is it on', 'what block is it on', 'route', 'block number', ...DAYS, ...DEPOTS];

/** `mine`: the run and block numbers of the chosen depot. Most questions are about those, so
 *  they count more; every other number can still be heard. */
export function sentences(mine = {}) {
  const out = [], runs = [], fours = [];
  // Every number once: a pair of words that is not here ("one twelve") is hardly ever heard,
  // least of all with an accent (deen's 112, Jan 2027).
  const say = (n, h = Math.floor(n / 100), r = n % 100) => h ? ONES[h - 1] + ' ' + (r ? pair(r) : 'hundred') : two(n);
  for (let n = 1; n < 1000; n++) {
    const h = Math.floor(n / 100), r = n % 100;
    runs.push(say(n));
    if (n % 5 === 0) runs.push(digits(String(n)));
    if (h && r && n % 9 === 0) runs.push(ONES[h - 1] + ' hundred ' + two(r));
  }
  const four = n => two(Math.floor(n / 100)) + ' ' + (n % 100 ? pair(n % 100) : 'hundred');
  for (let n = 1003; n < 10000; n += 23) fours.push(n % 5 ? four(n) : digits(String(n)));
  runs.forEach((r, i) => { out.push('run ' + r); if (i % 6 === 0) out.push('run ' + r + ' ' + ENDS[i / 6 % ENDS.length]); if (i % 10 === 0) out.push(STARTS[i / 10 % STARTS.length] + ' run ' + r); });
  fours.forEach((f, i) => {
    const k = i % 2 ? 'bus ' : 'block ';
    out.push(k + f);
    if (i % 10 === 0) out.push(STARTS[i / 10 % STARTS.length] + (i % 20 ? ' bus ' : ' block ') + f);
    if (i % 15 === 0) out.push(k + f + ' ' + ENDS[i / 15 % ENDS.length]);
  });
  ENDS.forEach(e => out.push(e));
  runs.forEach((r, i) => { if (i % 36 === 0) out.push('what time does run ' + r + ' ' + ['pull out', 'pull in', 'finish'][i / 36 % 3], 'what route is run ' + r + ' on', 'what block is run ' + r + ' on'); });
  fours.forEach((f, i) => { if (i % 20 === 0) out.push('where is bus ' + f, 'what run is bus ' + f + ' on', 'what bus is on block ' + f); });
  // A depot first, to switch to another one: "callow hill four oh two" (deen). Every depot with every way a number begins.
  DEPOTS.forEach((d, i) => {
    for (let h = 0; h < 10; h++) { const n = h * 100 + (i * 37 + h * 11) % 99 + 1; out.push(d + ' ' + say(n), d + ' run ' + say(n), 'run ' + say(n) + ' ' + d); }
    out.push(d, 'what about ' + d, 'show me ' + d, 'okay ' + d);
  });
  // A follow-up about the same run on another day.
  for (const d of [...DAYS, 'alternate', 'weekday schedule', 'saturday schedule', 'sunday schedule', 'alternate schedule']) out.push(d, 'pull up ' + d, 'okay pull up ' + d, 'pull up the ' + d, 'what about ' + d, 'show me ' + d, 'on ' + d);
  for (const n of mine.runs || []) if (n > 0 && n < 1000) { const r = say(+n); for (let i = 0; i < 2; i++) out.push('run ' + r, r, 'run ' + r); }
  for (const n of mine.blocks || []) if (n > 999 && n < 10000) out.push('block ' + four(+n));
  out.push('rail', 'bus', 'block', 'run', 'the bus', 'the block', 'the run', 'yes', 'trolley', 'zero', 'and', 'number', 'run number', 'bus number', 'block number', 'alternate', '[unk]');
  return out;
}

/** Heard words -> words for parseQuestion: sound-alikes between numbers are "one". */
export function clean(text) {
  const NUM = '(?:oh|zero|' + [...ONES, ...TEENS, ...TENS, 'hundred'].join('|') + ')';
  const DIGIT = '(?:' + ONES.join('|') + '|hundred)';
  return (' ' + text + ' ').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ')
    // "Tell me" or "okay" heard as a number in front: "twenty run eight seventy four", "oh block two ...".
    .replace(new RegExp('^(?: ' + NUM + ')+(?= (?:bus|block) )'), '')
    .replace(new RegExp('^(?: ' + NUM + ')+(?= run ' + NUM + ' ' + NUM + ' )'), '')
    .replace(new RegExp('(?<= ' + DIGIT + ' oh )on(?= )', 'g'), 'one')            // "nine oh one"
    // The first part of a depot's name is easily lost while the mic opens: "hill four oh two" is Callowhill.
    .replace(/(?<! callow)(?: oh)? hill(?= )/g, ' callow hill').replace(/(?<! mid) vale(?= )/g, ' mid vale')
    // "Twelve" heard as "pull": only "out" or "in" can follow a real one.
    .replace(new RegExp('(?<= ' + DIGIT + ' )pull(?= (?!out |in |pulling ))', 'g'), 'twelve')
    .replace(new RegExp('(?<= ' + DIGIT + ' )pull $'), 'twelve ')
    .replace(new RegExp('(?<= ' + NUM + ' )(?:when|what|run)(?= ' + NUM + ' )', 'g'), 'one')
    .replace(new RegExp('^ (?:when|what)(?= ' + NUM + ' )'), ' one')             // "one twelve": parseQuestion knows it can be "run twelve"
    .replace(/ pulling $/, ' pull in ').trim();
}
