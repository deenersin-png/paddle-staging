// node tests/pa-voice.test.mjs   Voice questions: understanding, and every answer against the paddle files.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const ROOT = new URL('../', import.meta.url);
globalThis.PA_SITE = 'https://test.local/';
const cal = { '2026-12-31': { day: 'weekday', alt: true }, '2027-01-01': { day: 'sunday', alt: true }, '2027-01-02': { day: 'saturday' }, '2027-01-04': { day: 'weekday' }, '2027-01-05': { day: 'weekday' }, '2027-01-08': { day: 'weekday' } };
let broken = null;                                   // a part of a URL that fails to download
const reply = (body, status = 200) => ({ ok: status === 200, status, text: async () => body, json: async () => JSON.parse(body) });
globalThis.fetch = async u => {
  u = String(u);
  if (broken && u.includes(broken)) throw new Error('offline');
  if (u.includes('docs.google.com')) return reply('Picking,Start Date,Finish Date\nSummer 2026,6/14/2026,8/22/2026\nFall 2026,8/23/2026,2/20/2027\n');
  if (u.endsWith('calendar-days.json')) return reply(JSON.stringify(cal));
  if (u.endsWith('calendar-overrides.json')) return reply('{"2027-01-01":"sunday"}');
  const f = new URL(u.replace('https://test.local/', ''), ROOT);
  return fs.existsSync(f) ? reply(fs.readFileSync(f, 'utf8')) : reply('', 404);
};
const { parseQuestion: P, merge, answer, questionFromUrl } = await import('../assets/pa-voice-core.js');

// ---- words ----
const said = (t, run, asks, more = {}) => {
  const p = P(t);
  assert.deepEqual(p.runs, run ? [].concat(run) : [], t + ' (run) ' + JSON.stringify(p.runs));
  assert.deepEqual(p.asks, asks, t + ' (asks)');
  for (const k in more) assert.deepEqual(p[k], more[k], t + ' (' + k + ')');
};
said('Run 12 Callowhill, what time is it pulling out?', '12', ['pullout'], { depot: { family: 'callowhill', kinds: [] }, day: null });
said('run twelve callow hill what time does it pull in', '12', ['pullin']);
said('run four eleven pull out', '411', ['pullout']);
said('run for eleven pull out', '411', ['pullout']);
said('run 4 11 pull out', '411', ['pullout']);
said('run 1:01 pullout', '101', ['pullout']);
said('run one oh one finish', '101', ['finish']);
said('run one hundred and one finish', '101', ['finish']);
said('run four hundred eleven finish', '411', ['finish']);
said('run nine fifty four route', '954', ['route']);
said('run one twenty one block number', '121', ['block']);
said('run 411 to pull out', '411', ['pullout']);
said('what time does 411 pull out', '411', ['pullout']);
said('what time does run number 411 get off tomorrow', '411', ['finish'], { day: { plus: 1 } });
said('what route is run 411 on', '411', ['route']);
said('run 411 pull out and pull in', '411', ['pullout', 'pullin']);
said('run 5 comely at 5 a.m. on Saturday when does it leave', '5', ['pullout'], { day: { type: 'saturday' }, depot: { family: 'comly', kinds: [] } });
said('January 2 run 411 pull out', '411', ['pullout'], { day: { month: 1, date: 2 } });
said('Callowhill what time is the bus pulling out for run 851', '851', ['pullout'], { depot: { family: 'callowhill', kinds: [] } });
said('run 801 victory m pull out', '801', ['pullout'], { depot: { family: 'victory', kinds: ['m'] } });
said('run 951 Victory D1 D2 bus pull out', '951', ['pullout'], { depot: { family: 'victory', kinds: ['d1', 'd2', 'bus'] } });
said('run 411 or run 412 pull out', ['411', '412'], ['pullout']);
said('block 9101 pull out', null, ['pullout']);
said('what time does it pull out', null, ['pullout']);
said('that one', null, []);

// ---- answers ----
const C = { depot: 'Callowhill Bus', today: '2026-12-31' };
const ask = (t, c = C) => answer(P(t), c);
const row = (dir, day, run) => { const L = fs.readFileSync(new URL('data/' + dir + '/' + day + '.csv', ROOT), 'utf8').split('\n'), h = L[0].split(',').map(x => x.trim()); return L.slice(1).map(l => Object.fromEntries(l.split(',').map((v, i) => [h[i], v]))).filter(r => r.runno === String(run)); };
const t12 = s => s.replace(/^0/, '');

let a = await ask('run 411 pull out');
assert.equal(a.kind, 'answer'); assert.match(a.when, /Alternate weekday/);
assert.equal(a.facts[0].big[0], t12(row('callowhillb-alt-fall-2026', 'alternate', 411)[0].pot1));
a = await ask('run 411 pull out tomorrow');               // New Year's Day: Sunday schedule
assert.match(a.when || a.say, /Sunday schedule|Friday/);
a = await ask('run 411 pull out on January 4');
assert.equal(a.facts[0].big[0], t12(row('callowhillb-fall-2026', 'weekday', 411)[0].pot1));
a = await ask('run 12 callowhill what time is it pulling out');
assert.equal(a.kind, 'question'); assert.match(a.say, /Callowhill has no run 12/);
a = await answer(merge(a.asked, P('411')), C);            // the follow-up
assert.equal(a.kind, 'answer'); assert.equal(a.run, '411');
a = await ask('run 801 callowhill pull out');             // selected depot has none, rail does
assert.equal(a.depot, 'Callowhill Rail');
a = await ask('run 1 pull out', { today: '2026-12-31' }); // no depot picked
assert.equal(a.kind, 'question'); assert.ok(a.options.length > 3);
a = await answer(merge(a.asked, a.options.find(o => o.label === 'Midvale').set), { today: '2026-12-31' });
assert.equal(a.depot, 'Midvale');
a = await ask('run 801 victory pull out saturday', C);
assert.equal(a.depot, 'Victory M');
a = await ask('run 411');                                 // everything at once
assert.equal(a.kind, 'answer'); assert.equal(a.facts.length, 0);
{ const r = row('callowhillb-alt-fall-2026', 'alternate', 411)[0], one = s => t12(s.split(' ').slice(1).join(' '));
  assert.equal(a.all.start, one(r.start)); assert.equal(a.all.finish, one(r.finish)); assert.equal(a.all.pay, r.pay);
  assert.equal(a.all.rows[0].s, t12(r.pot1)); assert.equal(a.all.rows[0].block, r.b1); assert.equal(a.all.rows[0].to, 'Pull in');
  for (const x of [a.all.start, a.all.finish, r.pay, ...a.all.rows.flatMap(p => [p.s, p.e])]) assert.ok(a.say.includes(x), x); }
assert.equal((await ask('what time is it')).kind, 'question');
// Friday version of a run
a = await ask('run 12 comly finish january 8'); assert.equal(a.facts[0].big[0], '7:43 PM');
a = await ask('run 12 comly finish january 4'); assert.equal(a.facts[0].big[0], '6:34 PM');
a = await ask('run 12 comly finish weekday'); assert.equal(a.kind, 'question');
a = await answer(merge(a.asked, a.options.find(o => /Fri/.test(o.label) && !/Mon/.test(o.label)).set), C); assert.equal(a.facts[0].big[0], '7:43 PM');
assert.equal((await ask('run 11 comly finish')).kind, 'message');   // versions nobody can tell apart
// links
assert.deepEqual(questionFromUrl('?run=411&ask=pullout'), { runs: ['411'], asks: ['pullout'], depot: null, day: null, version: '', bus: '', block: '', bare: false, want: '' });
assert.equal(questionFromUrl('?pick=older'), null);
assert.deepEqual(questionFromUrl('?run=411').runs, ['411']);
assert.equal(questionFromUrl('?bus=3160').bus, '3160');
// the iPhone listener's words (pa-ear-words.js)
{ const { clean, sentences } = await import('../assets/pa-ear-words.js');
  const c = (t, run, bus = '', block = '') => { const p = P(clean(t)); assert.deepEqual([p.runs, p.bus, p.block], [run ? [run] : [], bus, block], t + ' -> ' + clean(t)); };
  c('run four eleven', '411'); c('one five sixty one what time is it pulling out', '561'); c('block nine two when zero', '', '', '9210');
  c('[unk]', ''); assert.deepEqual(P(clean('run three thirteen what time does it pulling')).asks, ['pullin']); assert.deepEqual(P(clean('run five callow hill what route is run on')).depot.family, 'callowhill');
  assert.ok(sentences().length > 500 && sentences().every(x => /^[a-z ]+$|^\[unk\]$/.test(x))); }
// buses
const bus = (t, b) => assert.equal(P(t).bus, b, t);
bus('bus 3160', '3160'); bus('bus number thirty one sixty', '3160'); bus('where is bus 31 60', '3160'); bus('3160', '3160'); bus('what run is bus 709 on', '709');
bus('callowhill bus 411', ''); assert.deepEqual(P('callowhill bus 411').runs, ['411']);
bus('run 411 what time is the bus pulling out', ''); bus('block 9101', '');
{ const blk = (t, b, run) => { assert.equal(P(t).block, b, t); assert.deepEqual(P(t).runs, run ? [run] : [], t); };
  blk('block 9510', '9510'); blk('black 95 10', '9510'); blk('block number ninety five ten', '9510'); blk('what bus is on block 9510', '9510'); blk('callowhill block 9510 pull out', '9510');
  blk('what block 411', '', '411'); blk('what block is run 411 on', '', '411'); blk('run 411 block 9510', '', '411'); blk('bus 3160', ''); assert.deepEqual(P('what block is run 411 on').asks, ['block']); } assert.deepEqual(P('bus 3160').runs, []);
const live = b => async () => ({ ok: true, bus: b, all: [] }), at = (h, m) => new Date(2026, 11, 31, h, m);
const B = (b, now) => answer(P('bus 3160'), { ...C, now, sightings: async () => [], findBus: live(b && { vehicleId: '3160', late: 0, destination: 'X', ...b }) });
assert.match((await B(null, at(12, 0))).say, /currently offline/);
assert.match((await answer(P('bus 3160'), { ...C, findBus: async () => ({ ok: false }) })).say, /isn’t answering/);
{ const r = row('callowhillb-alt-fall-2026', 'alternate', 411)[0], m = s => { const x = s.match(/(\d+):(\d+) ([AP])/); return (+x[1] % 12 + (x[3] === 'P' ? 12 : 0)) * 60 + +x[2]; };
  const s = m(r.pot1) + 30; a = await B({ route: r.r1.split('-')[0], block: r.b1 }, at(0, s));
  assert.equal(a.run, '411'); assert.equal(a.depot, 'Callowhill Bus'); assert.match(a.say, /run 411/);
  a = await B({ route: r.r1.split('-')[0], block: '9999' }, at(0, s)); assert.equal(a.run, undefined); assert.match(a.note, /No paddle/); }
// a bus that is off the live feed: layover, on a trip without signal, or done (block 9510 is out 6:42 to 11:25)
{ const off = (h, m, more = {}) => answer(P('bus 3160'), { ...C, now: at(h, m), findBus: async () => ({ ok: true, bus: null, all: more.all || [] }), sightings: async () => [...(more.rows || []), { vehicleId: '3160', block: '9510', route: '52', ts: +(more.ts || at(8, 0)) }] });
  const got = {};
  for (let t = 8 * 60 + 5; t < 10 * 60; t += 3) { const x = await off(0, t); assert.equal(x.run, '411'); got[x.online.tag] = x; }
  assert.match(got['On layover'].say, /currently on layover at \w.*next trip leaves at (8|9|10):\d\d AM on route 52/i); assert.match(got['No live signal'].say, /should be on a trip to \w/);
  for (const x of [await off(12, 0), await off(9, 0, { ts: at(-20, 0) }), await off(9, 0, { all: [{ vehicleId: '3200', block: '9510', route: '52' }] }), await off(9, 0, { rows: [{ vehicleId: '3200', block: '9510', route: '52', ts: +at(8, 30) }] })])
    { assert.match(x.say, /currently offline/); assert.match(x.aloud, /last seen on route 52, block 9 5 1 0. It is most likely not in service/); }
  assert.match((await off(12, 0, { ts: new Date(2026, 11, 28, 9, 0) })).aloud, /last seen on Monday, on route 52/); }
assert.deepEqual(questionFromUrl('?ask=run%20411%20pull%20in').asks, ['pullin']);
assert.deepEqual(questionFromUrl('?run=5&ask=pull-out&depot=Victory%20M&day=saturday').depot.kinds, ['m']);

// blocks
{ const F = (buses, ok = true) => ({ ...C, findOnBlock: async () => ({ ok, buses }) });
  a = await ask('block 9510', F([{ vehicleId: '3160', route: '52', block: '9510', late: 3, destination: 'X' }]));
  assert.equal(a.kind, 'answer'); assert.equal(a.buses[0].bus, '3160'); assert.match(a.say, /3 minutes late/); assert.match(a.say, /[Rr]un 411/);
  a = await ask('block 9510', F([])); assert.match(a.liveNote, /No bus is online/);
  a = await ask('block 9510', F([], false)); assert.match(a.liveNote, /isn’t answering/);
  a = await ask('block 1234', F([])); assert.equal(a.kind, 'question'); assert.match(a.say, /no block 1234/);
  a = await ask('9510', F([])); assert.deepEqual(a.options.map(o => o.label), ['Bus 9510', 'Block 9510']);
  assert.equal(merge(a.asked, P('block')).block, '9510'); assert.equal(merge(a.asked, P('the bus')).bus, '9510'); assert.equal(merge(a.asked, P('the bus')).bare, false);
  a = await ask('block', F([])); assert.match(a.say, /Which block number/); assert.equal(merge(a.asked, P('ninety five ten')).block, '9510');
  a = await ask('where is the bus', F([])); assert.match(a.say, /Which bus number/); { const m = merge(a.asked, P('3160')); assert.equal(m.bus, '3160'); assert.equal(m.bare, false); }
  a = await ask('run', F([])); assert.match(a.say, /Which run number/); assert.deepEqual(merge(a.asked, P('411')).runs, ['411']);
  assert.equal(questionFromUrl('?block=9510').block, '9510');
  (await import('../assets/pa-schedule.js')).clearCaches();
  broken = '/saturday.csv'; a = await ask('block 9510 on saturday', F([])); broken = null; assert.equal(a.kind, 'message'); }
// "Offline" is only said of a bus there is; a real block that is off today is told from one that is on no paddle.
{ const N = (known, rows = []) => t => ask(t, { ...C, findBus: async () => ({ ok: true, bus: null, all: [] }), sightings: async () => rows, knownNumber: known, findOnBlock: async () => ({ ok: true, buses: [] }) });
  a = await N(async () => '')('bus 9999'); assert.equal(a.say, 'I don’t recognize bus 9999. Please check the number.'); assert.doesNotMatch(a.aloud, /offline/);
  a = await N(async () => 'range')('bus 3555'); assert.equal(a.aloud, 'Bus 3 5 5 5 is currently offline. I don’t know where it last ran.');
  a = await N(async () => 'seen')('bus 3555'); assert.equal(a.aloud, 'Bus 3 5 5 5 is currently offline.');
  a = await N(async () => { throw new Error('no list'); })('bus 9999'); assert.equal(a.say, 'Bus 9999 is currently offline.');
  a = await N(async () => '', [{ vehicleId: '9999', block: '9510', route: '52', ts: Date.now() - 3 * 864e5 }])('bus 9999'); assert.match(a.say, /currently offline/);
  const sun = { ...C, today: '2027-01-01' }, F = (buses = []) => ({ ...sun, findOnBlock: async () => ({ ok: true, buses }) });
  a = await ask('block 3555', F()); assert.equal(a.say, 'Block 3555 does not run today. It runs on weekdays, run 655, Midvale.');
  a = await ask('3555', F()); assert.deepEqual(a.options.map(o => o.label), ['Bus 3555', 'Block 3555']);
  a = await ask('block 3555', F([{ vehicleId: '3160', route: '4', block: '3555', late: 2 }])); assert.equal(a.say, 'Block 3555 is not on the paddle today. Bus 3160 is on it now, 2 minutes late. It runs on weekdays, run 655, Midvale.');
  a = await ask('block 3555 on saturday', F()); assert.match(a.say, /^Block 3555 does not run on (the saturday schedule|Saturday)\. It runs on weekdays/);
  a = await ask('block 9999', F()); assert.equal(a.kind, 'question'); assert.equal(a.say, 'There is no block 9999 on any paddle this pick. Which block number?');
  broken = '/saturday.csv'; const { clearCaches } = await import('../assets/pa-schedule.js'); clearCaches();
  a = await ask('block 9999 sunday', { ...F(), season: (await (await import('../assets/pa-schedule.js')).loadSeasons()).find(s => /summer/i.test(s.label)).id }); broken = null; clearCaches(); assert.match(a.say, /^There is no block 9999 on the sunday schedule\./);
  // Bus or block is asked only when there are both; a typed number can only be tapped as what it is.
  const { kindsOf } = await import('../assets/pa-voice-core.js'), K = known => ({ ...F(), knownNumber: async () => known, findBus: async () => ({ ok: true, bus: null, all: [] }), sightings: async () => [] });
  a = await ask('3654', K('range')); assert.match(a.say, /^Bus 3654 is currently offline/);
  a = await ask('3555', K('')); assert.match(a.say, /^Block 3555 does not run today/);
  a = await ask('3555', K('range')); assert.equal(a.say, 'Bus or block 3555?');
  a = await ask('9999', K('')); assert.equal(a.say, 'I don’t recognize this number, 9999. Please check it.');
  for (const [n, known, want] of [['3654', 'range', [false, true, false]], ['3555', '', [false, false, true]], ['3555', 'seen', [false, true, true]], ['9999', '', [false, false, false]], ['411', '', [true, false, false]], ['999', '', [false, false, false]], ['801', 'range', [true, true, false]], ['12', '', [false, false, false]]])
    { const k = await kindsOf(n, K(known)); assert.deepEqual([k.run, k.bus, k.block], want, n); }
  assert.equal((await kindsOf('3654', { ...K(''), findBus: async () => ({ ok: true, bus: {} }) })).bus, true); assert.equal((await kindsOf('3654', { ...K(''), findBus: async () => ({ ok: false }) })).bus, true);
  const { knownNumber } = await import('../assets/pa-live.js'), was = globalThis.fetch;
  globalThis.fetch = async () => reply(JSON.stringify({ blocks: { a: { vehicleId: '3999', blockId: '1' } } }));
  assert.deepEqual(await Promise.all(['3999', '3555', '9999', '5555', '808', '0'].map(knownNumber)), ['seen', 'range', '', '', 'range', '']);
  globalThis.fetch = was; }
// Every 25th block; all of them in parts: BLOCKS=0/8 node tests/pa-voice.test.mjs ... BLOCKS=7/8
let blocks = 0, nth = 0;
const [part, parts] = (process.env.BLOCKS || '0/25').split('/').map(Number);
for (const day of ['weekday', 'saturday', 'sunday']) {
  const want = {}, count = {};
  for (const d of JSON.parse(fs.readFileSync(new URL('data/manifest-fall-2026.json', ROOT))).districts) {
    const L = fs.readFileSync(new URL('data/' + d.name + '/' + day + '.csv', ROOT), 'utf8').trim().split('\n'), h = L[0].split(',').map(x => x.trim());
    for (const l of L.slice(1)) { const r = Object.fromEntries(l.split(',').map((v, i) => [h[i], v])), k = d.label + ' ' + r.runno; count[k] = (count[k] || 0) + 1;
      for (let i = 1; i <= 10; i++) if (r['b' + i]) ((want[r['b' + i]] = want[r['b' + i]] || {})[k] = want[r['b' + i]][k] || []).push(t12(r['pot' + i]), t12(r['pit' + i])); }
  }
  for (const [b, runs] of Object.entries(want)) {
    if (nth++ % parts !== part) continue;
    if (Object.keys(runs).some(k => count[k] > 1)) continue;
    const x = await answer({ block: b, day: { type: day } }, C), got = {}, plain = s => s.replace(/ (the next day|the evening before)$/, '');
    assert.equal(x.kind, 'answer', b + x.say);
    if (x.run) { got[x.depot + ' ' + x.run] = x.all.rows.filter(r => r.block === b).flatMap(r => [plain(r.s), plain(r.e)]); assert.deepEqual(got, runs, day + b); }
    else {
      assert.deepEqual([...new Set(x.rows.map(r => r.depot + ' ' + r.run))].sort(), Object.keys(runs).sort(), day + b);
      for (const r of x.rows) for (const t of [r.s, r.e]) assert.ok(runs[r.depot + ' ' + r.run].includes(plain(t)), day + b + t);
      for (const k in runs) { const m = x.rows.filter(r => r.depot + ' ' + r.run === k); assert.equal(plain(m[0].s), runs[k][0]); assert.equal(plain(m[m.length - 1].e), runs[k][runs[k].length - 1]); }
    }
    blocks++;
  }
}
console.log('ok, ' + blocks + ' blocks checked');
if (process.env.BLOCKS) process.exit(0);

// A "21-42" piece: the live bus tells which route; without one, and without the timetable, both are named.
{ const at = (h, m) => new Date(2027, 0, 4, h, m), run = (now, buses) => answer({ runs: ['101'], asks: ['route'], depot: { label: 'Callowhill Bus', kinds: [] } }, { today: '2027-01-04', now, onlineBuses: async () => buses });
  const b = [{ vehicleId: '3160', block: '9101', route: '42', late: 0, destination: 'X' }];
  let x = await run(at(9, 0), b);
  assert.equal(x.facts[0].big[0], '42'); assert.match(x.all.rows[0].route, /^42 now$/); assert.match(x.say, /is on route 42 now/);
  x = await run(at(12, 0), b); assert.equal(x.facts[0].big[0], '21, 42');                // pulled in at 11:04: the bus is another run's
  x = await run(at(9, 0), null); assert.equal(x.facts[0].big[0], '21, 42'); assert.match(x.all.say, /Routes 21 and 42, block/);
  x = await answer({ block: '9101' }, { today: '2027-01-04', now: at(9, 0), findOnBlock: async () => ({ ok: true, buses: b, all: b }) });
  assert.deepEqual(x.routes, ['42']);
}

// "One twelve" is 112; "run 12" where there is only 112 asks; "one fifty four" alone could be either.
{ const C2 = { today: '2027-01-04', depot: 'Callowhill Bus' }, go = (t, asked) => answer(merge(asked, P(t)), C2);
  let x = await go('one twelve'); assert.equal(x.run, '112', x.say);
  x = await go('one one two'); assert.equal(x.run, '112', x.say);
  x = await go('run one twelve'); assert.equal(x.run, '112', x.say);
  x = await go('run twelve'); assert.match(x.say, /no run 12 today\. Did you say run 112\?/); assert.deepEqual(x.options.map(o => o.label), ['Run 112']);
  let y = await go('one twelve', x.asked); assert.equal(y.run, '112'); assert.ok(P('yes').yes);
  y = await answer(merge(x.asked, x.options[0].set), C2); assert.equal(y.run, '112');
  // A depot with both 1xx and xx.
  const S = { today: '2027-01-04', depot: 'Victory Bus' }, at = (t, asked) => answer(merge(asked, P(t)), S);
  x = await at('one eighty two'); assert.equal(x.say, 'Run 182 or run 82?');
  assert.equal((await at('one eighty two', x.asked)).run, '182'); assert.equal((await at('run eighty two', x.asked)).run, '82');
  x = await go('one two oh four'); assert.equal(x.run, '204');
}

// What the app's own listener hears (pa-ear-words.js): real mishearings, with an accent too.
const { clean, sentences } = await import('../assets/pa-ear-words.js');
for (const [heard, run] of [['one twelve', '112'], ['run one twelve', '112'], ['run one one two', '112'], ['one run two', '112'], ['one what twelve', '112'], ['when one two', '112'], ['run one pull', '112'], ['run one pull what time is it pulling out', '112'],
  ['run one hundred pull', '112'], ['one pull', '112'], ['twenty run eight seventy four', '874'], ['oh four run nine eighty seven', '987'], ['run one pull out', '1'], ['run forty one pull out', '41'], ['run four eleven pull in', '411'], ['run one pulling', '1']])
  assert.deepEqual(P(clean(heard)).runs, [run], 'heard: ' + heard + ' -> ' + clean(heard));
assert.equal(P(clean('oh block twenty five forty two')).block, '2542');
{
  const all = new Set(sentences());                       // each run number can be heard
  for (const t of ['run one twelve', 'run four eleven', 'run eight hundred', 'run nine oh nine', 'run fifty one']) assert(all.has(t), t);
  const { depotNumbers } = await import('../assets/pa-voice-core.js');
  const mine = await depotNumbers({ depot: 'Callowhill Bus' });
  assert(mine.runs.includes('112') && mine.blocks.includes('9510') && mine.runs.length > 150, 'numbers of the depot');
  assert(sentences(mine).filter(x => x === 'one twelve').length === 2 && sentences(mine).includes('block ninety five ten'));
}
// The app's own voice has a clip for every word of the answers.
const { plan } = await import('../assets/pa-say.js');
const clips = new Set(JSON.parse(fs.readFileSync(new URL('assets/say/clips.json', ROOT))).clips.map(c => c[0]));
const phrases = [...clips].filter(k => !/^([ns]\d+|\d+:\d\d [ap]m)$/.test(k)).sort((a, b) => b.length - a.length), mute = new Set();
const voiced = t => { const p = plan(t, k => clips.has(k), phrases); if (!p) mute.add(t); return p; };
assert.deepEqual(voiced('Run 411, Callowhill Bus, pulls out at 6:42 AM and 2:10 PM.'), ['run', 'n411', .13, 'callowhill bus', .13, 'pulls out at', '6:42 am', 'and', '2:10 pm']);
assert.deepEqual(voiced('Bus 3 0 0 5 is on route T 1, block 9 0 0 0, 1 minute late. Pay, 9.3 hours'), ['bus', 'n30', 's05', 'is on route', 't 1', .13, 'block', 'n9000', .13, 'n1', 'minute late', .34, 'pay', .13, 'n9', 'point 3 hours']);
assert.equal(plan('Run 411 goes to Mars', k => clips.has(k), phrases), null);
// Drivers never say D1/D2: any part of Victory finds the run (deen, Jan 2027).
{ const V = (t, depot) => ask(t, { today: '2027-01-04', depot });
  for (const [t, sel, want] of [['run 951 victory', 'Comly', 'Victory D1/D2 Bus'], ['run 951 victory bus', 'Comly', 'Victory D1/D2 Bus'], ['run 901 victory', 'Comly', 'Victory D1/D2 Trolley'],
    ['run 901 victory trolley', 'Comly', 'Victory D1/D2 Trolley'], ['run 901 victory bus', 'Comly', 'Victory D1/D2 Trolley'], ['run 557 victory trolley', 'Comly', 'Victory Bus'],
    ['run 801 victory', 'Comly', 'Victory M'], ['run 951', 'Victory Bus', 'Victory D1/D2 Bus'], ['run 901', 'Victory Bus', 'Victory D1/D2 Trolley'], ['run 801', 'Callowhill Bus', 'Callowhill Rail']]) {
    a = await V(t, sel); assert.equal(a.depot, want, t + ' / ' + sel + ': ' + a.say);
  }
  a = await V('run 999 victory bus', 'Comly'); assert.equal(a.kind, 'question'); assert.match(a.say, /^Victory has no run 999/);
  a = await V('run 908', 'Southern'); assert.match(a.say, /^Southern has no run 908/);
}

assert.deepEqual(P(clean('run nine oh on victory bus')).runs, ['901']);
{ const { depotNumbers } = await import('../assets/pa-voice-core.js'), v = await depotNumbers({ depot: 'Victory Bus' }); for (const n of ['1', '801', '901', '951']) assert.ok(v.runs.includes(n), n); }

// Every run, every day type: each time said is one the paddle file prints.
let n = 0;
for (const d of JSON.parse(fs.readFileSync(new URL('data/manifest-fall-2026.json', ROOT))).districts) for (const day of ['weekday', 'saturday', 'sunday']) {
  const lines = fs.readFileSync(new URL('data/' + d.name + '/' + day + '.csv', ROOT), 'utf8').trim().split('\n');
  const h = lines[0].split(',').map(x => x.trim());
  const rows = lines.slice(1).map(l => Object.fromEntries(l.split(',').map((v, i) => [h[i], v])));
  const count = {}; rows.forEach(r => count[r.runno] = (count[r.runno] || 0) + 1);
  for (const r of rows) {
    if (count[r.runno] > 1) continue;
    const x = await answer({ runs: [r.runno], asks: ['pullout', 'pullin', 'finish', 'route', 'block'], depot: { label: d.label, kinds: [] }, day: { type: day } }, {});
    assert.equal(x.kind, 'answer', d.name + day + r.runno + x.say);
    voiced(x.say);
    const col = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], plain = s => s.replace(/ (the next day|the evening before)$/, '');
    const outs = col.filter(i => r['potype' + i] === 'O').map(i => t12(r['pot' + i])), ins = col.filter(i => r['pitype' + i] === 'I').map(i => t12(r['pit' + i]));
    if (outs.length) assert.deepEqual(x.facts[0].big.map(plain), outs, d.name + day + r.runno); else assert.match(x.facts[0].label, /relief/, d.name + day + r.runno);
    if (ins.length) assert.deepEqual(x.facts[1].big.map(plain), ins, d.name + day + r.runno); else assert.match(x.facts[1].label, /relief/, d.name + day + r.runno);
    assert.equal(plain(x.facts[2].big[0]), t12(r.finish.split(' ').slice(1).join(' ')), d.name + day + r.runno);
    assert.equal(x.facts[4].big[0], [...new Set(col.map(i => r['b' + i]).filter(Boolean))].join(', '));
    n++;
  }
}
// The answers about unknown numbers are in the app's own voice, too.
for (const t of ['I don’t recognize bus 9 9 9 9. Please check the number.', 'I don’t recognize this number, 9 9 9 9. Please check it.', 'Bus 3 5 5 5 is currently offline. I don’t know where it last ran.', 'There is no block 9 9 9 9 on any paddle this pick. Which block number?',
  ...['today', 'on Monday', 'on the saturday schedule', 'on the alternate weekday schedule'].flatMap(w => ['does not run', 'is not on the paddle'].map(x => 'Block 3 5 5 5 ' + x + ' ' + w + '. Bus 3 1 6 0 is on it now, on time.')),
  ...['weekdays', 'regular weekdays and Sundays', 'alternate weekdays', 'weekdays, Saturdays and Sundays', 'Saturdays and Sundays', 'Sundays'].map(d => 'It runs on ' + d + ', run 655, Midvale.')]) assert.ok(plan(t, k => clips.has(k), phrases), t);
// Switching depots and days by voice (deen, Jan 2027).
{ const { followUp } = await import('../assets/pa-voice-core.js'), V = { today: '2027-01-01', depot: 'Victory Bus', onlineBuses: async () => [] };      // a Sunday schedule
  let x = await answer(merge(null, P('run 402')), V);
  assert.equal(x.say, 'Victory has no run 402 today. It runs on weekdays and Saturdays.'); assert.deepEqual(x.options.map(o => o.label), ['Weekday', 'Saturday']); assert.ok(voiced(x.say)); assert.ok(!x.searched);
  let y = await answer(followUp(x.asked, null, P('ok pull up weekday')), V); assert.equal(y.depot + y.run, 'Victory Bus402'); assert.match(y.when, /Weekday/);
  y = await answer(followUp(x.asked, null, x.options[1].set), V); assert.match(y.when, /Saturday/);
  for (const t of ['callowhill 402', 'run 402 callowhill', 'callowhill', clean('hill four oh two'), clean('oh hill four oh two')]) { y = await answer(followUp(x.asked, null, P(t)), V); assert.equal(y.depot, 'Callowhill Bus', t + y.say); assert.equal(y.searched, 'Callowhill Bus'); }
  y = await answer(merge(null, P('402')), { ...V, again: '402' }); assert.match(y.say, /^Victory has no run 402 today\. Which depot\?$/); assert.ok(y.options.some(o => o.label === 'Callowhill Bus') && !y.options.some(o => /Victory/.test(o.label)));
  assert.equal((await answer(followUp(y.asked, null, P('callowhill')), V)).run, '402');
  // Without a number, it is about the last run or block.
  const last = merge(null, { runs: ['402'], depot: { label: 'Callowhill Bus', kinds: [] } });
  y = await answer(followUp(null, last, P('pull up weekday')), V); assert.equal(y.depot + y.run, 'Callowhill Bus402'); assert.match(y.when, /Weekday/);
  y = await answer(followUp(null, last, P('what about victory saturday')), V); assert.equal(y.depot + y.run, 'Victory Bus402');
  y = followUp(null, last, P('run 411')); assert.equal(y.depot, null); assert.deepEqual(y.runs, ['411']);
  assert.deepEqual(followUp(null, last, P('')).runs, []); assert.deepEqual(followUp(null, null, P('weekday')).runs, []);
  y = await answer(merge(null, P('block 3555')), { ...V, findOnBlock: async () => ({ ok: true, buses: [] }) }); assert.deepEqual(y.options.map(o => o.label), ['Weekday']);
  y = await answer(followUp(y.asked, null, P('weekday')), V); assert.equal(y.kind, 'answer'); assert.equal(y.block, '3555');
  y = await answer(merge(null, P('run 999 victory')), V); assert.equal(y.say, 'Victory has no run 999 on any paddle this pick. Which run number?'); assert.equal(clean('mid vale run four'), 'mid vale run four'); assert.equal(clean('callow hill four oh two'), 'callow hill four oh two'); }
// Nothing is guessed when a download fails (a new day's file, not one already loaded).
broken = 'saturday.csv'; 
const { clearCaches } = await import('../assets/pa-schedule.js'); clearCaches();
assert.equal((await ask('run 411 pull out saturday')).kind, 'message');
// A far voice is made as loud as a near one, and silence does not count as speech.
{
  const { gain } = await import('../assets/pa-ear-gain.js');
  for (const loudest of [.01, .03, .5]) {
    const g = gain(), piece = a => Float32Array.from({ length: 4096 }, (_, i) => a * Math.sin(i / 7));
    let quiet, voice, out;
    for (let i = 0; i < 6; i++) quiet = g(piece(loudest / 20));
    for (let i = 0; i < 4; i++) voice = g(out = piece(loudest));
    const top = Math.max(...out);
    if (quiet.loud || quiet.level || !voice.loud || top < .25 || top > .31) throw new Error('gain ' + loudest + ' ' + top);
  }
}
console.log('ok,', n, 'runs checked');
assert.equal(mute.size, 0, 'no recording for: ' + [...mute].slice(0, 5).join(' / ') + ' (tools/voice/)');       // one voice only (deen)
