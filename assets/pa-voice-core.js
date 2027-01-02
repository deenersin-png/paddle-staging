// ==========================================================================
// Ask a question about a run ("Run 411 Callowhill, what time is it pulling
// out?") - the part without a screen: understanding the words and finding the
// answer. The mic, the panel and the voice are in pa-voice.js.
//
// No AI and no server: plain word rules, and the app's own paddle data through
// pa-schedule.js. NEVER A GUESSED TIME: whatever could not be loaded, or could
// be read in two ways, comes back as a message or a question.
//
//   parseQuestion(text)      -> { runs, asks, depot, day, bus, block } (only what was said)
//   merge(asked, parsed)     -> the question so far plus the follow-up's answer
//   answer(asked, context)   -> { kind: 'answer' | 'question' | 'message', ... }
//        context: { depot: label picked in the app, season: older / upcoming pick on screen }
//
// A run asked about without more ("run 411") tells everything at once (deen); so
// does a bus number ("bus 3160"): its route, block and the run on that block now,
// or that the bus is offline; and a block number ("block 9510"): its runs with their
// times and the bus on it now. Block numbers have four digits and belong to one depot.
//
// Tests: node tests/pa-voice.test.mjs
// ==========================================================================
import {
  PADDLE_BASE, loadSeasons, seasonFor, loadCalendarDays, loadCalendarOverrides, dayTypeFor, loadPaddle,
  loadRunVariants, normalizeRun, runDiffers, printPaddleUrl, fmtClock, todayIso, addDays, dowOf, dayLabel, fmtDate, DAY_NAMES, gtfsRoutesOfLabel, routesOfLabel,
  getRun, pieceTrips, blockStatus, minToMs, isoDate, daysBetween, shortPlace
} from './pa-schedule.js';
import { findBus, findOnBlock, onlineBuses, sightings, knownNumber, aliasesOf } from './pa-live.js';

export const ASKS = ['pullout', 'pullin', 'finish', 'route', 'block'];

// ---- understanding --------------------------------------------------------

const ONES = { zero: 0, oh: 0, o: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
// "run for eleven": only right after "run" and only before another number.
const SOUNDS = { for: 4, to: 2, too: 2, won: 1, ate: 8 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const isNum = t => t != null && (/^\d+$/.test(t) || t in ONES || t in TEENS || t in TENS);

/** The number tokens from i on, as digits: "four eleven", "4 11", "four hundred
 *  eleven" and "411" are all "411". -> [digits, next index] */
function readNumber(tk, i, afterRun) {
  const parts = [];                                  // { v: digits, tens: a word like "twenty" }
  if (afterRun && tk[i] in SOUNDS && isNum(tk[i + 1])) parts.push({ v: String(SOUNDS[tk[i++]]) });
  for (; i < tk.length; i++) {
    const t = tk[i], last = parts[parts.length - 1];
    if (/^\d+$/.test(t)) {
      if (last && last.hundred && t.length <= 2) { last.v = String(+last.v + +t); last.hundred = false; } else parts.push({ v: t });
    } else if (t in ONES) {
      if (last && last.hundred) { last.v = String(+last.v + ONES[t]); last.hundred = false; }
      else if (last && last.tens && ONES[t]) { last.v = String(+last.v + ONES[t]); last.tens = false; } else parts.push({ v: String(ONES[t]) });
    } else if (t in TEENS || t in TENS) {
      const v = TEENS[t] || TENS[t];
      if (last && last.hundred) { last.v = String(+last.v + v); last.hundred = false; last.tens = t in TENS; } else parts.push({ v: String(v), tens: t in TENS });
    } else if (t === 'hundred' && last && +last.v < 10) { last.v = String(+last.v * 100); last.hundred = true; }
    else if (t === 'and' && last && last.hundred && isNum(tk[i + 1])) continue;
    else break;
  }
  return [parts.map(p => p.v).join(''), i];
}
const runNumber = d => /^\d{1,3}$/.test(d) && +d > 0 ? String(+d) : null;

// How phones write the depot names they mishear.
const DEPOT_WORDS = [
  [/\b(callow ?hill|callo ?hill|calo ?hill|callahill|calla hill|hollow ?hill|callow hills|callowhills)\b/, 'callowhill'],
  [/\b(frank ?ford|frankfurt|frank fort|frankfort)\b/, 'frankford'],
  [/\b(mid ?vale|mitt?vale|mid veil|midville)\b/, 'midvale'],
  [/\b(elm ?wood|elmwoods|helmwood)\b/, 'elmwood'],
  [/\b(allegheny|alleghany|alleghenny|allegany|alligheny)\b/, 'allegheny'],
  [/\b(frontier|front tier|frontiers)\b/, 'frontier'],
  [/\b(southern)\b/, 'southern'],
  [/\b(comly|comley|comely|calmly|commly|comlee|combly|commonly|com lee|calm lee)\b/, 'comly'],
  [/\b(victory)\b/, 'victory']
];

/** What a sentence says; nothing is filled in here. */
export function parseQuestion(text) {
  let s = ' ' + String(text || '').toLowerCase()
    .replace(/[’']/g, '').replace(/\b([ap])\.\s?m\b\.?/g, '$1m').replace(/#/g, ' number ')
    .replace(/\bd(?:ee)?[ -]?(1|one)\b/g, ' d1 ').replace(/\bd(?:ee)?[ -]?(2|two)\b/g, ' d2 ')
    .replace(/[^a-z0-9: ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  const out = { runs: [], asks: [], depot: null, day: null, bus: '', block: '' };
  const cut = re => { let hit = null; s = s.replace(re, (...m) => { hit = hit || m; return ' '; }); return hit; };

  // The day. Dates first, so that "January 2" is not taken for run 2.
  let m;
  const md = new RegExp('\\b(' + MONTHS.join('|') + ') (\\d{1,2})(?:st|nd|rd|th)?\\b');
  if ((m = cut(md))) out.day = { month: MONTHS.indexOf(m[1]) + 1, date: +m[2] };
  else if ((m = cut(/\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/))) out.day = { date: +m[1] };
  else if (cut(/\bday after tomorrow\b/)) out.day = { plus: 2 };
  else if (cut(/\btomorrows?\b/)) out.day = { plus: 1 };
  else if (cut(/\byesterdays?\b/)) out.day = { plus: -1 };
  else if (cut(/\b(alternates?|alternative)( (week)?days?| schedule| paddles?)*\b/)) out.day = { type: 'alternate' };
  else if (cut(/\bsaturdays?\b/)) out.day = { type: 'saturday' };
  else if (cut(/\bsundays?\b/)) out.day = { type: 'sunday' };
  else if ((m = cut(/\b(monday|tuesday|wednesday|thursday|friday)s?\b/))) out.day = { dow: DAY_NAMES.map(d => d.toLowerCase()).indexOf(m[1]) };
  else if (cut(/\b(regular )?week ?days?\b/)) out.day = { type: 'weekday' };
  else if (cut(/\b(todays?|tonight)\b/)) out.day = { plus: 0 };

  // The depot: its name, and bus / rail / trolley ... next to it.
  let family = '';
  for (const [re, name] of DEPOT_WORDS) if (re.test(s)) { family = name; s = s.replace(re, ' DEPOT '); break; }
  const kinds = [];
  if (/\bd[12]\b/.test(s)) kinds.push('d1', 'd2');
  if (/\brails?\b/.test(s)) kinds.push('rail');
  if (/\btrolleys?\b/.test(s)) kinds.push('trolley');
  if (family ? /DEPOT(?: +d[12])* +bus\b/.test(s) : /\bbus\b/.test(s)) kinds.push('bus');   // not "is the bus pulling out"
  if (/DEPOT +m\b/.test(s)) kinds.push('m');
  if (family || kinds.length) out.depot = { family, kinds };
  s = s.replace(/\bd[12]\b/g, ' ');

  // "route 21": not a run number, and not a question about the route.
  s = s.replace(/\b(route|line)( number)? +[a-z]?\d+\b/g, ' ');
  s = s.replace(/\b(black|blacks|blok|bloc|blog|blocked)\b/g, 'block');          // how phones write it

  // What is asked.
  const asks = [
    ['pullout', /\b(pull(ing|s|ed)? ?(it )?out|pullouts?|pull ?outs|poll(ing)? out|pulls? (in )?and out|leav(e|es|ing))\b/],
    ['pullin', /\b(pull(ing|s|ed)? ?(it )?in|pullins?|poll(ing)? in|pull(ing|s)? ?out and in)\b/],
    ['finish', /\b(finish(es|ed|ing)?|get(s|ting)? off|off work|done|quit(s|ting)?( time)?|ends?( time)?)\b/],
    ['route', /\b(routes?|lines?)\b/],
    ['block', /\b(blocks?)\b/]
  ];
  for (const [k, re] of asks) if (re.test(s)) out.asks.push(k);

  // The run.
  s = s.replace(/\b(\d{1,2}):(\d{2})\b/g, '$1$2');
  const tk = s.trim().split(/\s+/);
  // "one twelve" is how people say 112. But "run" and "one" sound alike, so it may have
  // been "run twelve": `maybe` keeps that. With four digits it was "run" ("one two oh four").
  if (tk[0] === 'one' && isNum(tk[1] || '')) {
    const [d] = readNumber(tk, 0, false), [m] = readNumber(tk, 1, false);
    if (d.length > 3) tk[0] = 'run';
    else if (runNumber(m) && runNumber(m) !== runNumber(d)) out.maybe = runNumber(m);
  }
  // "block 9510": four digits. "what block 411" is about run 411.
  for (let i = 0; i < tk.length; i++) {
    if (!/^blocks?$/.test(tk[i])) continue;
    let j = i + 1;
    while (/^(number|no|is)$/.test(tk[j] || '')) j++;
    const [d, n] = readNumber(tk, j, false);
    if (!/^\d{4}$/.test(d)) continue;
    if (!out.block) out.block = d;
    tk.splice(i, n - i);
    if (!tk.some(t => /^blocks?$/.test(t))) out.asks = out.asks.filter(k => k !== 'block');
  }
  // "bus 3160": 3 or 4 digits after bus. "Callowhill bus 411" is the depot's run 411.
  for (let i = 0; i < tk.length; i++) {
    if (!/^(bus|buss|buses|trolley|vehicle|car)$/.test(tk[i])) continue;
    let j = i + 1;
    while (/^(number|no)$/.test(tk[j] || '')) j++;
    const [d, n] = readNumber(tk, j, false);
    if (!d || (d.length < 4 && tk[i - 1] === 'DEPOT')) continue;
    if (/^\d{3,4}$/.test(d) && !out.bus) out.bus = d;
    tk.splice(i, n - i);
  }
  const named = [], loose = [];
  for (let i = 0; i < tk.length;) {
    if (/^(run|runs|ron|rung|ran)$/.test(tk[i])) {
      let j = i + 1;
      while (/^(number|no|is)$/.test(tk[j] || '')) j++;
      const [d, n] = readNumber(tk, j, true);
      if (d) { named.push(d); i = n; continue; }
    } else if (isNum(tk[i])) {
      const [d, n] = readNumber(tk, i, false);
      // A lone "one" or "oh" is mostly just a word ("that one").
      if (n - i > 1 || !/^(o|oh|one|zero)$/.test(tk[i])) loose.push(d);
      i = n; continue;
    }
    i++;
  }
  // Four digits on their own are a bus; runs have three at most.
  // (`bare`: it could be a block, too.)
  if (!named.length && !out.bus && !out.block && loose.length === 1 && /^\d{4}$/.test(loose[0])) { out.bus = loose.pop(); out.bare = true; }
  out.runs = [...new Set((named.length ? named : out.bus || out.block ? [] : loose).map(runNumber).filter(Boolean))];
  if (named.length) out.bus = out.block = '';
  // "Bus" or "block" with no number yet: the number may follow in the next answer.
  if (!out.runs.length && !out.bus && !out.block) { const w = s.match(/\b(bus|block|run)\b/); if (w) out.want = w[1]; }
  if (out.bus) out.block = '';
  if (out.runs.length !== 1) delete out.maybe;
  if (/\b(yes|yeah|yep|correct)\b/.test(s)) out.yes = true;
  return out;
}

/** A follow-up fills in or replaces what the first question said. */
export function merge(asked, more) {
  const b = { ...more }, was = asked || {};
  // "Block" after "Bus or block 9510?", and "9510" after "Which block number?".
  if (was.bare && was.bus && (b.want === 'bus' || b.want === 'block')) b[b.want] = was.bus;
  else if (b.bare && b.bus && was.want) { b.bare = false; if (was.want === 'block') { b.block = b.bus; b.bus = ''; } }
  const a = b.bus || b.block ? {} : was;               // a bus or block number starts a new question
  // "Rail" after "which one, Bus or Rail?" keeps the depot's name.
  const depot = b.depot ? { family: b.depot.family || (a.depot && a.depot.family) || '', kinds: b.depot.kinds || [], label: b.depot.label } : a.depot || null;
  return {
    runs: b.runs && b.runs.length ? b.runs : a.runs || [],
    asks: b.asks && b.asks.length ? b.asks : a.asks || [],
    depot, day: b.day || a.day || null, version: b.version || a.version || '',
    bus: b.bus || (b.runs && b.runs.length ? '' : a.bus) || '',
    block: b.block || (b.runs && b.runs.length ? '' : a.block) || '',
    // Answering "Run 154 or run 54?", "one fifty four" is 154.
    ...(b.maybe ? { maybe: b.maybe, sure: !!(b.sure || was.either) } : {}),
    bare: !!(b.bus ? b.bare : a.bare), want: b.bus || b.block || (b.runs && b.runs.length) ? '' : b.want || a.want || ''
  };
}

/** A question without a number ("ok, pull up weekday", "what about Callowhill?", "when does it pull in?")
 *  is about the last run or block: `last` = what was asked then. */
export function followUp(pending, last, p) {
  const q = merge(pending, p), number = x => x && (x.runs.length || x.block);
  if (q.runs.length || q.bus || q.block || p.want || /bus|block/.test(q.want) || !number(last) || !(p.day || (p.asks || []).length || (p.depot && p.depot.family))) return q;
  return merge(last, p);
}

/** The question in a link: ?run=411 (everything), ?run=411&ask=pullout, ?bus=3160, ?block=9510, also &depot=Callowhill Bus and
 *  &day=saturday. `ask` can be a whole sentence. null when there is none. */
export function questionFromUrl(search) {
  const q = new URLSearchParams(search);
  if (!q.has('ask') && !q.has('run') && !q.has('bus') && !q.has('block')) return null;
  const ask = q.get('ask') || '';
  const keys = ask.toLowerCase().split(',').map(x => x.replace(/[^a-z]/g, ''));
  const known = !ask || keys.every(k => ASKS.includes(k));
  let out = known ? { runs: [], asks: ask ? keys : [] } : parseQuestion(ask);
  if (q.get('run')) out = merge(out, { runs: parseQuestion('run ' + q.get('run')).runs });
  if (/^\d{3,4}$/.test(q.get('bus') || '')) out = merge(null, { bus: q.get('bus') });
  if (/^\d{4}$/.test(q.get('block') || '')) out = merge(null, { block: q.get('block') });
  if (q.get('depot')) out = merge(out, { depot: parseQuestion(q.get('depot')).depot });
  if (q.get('day')) out = merge(out, { day: parseQuestion(q.get('day')).day });
  return merge(null, out);
}

/** The run and block numbers of the chosen depot, every day type: what the listener should expect. */
export async function depotNumbers(ctx = {}) {
  const today = todayIso(), seasons = await loadSeasons();
  const season = (ctx.season && seasons.find(s => s.id === ctx.season)) || seasonFor(seasons, today), man = season && await need(season.manifest);
  const d = man && (man.districts || []).find(d => d.label === ctx.depot), runs = new Set(), blocks = new Set();
  // Victory is one depot to its drivers: all its parts.
  const all = d && /^Victory/.test(d.label) ? man.districts.filter(x => /^Victory/.test(x.label)) : d ? [d] : [];
  await Promise.all(all.flatMap(d => ['weekday', 'saturday', 'sunday', 'alternate'].map(async type => {
    for (const [no, r] of await loadPaddle(d.name, type).catch(() => new Map())) {
      runs.add(no);
      for (let i = 1; i <= 10; i++) if (/^\d{4}$/.test(r['b' + i] || '')) blocks.add(r['b' + i]);
    }
  })));
  return { runs: [...runs], blocks: [...blocks] };
}

// ---- finding the answer ---------------------------------------------------

const question = (say, options, asked) => ({ kind: 'question', say, options, asked });
const message = (say, asked) => ({ kind: 'message', say, asked: asked || null });
const noPaddles = (label, asked) => ({ ...message('There are no paddles for ' + label + ' in the app yet.', asked), aloud: 'There are no paddles for that pick in the app yet.' });
const NO_DATA = 'I couldn’t load the schedule. Check your signal and try again.';

// A file that must be there. pa-schedule's own loaders answer a failed download
// with "nothing", which here could pass for "no alternate paddles".
const files = new Map();
function need(file) {
  if (!files.has(file)) {
    files.set(file, fetch(PADDLE_BASE + file).then(r => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(file + ' ' + r.status);
      return r.json();
    }).catch(e => { files.delete(file); throw e; }));
  }
  return files.get(file);
}

/** { iso, type, alt } of the day asked about; type null = SEPTA's calendar could not say. */
async function whichDay(day, today) {
  const d = day || { plus: 0 };
  if (d.type) return { iso: null, type: d.type === 'alternate' ? 'weekday' : d.type, alt: d.type === 'alternate' };
  let iso = today;
  if (d.plus != null) iso = addDays(today, d.plus);
  else if (d.dow != null) while (dowOf(iso) !== d.dow) iso = addDays(iso, 1);
  else {
    // The next such date; a date that does not exist (February 30) never comes.
    let n = 0;
    while (n < 370 && !(+iso.slice(8) === d.date && (!d.month || +iso.slice(5, 7) === d.month))) { iso = addDays(iso, 1); n++; }
    if (n >= 370) return { bad: true };
  }
  const cal = await loadCalendarDays(), e = cal[iso];
  if (e && e.day) return { iso, type: e.day, alt: !!e.alt && e.day === 'weekday' };
  // Beyond (or without) SEPTA's calendar: the holiday list and the kept alternate days.
  const [over, kept] = await Promise.all([loadCalendarOverrides(), need('alternate-days.json')]);
  if (!Object.keys(over).length) return { iso, type: null };
  const type = dayTypeFor(iso, over);
  return { iso, type, alt: type === 'weekday' && !!kept && (kept.weekday || []).includes(iso) };
}

const words = label => String(label).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** The depots a said name can mean. */
function depotsFor(said, districts, selected) {
  if (said.label) return districts.filter(d => d.label === said.label);
  const family = said.family || (selected ? words(selected.label)[0] : '');
  const mine = districts.filter(d => words(d.label)[0] === family);
  if (!said.kinds.length) return mine;
  const exact = mine.filter(d => words(d.label).slice(1).sort().join() === said.kinds.slice().sort().join());
  if (exact.length) return exact;
  const some = mine.filter(d => said.kinds.every(k => words(d.label).includes(k)));
  return some.length ? some : mine;                 // "Comly bus": Comly has only one
}

const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const DAY_TITLE = { weekday: 'Weekday schedule', alternate: 'Alternate weekday schedule', saturday: 'Saturday schedule', sunday: 'Sunday schedule' };
const isRelief = t => /^R/i.test(t || '');
// "1:20 AM the next day": minutes count from midnight of the run's day.
const near = min => min >= 1440 ? ' the next day' : min < 0 ? ' the evening before' : '';
const clock = min => fmtClock(min) + near(min);
// "9101" out loud as four digits, "21-42", when it is not known which, as "21 or 42".
const sayBlock = b => String(b).split('').join(' ');
// The tracker writes "M1_BUS", an old pick "L1OWL".
const sayRoute = r => String(r).replace(/_/g, ' ').replace(/(\d)OWL$/, '$1 OWL').replace(/[-\/]/g, isPair(r) ? ' or ' : ' and ').replace(/([A-Z])(\d)/g, '$1 $2');

// ---- two routes on one paddle line -------------------------------------------
// "21-42": the paddle doesn't say which of the two. The live bus on the block does,
// while the piece is running (deen, Dec 31); without one, the timetable's trips.
const isPair = label => /^(\d+-\d+|D1-D2)$/i.test(String(label || '').trim());
const within = (p, ms, or) => Promise.race([p, new Promise(ok => setTimeout(ok, ms, or))]);
/** Puts `real` = { routes, when } on the run's two-route pieces. `buses`: the live ones
 *  on its blocks [{ block, route, late }], or a promise of them; `now` null = another day. */
async function nameRoutes(run, d, type, iso, now, buses) {
  const pairs = run.pieces.filter(p => isPair(p.routeLabel) && p.startMin != null && p.endMin != null);
  if (!pairs.length || !iso) return run;
  const [live, full] = await Promise.all([now ? within(Promise.resolve(buses).catch(() => []), 5000, []) : [], within(getRun(d.slug, type, run.runNo, iso).catch(() => null), 5000, null)]);
  await Promise.all(pairs.map(async p => {
    const parts = routesOfLabel(p.routeLabel), at = now && now.getHours() * 60 + now.getMinutes();
    const on = late => now && p.startMin <= at - late && at - late < p.endMin;
    const bus = (live || []).find(b => b.block === p.block && on(b.late) && onRoute(p, b.route));
    if (bus) { p.real = { routes: [parts.find(r => aliasesOf(r).includes(bus.route)) || bus.route], when: 'now' }; return; }
    const mine = full && full.pieces.find(x => x.block === p.block && x.startMin === p.startMin);
    const trips = mine ? await within(pieceTrips(mine, type).catch(() => []), 5000, []) : [];
    // A trip the public schedule lacks has no sure route.
    if (!trips.length || trips.some(t => t.diff && t.diff.kind === 'missing')) return;
    const t = on(0) && (trips.find(t => t.s <= at && at <= t.e) || trips.find(t => t.s > at));
    p.real = t ? { routes: [t.route], when: (t.s <= at ? 'now' : 'next') + ', by the schedule' } : { routes: parts.filter(r => trips.some(t => t.route === r)), when: '' };
    if (!p.real.routes.length) delete p.real;
  }));
  return run;
}
const routesOf = p => p.real ? p.real.routes : isPair(p.routeLabel) ? routesOfLabel(p.routeLabel) : [p.routeLabel];
const routeText = p => routesOf(p).join(', ') + (p.real && p.real.when ? ' ' + p.real.when : '');
const routeSay = p => (routesOf(p).length > 1 ? 'Routes ' : 'Route ') + list(routesOf(p).map(sayRoute)) + (p.real && p.real.when ? ' ' + p.real.when : '');

/** One asked thing of a run: { label, big: [large lines], say }. */
function fact(ask, run) {
  const P = run.pieces, first = P[0], last = P[P.length - 1];
  if (ask === 'pullout') {
    const t = P.filter(p => /^O$/i.test(p.startType) && p.startMin != null).map(p => clock(p.startMin));
    const relief = first && isRelief(first.startType) && first.startMin != null ? clock(first.startMin) : '';
    const lead = relief ? 'starts with a street relief at ' + relief : '';
    if (!t.length) return relief ? { label: 'No pull out. Street relief at', big: [relief], say: 'has no pull out. It ' + lead } : { label: 'Pull out', big: ['Not on the paddle'], say: 'has no pull out time on the paddle' };
    return { label: t.length > 1 ? 'Pulls out ' + (t.length === 2 ? 'twice' : t.length + ' times') : 'Pulls out', big: t, note: lead ? 'It ' + lead + '.' : '', say: (lead ? lead + ', then ' : '') + 'pulls out at ' + list(t) };
  }
  if (ask === 'pullin') {
    const t = P.filter(p => /^I$/i.test(p.endType) && p.endMin != null).map(p => clock(p.endMin));
    const relief = last && isRelief(last.endType) && last.endMin != null ? clock(last.endMin) : '';
    const tail = relief ? 'ends with a street relief at ' + relief : '';
    if (!t.length) return relief ? { label: 'No pull in. Street relief at', big: [relief], say: 'has no pull in. It ' + tail } : { label: 'Pull in', big: ['Not on the paddle'], say: 'has no pull in time on the paddle' };
    return { label: t.length > 1 ? 'Pulls in ' + (t.length === 2 ? 'twice' : t.length + ' times') : 'Pulls in', big: t, note: tail ? 'It ' + tail + '.' : '', say: 'pulls in at ' + list(t) + (tail ? ', then ' + tail : '') };
  }
  if (ask === 'finish') {
    return run.finishMin == null ? { label: 'Finish', big: ['Not on the paddle'], say: 'has no finish time on the paddle' }
      : { label: 'Finishes', big: [clock(run.finishMin)], say: 'finishes at ' + clock(run.finishMin) };
  }
  if (ask === 'route') {
    const now = P.find(p => p.real && p.real.when), r = [...new Set(P.filter(p => p.routeLabel).flatMap(routesOf))];
    if (now) return { label: 'Route ' + now.real.when, big: now.real.routes, note: r.length > 1 ? 'Routes of the whole run: ' + r.join(', ') : '', say: 'is on route ' + sayRoute(now.real.routes[0]) + ' ' + now.real.when };
    return r.length ? { label: r.length > 1 ? 'Routes' : 'Route', big: [r.join(', ')], say: (r.length > 1 ? 'is on routes ' : 'is on route ') + list(r.map(sayRoute)) }
      : { label: 'Route', big: ['Not on the paddle'], say: 'has no route on the paddle' };
  }
  const b = run.blocks;
  return b.length ? { label: b.length > 1 ? 'Blocks' : 'Block', big: [b.join(', ')], say: (b.length > 1 ? 'is on blocks ' : 'is on block ') + list(b.map(sayBlock)) }
    : { label: 'Block', big: ['Not on the paddle'], say: 'has no block on the paddle' };
}

// ---- a whole run ----------------------------------------------------------

const MARKS = [[/^O$/i, 'Pull out'], [/^I$/i, 'Pull in'], [/^R/i, 'Relief'], [/^CG$/i, 'Route change'], [/^L$/i, 'Break']];
const markOf = t => (MARKS.find(m => m[0].test(t || '')) || [0, ''])[1];
const SAY_FROM = { 'Pull out': 'pull out', Relief: 'relief', 'Route change': 'from', Break: 'back from break' };
const SAY_TO = { 'Pull in': 'pull in', Relief: 'relief', 'Route change': 'route change', Break: 'break' };

/** Everything about a run at once: { start, finish, pay, rows, say }. */
function whole(run) {
  const rows = run.pieces.map(p => ({
    route: routeText(p), routeSay: routeSay(p), block: p.block,
    from: markOf(p.startType), s: p.startMin == null ? '' : clock(p.startMin), to: markOf(p.endType), e: p.endMin == null ? '' : clock(p.endMin)
  }));
  const start = run.reportMin == null ? '' : clock(run.reportMin), finish = run.finishMin == null ? '' : clock(run.finishMin);
  const say = [[start && 'starts at ' + start, finish && 'finishes at ' + finish].filter(Boolean).join(', ')];
  if (run.payText) say.push('Pay, ' + run.payText + ' hours');
  let was = '';
  for (const r of rows) {
    const id = r.route + '|' + r.block;
    say.push([id === was ? '' : r.routeSay + ', block ' + sayBlock(r.block), r.s && (SAY_FROM[r.from] || 'from') + ' ' + r.s, r.e && (SAY_TO[r.to] || 'until') + ' ' + r.e].filter(Boolean).join(', '));
    was = id;
  }
  return { start, finish, pay: run.payText, swing: run.swingDur, rows, say: say.filter(Boolean).join('. ') };
}

// ---- a bus number ----------------------------------------------------------

const lateText = n => n > 0 ? n + (n === 1 ? ' minute late' : ' minutes late') : n < 0 ? -n + (n === -1 ? ' minute early' : ' minutes early') : 'on time';

/** The runs on a block at a moment, over every depot's paddles: by the paddle,
 *  counted on the bus's own (late) clock, so a relief it has not reached yet is
 *  still the first run's. -> [{ d, type, iso, run }] */
async function runsOnBlock(bus, today, now) {
  const found = (await piecesOnBlock(bus.block, today, now, bus.late)).filter(f => f.piece.startMin <= f.min && f.min < f.piece.endMin);
  // One block number can be out twice, on two routes: take the bus's route.
  const same = found.filter(f => onRoute(f.piece, bus.route));
  return same.length ? same : found;
}
const onRoute = (p, route) => gtfsRoutesOfLabel(p.routeLabel).some(r => aliasesOf(r).includes(route) || aliasesOf(route).includes(r));

/** Every piece of work on a block on the days that can be running now, by the
 *  paddles: [{ d, type, iso, min, run, piece }], `min` = now on that day's clock. */
async function piecesOnBlock(block, today, now, late = 0) {
  const at = now.getHours() * 60 + now.getMinutes() - late;
  // Yesterday's runs past midnight and tomorrow's night runs that pull out this evening.
  const days = [[today, at], ...(at < 6 * 60 ? [[addDays(today, -1), at + 1440]] : []), ...(at >= 20 * 60 ? [[addDays(today, 1), at - 1440]] : [])];
  const found = [];
  for (const [iso, min] of days) {
    const day = await whichDay({ plus: daysFrom(today, iso) }, today), seasons = await loadSeasons();
    const season = seasonFor(seasons, iso), man = season && await need(season.manifest);
    if (!day.type || !man) throw new Error('no schedule for ' + iso);
    const alts = day.alt ? new Set((((await need(season.manifest.replace(/^manifest[-_]/, 'manifest-alternate-'))) || {}).districts || []).map(d => d.label)) : new Set();
    await Promise.all(man.districts.map(async x => {
      const d = { slug: x.name, label: x.label || x.name }, type = alts.has(d.label) ? 'alternate' : day.type;
      const rows = await loadPaddle(d.slug, type, iso);
      if (!rows.size) throw new Error('no paddle ' + d.slug);
      for (const row of rows.values()) {
        if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10].some(i => String(row['b' + i] || '').trim() === block)) continue;
        const run = normalizeRun(row, type);
        for (const p of run.pieces) if (p.block === block && p.startMin != null && p.endMin != null) found.push({ d, type, iso, min, run, piece: p });
      }
    }));
  }
  return found;
}

/**
 * A bus that is not on the live feed, by the Live page's rules (block-tracker's
 * annotateLayovers): SEPTA's feed drops a bus at the terminal, so its block's
 * timetable says what it does. `seen` = its last sighting { vehicleId, block, route, ts }.
 *   { state: 'layover', at, next, nextRoute }   between two trips, not pulled in
 *   { state: 'trip', to }                       should be on a trip: no signal
 *   null    pulled in, last trip over, not out yet, or another bus has the block now
 */
async function offFeed(seen, rows, online, today, now) {
  const mine = await piecesOnBlock(seen.block, today, now);
  // The stretch from pull out to pull in that is running now: reliefs and route changes follow on.
  const byDay = new Map();
  for (const f of mine) byDay.set(f.iso, [...(byDay.get(f.iso) || []), f]);
  for (const list of byDay.values()) {
    list.sort((a, b) => a.piece.startMin - b.piece.startMin);
    const outs = [];
    for (const f of list) {
      const o = outs.find(o => o[o.length - 1].piece.endMin === f.piece.startMin && !/^I$/i.test(o[o.length - 1].piece.endType));
      if (o) o.push(f); else outs.push([f]);
    }
    const out = outs.find(o => o[0].min >= o[0].piece.startMin && o[0].min < o[o.length - 1].piece.endMin && o.some(f => onRoute(f.piece, seen.route)));
    if (!out) continue;
    const { iso, min } = out[0], since = minToMs(iso, out[0].piece.startMin) - 30 * 60000;
    const same = b => b.block === seen.block && b.vehicleId !== seen.vehicleId && out.some(f => onRoute(f.piece, b.route));
    if (seen.ts < since || online.some(same) || rows.some(r => r.ts > seen.ts && same(r))) return null;
    const trips = [];
    for (const f of out) {
      const run = await getRun(f.d.slug, f.type, f.run.runNo, f.iso);
      const p = run && run.pieces.find(p => p.block === seen.block && p.startMin === f.piece.startMin);
      if (p) for (const t of await pieceTrips(p, f.type)) trips.push({ ...t, on: isPair(f.piece.routeLabel) && !(t.diff && t.diff.kind === 'missing') ? t.route : f.piece.routeLabel });
    }
    const st = blockStatus(trips.sort((a, b) => a.s - b.s), min);
    if (!st) return null;
    if (st.state === 'layover') return { state: 'layover', at: shortPlace(st.prev.last || st.next.first), next: st.next.s, nextRoute: st.next.on };
    if (st.state === 'in_service') return { state: 'trip', to: shortPlace(st.trip.last), nextRoute: st.trip.on };
    return null;
  }
  return null;
}
const daysFrom = (a, b) => a === b ? 0 : a < b ? 1 : -1;

// "Transit Center & Bus" as words.
const sayPlace = t => String(t || 'the terminal').replace(/&/g, ' and ').replace(/\s+/g, ' ');
// As the Live page: no time and no "today", the last stamp can be hours old; older ones get the day.
function seenDay(ts, now) {
  const d = new Date(ts);
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);                       // after midnight belongs to the evening before
  const ago = daysBetween(isoDate(d), isoDate(now));
  return ago <= 1 ? '' : 'on ' + (ago < 7 ? DAY_NAMES[d.getDay()] : MONTHS[d.getMonth()].replace(/^./, c => c.toUpperCase()) + ' ' + d.getDate()) + ', ';
}

async function findTheBus(vid, ctx) {
  const now = ctx.now || new Date(), today = ctx.today || todayIso();
  const { ok, bus: live, all: fleet } = await (ctx.findBus || findBus)(vid);
  let bus = live, off = null;
  if (!ok) return message('SEPTA’s live data isn’t answering, so I can’t look up bus ' + vid + '. Try again in a minute.');
  const n = sayBlock(vid);
  if (!bus) {
    let rows = [];
    try { rows = await (ctx.sightings || sightings)(); } catch (_) {}
    const seen = rows.find(r => r.vehicleId === vid);
    if (seen) off = await offFeed(seen, rows, fleet || [], today, now).catch(() => undefined);
    if (!off) {
      // "Offline" only for a bus there is (deen): a number nobody knows may be a mistake. Never
      // "doesn't exist", a new bus can be missing from the list. No list: just offline.
      const known = seen ? 'seen' : await (ctx.knownNumber || knownNumber)(vid).catch(() => 'seen');
      if (!known) return { kind: 'message', say: 'I don’t recognize bus ' + vid + '. Please check the number.', aloud: 'I don’t recognize bus ' + n + '. Please check the number.', asked: null };
      if (known === 'range') return { kind: 'message', say: 'Bus ' + vid + ' is currently offline.', aloud: 'Bus ' + n + ' is currently offline. I don’t know where it last ran.', note: 'I don’t know where it last ran.', asked: null };
      const day = seen ? seenDay(seen.ts, now) : '', on = seen ? 'route ' : '';
      const tail = off === null && seen ? ' It is most likely not in service.' : '';     // undefined: the schedule didn't load
      return { kind: 'message', say: 'Bus ' + vid + ' is currently offline.',
        aloud: 'Bus ' + n + ' is currently offline.' + (seen ? ' It was last seen ' + day + 'on route ' + sayRoute(seen.route) + ', block ' + sayBlock(seen.block) + '.' + tail : ''),
        note: seen ? 'Last seen ' + day + 'on ' + on + String(seen.route).replace(/_/g, ' ').replace(/ BUS$/, ' bus').replace(/ OWL$/, ' Owl') + ', block ' + seen.block + '.' + tail : '', asked: null };
    }
    bus = { route: off.nextRoute || seen.route, block: seen.block, late: 0 };
  }
  const nextAt = off && off.next != null ? clock(off.next) : '';
  const head = off && off.state === 'layover' ? 'Bus ' + n + ' is currently on layover at ' + sayPlace(off.at) + '. Its next trip leaves at ' + nextAt + ' on route ' + sayRoute(bus.route) + ', block ' + sayBlock(bus.block) + '. '
    : off ? 'Bus ' + n + ' has no live signal right now. By the schedule it should be on a trip to ' + sayPlace(off.to) + ', on route ' + sayRoute(bus.route) + ', block ' + sayBlock(bus.block) + '. '
    : 'Bus ' + n + ' is on route ' + sayRoute(bus.route) + ', block ' + sayBlock(bus.block) + ', ' + lateText(bus.late) + '. ';
  const out = { kind: 'answer', bus: vid, facts: [], differs: [], paddle: '', online: { route: bus.route, block: bus.block, tag: !off ? 'Online' : off.state === 'layover' ? 'On layover' : 'No live signal',
    text: !off ? lateText(bus.late) + (bus.destination ? ' · to ' + bus.destination : '') : off.state === 'layover' ? 'At ' + off.at + ' · next trip ' + nextAt : 'By the schedule, on a trip to ' + off.to } };
  let hits;
  try { hits = await runsOnBlock(bus, today, now); } catch (_) { return { ...out, note: 'I couldn’t load the paddles, so I don’t know the run.', say: head + 'I couldn’t load the paddles, so I don’t know the run.' }; }
  if (hits.length !== 1) {
    const text = hits.length ? 'More than one run is on this block now: ' + hits.map(h => h.run.runNo + ' ' + h.d.label).join(', ') + '.' : 'No paddle has a run on this block right now.';
    return { ...out, note: text, say: head + text };
  }
  const { d, type, iso, run } = hits[0];
  const all = whole(await nameRoutes(run, d, type, iso, iso === today ? now : null, off ? [] : [bus]));
  return { ...out, run: run.runNo, depot: d.label, when: DAY_TITLE[type] + (iso === today ? '' : ' · ' + fmtDate(iso)), all,
    say: head + 'By the paddle, this is run ' + run.runNo + ', ' + d.label + '. It ' + all.say + '.',
    differs: await runDiffers(d.slug, type, run.runNo).catch(() => []), paddle: printPaddleUrl(d.slug, run.runNo, type, iso) };
}

// ---- a block number --------------------------------------------------------

/** Every run and block number of a pick, over all its day types:
 *  { runs: Map depot -> Map run -> Set of day types, blocks: Map block -> { on: Set of day types, runs: Map } }. Kept; throws if a file is missing. */
const picks = new Map();
function numbersOf(season, man) {
  if (!picks.has(season.manifest)) picks.set(season.manifest, (async () => {
    const altMan = await need(season.manifest.replace(/^manifest[-_]/, 'manifest-alternate-'));
    const alts = new Set(((altMan && altMan.districts) || []).map(d => d.label)), runs = new Map(), blocks = new Map();
    await Promise.all(man.districts.flatMap(x => ['weekday', 'alternate', 'saturday', 'sunday'].map(async type => {
      const label = x.label || x.name;
      if (type === 'alternate' && !alts.has(label)) return;
      const rows = await loadPaddle(x.name, type);
      if (!rows.size) throw new Error('no paddle ' + x.name + ' ' + type);
      if (!runs.has(label)) runs.set(label, new Map());
      for (const row of rows.values()) {
        const run = String(row.runno).trim();
        const r = runs.get(label);
        if (!r.has(run)) r.set(run, new Set());
        r.get(run).add(type);
        if (type === 'weekday' && !alts.has(label)) r.get(run).add('alternate');   // this depot's weekday paddle is for both
        for (let i = 1; i <= 10; i++) {
          const b = String(row['b' + i] || '').trim();
          if (!b) continue;
          if (!blocks.has(b)) blocks.set(b, { on: new Set(), runs: new Map() });
          const e = blocks.get(b);
          e.on.add(type); e.runs.set(label + '|' + run, { run, depot: label });
          if (type === 'weekday' && !alts.has(label)) e.on.add('alternate');
        }
      }
    })));
    return { runs, blocks };
  })().catch(e => { picks.delete(season.manifest); throw e; }));
  return picks.get(season.manifest);
}
/** Day types in words, and a button for each: a follow-up like "pull up weekday" answers it, too. */
const daysText = on => [on.has('weekday') ? (on.has('alternate') ? 'weekdays' : 'regular weekdays') : on.has('alternate') && 'alternate weekdays', on.has('saturday') && 'Saturdays', on.has('sunday') && 'Sundays'].filter(Boolean);
const dayPicks = on => ['weekday', 'alternate', 'saturday', 'sunday'].filter(t => on.has(t) && !(t === 'alternate' && on.has('weekday'))).map(t => ({ label: dayLabel(t), set: { day: { type: t } } }));
/** When a block runs that is not on the asked day's paddles:
 *  { on, days: ['weekdays', 'Saturdays'], runs: [{ run, depot }] }; no days = on no paddle of the pick. */
async function blockDays(block, season, man) {
  const e = (await numbersOf(season, man)).blocks.get(block), on = e ? e.on : new Set();
  return { on, days: daysText(on), runs: e ? [...e.runs.values()] : [] };
}

/** Is there such a bus: on the live feed, seen before or in the fleet's numbers. Yes when that can't be checked. */
async function busExists(vid, ctx) {
  try {
    if (await (ctx.knownNumber || knownNumber)(vid)) return true;
    const live = await (ctx.findBus || findBus)(vid);
    return !live.ok || !!live.bus;
  } catch (_) { return true; }
}
/** What a typed number can be: { run, bus, block }. A run counts at the chosen depot (any part of
 *  Victory or Callowhill), a block anywhere, on any day of the pick. Yes when it can't be checked. */
export async function kindsOf(n, ctx = {}) {
  const plan = (async () => {
    const seasons = await loadSeasons(), season = (ctx.season && seasons.find(s => s.id === ctx.season)) || seasonFor(seasons, ctx.today || todayIso());
    const all = await numbersOf(season, await need(season.manifest)), first = l => words(l)[0];
    const mine = [...all.runs].filter(([l]) => !all.runs.has(ctx.depot) || first(l) === first(ctx.depot));
    return { run: mine.some(([, r]) => r.has(String(+n))), block: all.blocks.has(n) };
  })().catch(() => ({ run: true, block: true }));
  const fits = { run: /^(?=.*[1-9])\d{1,3}$/.test(n), bus: /^\d{3,4}$/.test(n), block: /^\d{4}$/.test(n) };
  const [p, bus, live] = await Promise.all([plan, fits.bus && busExists(n, ctx), fits.block && (ctx.findOnBlock || findOnBlock)(n).catch(() => null)]);
  return { run: fits.run && p.run, bus: fits.bus && bus, block: fits.block && (p.block || !!(live && live.buses.length)) };
}

/** The runs on a block that day over every depot's paddles, and the bus on it now. */
async function findTheBlock(asked, ctx) {
  const now = ctx.now || new Date(), today = ctx.today || todayIso(), block = asked.block, n = sayBlock(block);
  const day = await whichDay(asked.day, today);
  if (day.bad) return message('I don’t know that date.');
  if (!day.type) return question('I couldn’t check SEPTA’s calendar. Which schedule?', ['weekday', 'alternate', 'saturday', 'sunday'].map(t => ({ label: dayLabel(t), set: { day: { type: t } } })), merge(null, asked));
  const seasons = await loadSeasons(), other = ctx.season ? seasons.find(s => s.id === ctx.season) : null;
  if (!seasons.length) return message(NO_DATA);
  const iso = other ? null : day.iso, season = other || seasonFor(seasons, day.iso || today);
  if (!season) return message('No pick in the app covers that day.');
  const man = await need(season.manifest);
  if (!man) return noPaddles(season.label);
  const alts = new Set(((day.alt && !other && await need(season.manifest.replace(/^manifest[-_]/, 'manifest-alternate-')) || {}).districts || []).map(d => d.label));
  const live = iso === today ? (ctx.findOnBlock || findOnBlock)(block).catch(() => ({ ok: false, buses: [] })) : null;
  const hits = [];
  await Promise.all(man.districts.map(async x => {
    const label = x.label || x.name, type = alts.has(label) ? 'alternate' : day.type;
    const rows = await loadPaddle(x.name, type, iso || undefined);
    if (!rows.size) throw new Error('no paddle ' + x.name);
    for (const row of rows.values()) {
      if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10].some(i => String(row['b' + i] || '').trim() === block)) continue;
      let sure = !(row._versions > 1);
      if (!sure && iso) {
        const alt = (type === 'alternate' && (await need(season.manifest.replace(/^manifest[-_]/, 'manifest-alternate-'))).districts.find(d => d.label === label)) || x;
        const e = ((((await loadRunVariants()).districts || {})[alt.name] || {})[dayLabel(type)] || {})[String(row.runno).trim()] || [];
        sure = e.some(v => (v.days || []).includes(DAY_NAMES[dowOf(iso)].slice(0, 3)));
      }
      hits.push({ slug: x.name, depot: label, type, run: normalizeRun(row, type), sure });
    }
  }));
  const which = iso === today ? 'today' : iso ? 'on ' + DAY_NAMES[dowOf(iso)] : 'on the ' + DAY_TITLE[day.alt ? 'alternate' : day.type].toLowerCase();
  const L = live && await live, buses = L ? L.buses : [];
  if (!hits.length) {
    // A real block that is off that day, or a number on no paddle at all (deen).
    const other = await blockDays(block, season, man).catch(() => null);
    if (!other) return { ...question('There is no block ' + block + ' ' + which + '. Which block number?', [], null), unsure: true };
    const on = num => buses.map(b => ' Bus ' + num(b.vehicleId) + ' is on it now, ' + lateText(b.late) + '.').join('');
    if (!other.days.length) {
      const text = num => 'There is no block ' + num(block) + ' on any paddle this pick.' + on(num);
      if (buses.length) return { ...message(text(String)), aloud: text(sayBlock), real: true };
      return { ...question(text(String) + ' Which block number?', [], null), aloud: text(sayBlock) + ' Which block number?' };
    }
    const text = num => 'Block ' + num(block) + (buses.length ? ' is not on the paddle ' : ' does not run ') + which + '.' + on(num) +
      ' It runs on ' + list(other.days) + (other.runs.length === 1 ? ', run ' + other.runs[0].run + ', ' + other.runs[0].depot : '') + '.';
    return { ...question(text(String), dayPicks(other.on), merge(null, { block })), aloud: text(sayBlock), days: other.days, real: true };
  }
  await Promise.all(hits.map(h => h.sure && nameRoutes(h.run, h, h.type, iso, iso === today ? now : null, buses)));
  let rest = null;
  if (L && L.ok && !buses.length) {
    try {
      const rows = await (ctx.sightings || sightings)(), seen = rows.find(r => r.block === block);
      const off = seen && await offFeed(seen, rows, L.all || [], today, now);
      if (off) rest = { bus: seen.vehicleId, ...off };
    } catch (_) {}
  }
  const restText = !rest ? '' : rest.state === 'layover' ? 'on layover at ' + rest.at + ', next trip ' + clock(rest.next) : 'no live signal, by the schedule on a trip to ' + rest.to;
  // One line per stretch a run has the block; a route change is the same stretch.
  const rows = [];
  for (const h of hits) {
    let was = null;
    for (const p of h.run.pieces) {
      if (p.block !== block) { was = null; continue; }
      if (was && /^CG$/i.test(was.endType)) { was.pieces.push(p); was.endType = p.endType; was.endMin = p.endMin; }
      else rows.push(was = { h, pieces: [p], startType: p.startType, startMin: p.startMin, endType: p.endType, endMin: p.endMin });
    }
  }
  rows.sort((a, b) => a.startMin - b.startMin);
  const one = hits.length === 1 ? hits[0] : null, pieces = rows.flatMap(r => r.pieces);
  // The live bus tells the route of a two-route block; on layover, its next trip does.
  const now1 = pieces.some(p => isPair(p.routeLabel)) && (buses.length === 1 ? buses[0].route : rest && rest.nextRoute);
  const routes = now1 && !isPair(now1) ? [now1] : [...new Set(pieces.flatMap(routesOf))];
  const list2 = rows.map(({ h, pieces, startType, startMin, endType, endMin }) => ({
    run: h.run.runNo, depot: h.depot, routes: [...new Set(pieces.map(routeText))].join(', '),
    from: markOf(startType), s: h.sure && startMin != null ? clock(startMin) : '', to: markOf(endType), e: h.sure && endMin != null ? clock(endMin) : '',
    note: h.sure ? [h.run.reportMin != null && 'Run starts ' + clock(h.run.reportMin), h.run.finishMin != null && 'finishes ' + clock(h.run.finishMin)].filter(Boolean).join(', ') : 'Not the same every weekday: check the paddle'
  }));
  const say = ['Block ' + n + (iso === today ? '' : ', ' + which) + ', ' + (routes.length > 1 ? 'routes ' : 'route ') + list(routes.map(sayRoute))];
  for (const b of buses) say.push('Bus ' + sayBlock(b.vehicleId) + ' is on it now, ' + (buses.length > 1 ? 'on route ' + sayRoute(b.route) + ', ' : '') + lateText(b.late));
  if (rest) say.push('Bus ' + sayBlock(rest.bus) + ' has it, ' + sayPlace(restText));
  else if (L && !buses.length) say.push(L.ok ? 'No bus is online on it right now' : 'SEPTA’s live data isn’t answering, so I don’t know the bus');
  const all = one && one.sure ? whole(one.run) : null;
  if (all) say.push('Run ' + one.run.runNo + ', ' + one.depot + ', ' + all.say);
  else for (const r of list2) say.push('Run ' + r.run + ', ' + r.depot + (r.s ? ', ' + (SAY_FROM[r.from] || 'from') + ' ' + r.s + ', ' + (SAY_TO[r.to] || 'until') + ' ' + r.e : ', check the paddle'));
  return {
    kind: 'answer', block, routes, facts: [], when: [iso ? (iso === today ? 'Today, ' : '') + fmtDate(iso) : '', DAY_TITLE[hits[0].type], other ? season.label : ''].filter(Boolean).join(' · '),
    buses: rest ? [{ bus: rest.bus, late: restText }] : buses.map(b => ({ bus: b.vehicleId, route: b.route, late: lateText(b.late), to: b.destination })), liveNote: L && !buses.length && !rest ? (L.ok ? 'No bus is online on this block right now.' : 'SEPTA’s live data isn’t answering, so I don’t know the bus.') : '',
    ...(all ? { run: one.run.runNo, depot: one.depot, all } : { rows: list2 }),
    say: say.join('. ') + '.',
    differs: one && !other ? await runDiffers(one.slug, one.type, one.run.runNo).catch(() => []) : [], paddle: one && !other ? printPaddleUrl(one.slug, one.run.runNo, one.type, iso) : ''
  };
}

export async function answer(asked, context = {}) {
  try {
    if (asked && asked.bus && asked.bare) {
      // Just "9510": a bus or a block? Only asked when there are both (deen).
      const [b, bus] = await Promise.all([findTheBlock({ block: asked.bus }, context).catch(() => null), busExists(asked.bus, context)]);
      const block = !!b && (b.kind === 'answer' || !!b.real);
      if (block && !bus) return b;
      if (!block && !bus && b && b.kind === 'question' && !b.unsure && /^\d{4}$/.test(asked.bus)) return { kind: 'message', say: 'I don’t recognize this number, ' + asked.bus + '. Please check it.', aloud: 'I don’t recognize this number, ' + sayBlock(asked.bus) + '. Please check it.', asked: null };
      if (block) return question('Bus or block ' + asked.bus + '?', [{ label: 'Bus ' + asked.bus, set: { bus: asked.bus } }, { label: 'Block ' + asked.bus, set: { block: asked.bus } }], asked);
    }
    return asked && asked.bus ? await findTheBus(asked.bus, context) : asked && asked.block ? await findTheBlock(asked, context) : await find(asked, context);
  } catch (_) { return message(NO_DATA, asked); }
}

async function find(asked, ctx) {
  const q = merge(null, asked), today = ctx.today || todayIso();
  if (!q.runs.length) return question(q.want ? 'Which ' + q.want + ' number?' : 'Which run, bus or block number?', [], q);
  if (q.runs.length > 1) return question('Which run?', q.runs.map(r => ({ label: 'Run ' + r, set: { runs: [r] } })), q);
  const runNo = q.runs[0];

  // The day, then the pick that covers it. A page showing another pick
  // (Older Picks, an upcoming one) is asked about that pick, by day type.
  const day = await whichDay(q.day, today);
  if (day.bad) return message('I don’t know that date.', { ...q, day: null });
  if (!day.type) {
    return question('I couldn’t check SEPTA’s calendar. Which schedule?', ['weekday', 'alternate', 'saturday', 'sunday'].map(t => ({ label: dayLabel(t), set: { day: { type: t } } })), q);
  }
  const seasons = await loadSeasons();
  if (!seasons.length) return message(NO_DATA, q);
  const other = ctx.season ? seasons.find(s => s.id === ctx.season) : null;
  const iso = other ? null : day.iso;
  const season = other || seasonFor(seasons, day.iso || today);
  if (!season) return message('No pick in the app covers that day.', { ...q, day: null });
  const man = await need(season.manifest);
  if (!man) return noPaddles(season.label, q);
  const districts = man.districts.map(d => ({ slug: d.name, label: d.label || d.name }));

  // Alternate paddles: only depots that have them, as on My Run.
  const altMan = day.alt && !other ? await need(season.manifest.replace(/^manifest[-_]/, 'manifest-alternate-')) : null;
  const alts = new Map(((altMan && altMan.districts) || []).map(d => [d.label, d.name]));
  const typeOf = d => day.alt && alts.has(d.label) ? 'alternate' : day.type;
  // The versions of a run SEPTA lists twice: [{ days, label }] (data/run-variants.json).
  const versionsOf = async (d, type) => (((((await loadRunVariants()).districts || {})[type === 'alternate' ? alts.get(d.label) : d.slug] || {})[dayLabel(type)]) || {})[runNo] || [];
  const load = async d => {
    const type = typeOf(d), runs = await loadPaddle(d.slug, type, iso || undefined);
    if (!runs.size) throw new Error('no paddle ' + d.slug + ' ' + type);
    return { d, type, row: runs.get(runNo) || null };
  };
  const dayName = t => (iso === today ? 'today' : iso ? 'on ' + DAY_NAMES[dowOf(iso)] : 'on the ' + DAY_TITLE[t].toLowerCase());

  // The depot: the one said, else the one picked in the app.
  const selected = districts.find(d => d.label === ctx.depot) || null;
  let said = q.depot;
  // Without a depot's name, "bus" is mostly just the bus; "rail" counts where that depot has one.
  if (said && !said.family && !said.label && !(selected && said.kinds.some(k => k !== 'bus') && depotsFor(said, districts, selected).length)) said = null;
  const pool = said ? depotsFor(said, districts, selected) : selected ? [selected] : districts;
  if (!pool.length) return question('Which depot?', districts.map(d => ({ label: d.label, set: { depot: { label: d.label, kinds: [] } } })), { ...q, depot: null });
  let have = (await Promise.all(pool.map(load))).filter(x => x.row);
  let name = said && said.family && pool.length > 1 ? dayLabel(said.family) : pool.length === 1 ? pool[0].label : 'Any depot';
  // Heard "run 12" or "one fifty one", which this depot doesn't have, but it has the number
  // that sounds like it: ask, don't guess.
  const sounds = q.maybe && q.maybe !== runNo ? q.maybe : +runNo >= 10 && +runNo < 100 ? '1' + runNo : '';
  if (sounds && (!have.length || (q.maybe && !q.sure))) {
    const there = (await Promise.all(pool.map(d => loadPaddle(d.slug, typeOf(d), iso || undefined)))).some(m => m.has(sounds));
    const pick = n => ({ label: 'Run ' + n, set: { runs: [n] } }), left = { ...q, runs: [], maybe: '', either: true };
    if (there && !have.length) return question(name + ' has no run ' + runNo + ' ' + dayName(typeOf(pool[0])) + '. Did you say run ' + sounds + '?', [pick(sounds)], left);
    if (there) return question('Run ' + runNo + ' or run ' + sounds + '?', [pick(runNo), pick(sounds)], left);
  }
  // Drivers say "Victory", "Victory bus" or "Victory trolley", never D1/D2 (deen): a number the
  // depot doesn't have is looked up in its other parts. Callowhill Bus and Rail likewise.
  if (!have.length) {
    const part = words(pool[0].label)[0], kin = districts.filter(d => words(d.label)[0] === part);
    if (pool.every(d => kin.includes(d)) && kin.length > pool.length) {
      have = (await Promise.all(kin.filter(d => !pool.includes(d)).map(load))).filter(x => x.row);
      name = dayLabel(part);
    }
  }
  // `searched`: the depot of a question that named one; the next questions are about it, too (deen).
  const named = said && (said.family || said.label), searched = x => named ? { searched: x.label } : {};
  if (!have.length) {
    const no = name + ' has no run ' + runNo + ' ', part = words(pool[0].label)[0];
    const all = await numbersOf(season, man).catch(() => null), on = new Set();
    if (all) for (const d of districts) if (pool.includes(d) || words(d.label)[0] === part) for (const t of (all.runs.get(d.label) || new Map()).get(runNo) || []) on.add(t);
    // The same again: the depot was not understood, or it is the wrong one. Ask for it (deen).
    if (ctx.again === runNo) {
      const at = (await Promise.all(districts.map(load))).filter(x => x.row);
      if (at.length) return { ...question(no + dayName(typeOf(pool[0])) + '. Which depot?', at.map(x => ({ label: x.d.label, set: { depot: { label: x.d.label, kinds: [] } } })), { ...q, depot: null }), none: runNo };
    }
    // It runs, but not that day: say when, and "pull up weekday" is about this run.
    if (on.size) return { ...question(no + dayName(typeOf(pool[0])) + '. It runs on ' + list(daysText(on)) + '.', dayPicks(on), { ...q, day: null }), ...searched(pool[0]), none: runNo };
    return { ...question(no + (all ? 'on any paddle this pick' : dayName(typeOf(pool[0]))) + '. Which run number?', [], { ...q, runs: [] }), ...searched(pool[0]), none: runNo };
  }
  const own = said && !said.kinds.length && selected && have.find(x => x.d === selected);
  if (have.length > 1 && !own) {
    return question('Run ' + runNo + ' is at more than one depot. Which one?', have.map(x => ({ label: x.d.label, set: { depot: { label: x.d.label, kinds: [] } } })), q);
  }
  const { d, type, row } = own || have[0];

  // Two versions of the run (Mon-Thu and Friday): the day decides, or the user.
  if (row._versions > 1) {
    const e = await versionsOf(d, type), dow = iso ? DAY_NAMES[dowOf(iso)].slice(0, 3) : null;
    if (iso && !e.some(v => (v.days || []).includes(dow))) {
      return { ...message('SEPTA has two versions of run ' + runNo + ' and I can’t tell which one is ' + (iso === today ? 'today’s' : 'for that day') + '. Check the paddle.', null), paddle: printPaddleUrl(d.slug, runNo, type, iso) };
    }
    if (!iso) {
      const pick = q.version && e.find(v => v.label === q.version);
      if (!e.length) return message('Run ' + runNo + ' has more than one version. Ask for a day, for example Friday.', { ...q, day: null });
      if (!pick) return question('Run ' + runNo + ' is not the same every weekday. Which day?', e.map(v => ({ label: v.label, set: { version: v.label } })), { ...q, depot: { label: d.label, kinds: [] } });
    }
  }
  let mine = row;
  if (row._versions > 1 && !iso) {
    // loadPaddle picks a version by weekday: give it any date that is one of its days.
    const v = (await versionsOf(d, type)).find(x => x.label === q.version);
    let on = today;
    while (!v.days.includes(DAY_NAMES[dowOf(on)].slice(0, 3))) on = addDays(on, 1);
    mine = (await loadPaddle(d.slug, type, on)).get(runNo);
  }
  const run = normalizeRun(mine, type);
  if (!run || !run.pieces.length) return message(NO_DATA, q);
  const hasPair = iso && run.pieces.some(p => isPair(p.routeLabel));
  if (hasPair) await nameRoutes(run, d, type, iso, iso === today ? ctx.now || new Date() : null, iso === today ? (ctx.onlineBuses || onlineBuses)() : []);
  const facts = q.asks.map(k => fact(k, run)), all = whole(run);
  const when = [iso ? (iso === today ? 'Today, ' : '') + fmtDate(iso) : '', q.version && !iso ? q.version : '', DAY_TITLE[type], other ? season.label : ''].filter(Boolean).join(' · ');
  const lead = 'Run ' + runNo + ', ' + d.label + (iso === today ? (type === 'alternate' ? ', alternate schedule' : '') : ', ' + dayName(type)) + ', ';
  return {
    kind: 'answer', run: runNo, depot: d.label, when, facts, all, ...searched(d),
    say: lead + (facts.length ? facts.map(f => f.say).join('. It ') : all.say) + '.',
    differs: other ? [] : await runDiffers(d.slug, type, runNo).catch(() => []),
    paddle: other ? '' : printPaddleUrl(d.slug, runNo, type, iso)
  };
}
