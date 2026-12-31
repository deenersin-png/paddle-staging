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
assert.deepEqual(questionFromUrl('?run=411&ask=pullout'), { runs: ['411'], asks: ['pullout'], depot: null, day: null, version: '', bus: '' });
assert.equal(questionFromUrl('?pick=older'), null);
assert.deepEqual(questionFromUrl('?run=411').runs, ['411']);
assert.equal(questionFromUrl('?bus=3160').bus, '3160');
// buses
const bus = (t, b) => assert.equal(P(t).bus, b, t);
bus('bus 3160', '3160'); bus('bus number thirty one sixty', '3160'); bus('where is bus 31 60', '3160'); bus('3160', '3160'); bus('what run is bus 709 on', '709');
bus('callowhill bus 411', ''); assert.deepEqual(P('callowhill bus 411').runs, ['411']);
bus('run 411 what time is the bus pulling out', ''); bus('block 9101', ''); assert.deepEqual(P('bus 3160').runs, []);
const live = b => async () => ({ ok: true, bus: b, last: null }), at = (h, m) => new Date(2026, 11, 31, h, m);
const B = (b, now) => answer(P('bus 3160'), { ...C, now, findBus: live(b && { vehicleId: '3160', late: 0, destination: 'X', ...b }) });
assert.match((await B(null, at(12, 0))).say, /currently offline/);
assert.match((await answer(P('bus 3160'), { ...C, findBus: async () => ({ ok: false }) })).say, /isn’t answering/);
{ const r = row('callowhillb-alt-fall-2026', 'alternate', 411)[0], m = s => { const x = s.match(/(\d+):(\d+) ([AP])/); return (+x[1] % 12 + (x[3] === 'P' ? 12 : 0)) * 60 + +x[2]; };
  const s = m(r.pot1) + 30; a = await B({ route: r.r1.split('-')[0], block: r.b1 }, at(0, s));
  assert.equal(a.run, '411'); assert.equal(a.depot, 'Callowhill Bus'); assert.match(a.say, /run 411/);
  a = await B({ route: r.r1.split('-')[0], block: '9999' }, at(0, s)); assert.equal(a.run, undefined); assert.match(a.note, /No paddle/); }
assert.deepEqual(questionFromUrl('?ask=run%20411%20pull%20in').asks, ['pullin']);
assert.deepEqual(questionFromUrl('?run=5&ask=pull-out&depot=Victory%20M&day=saturday').depot.kinds, ['m']);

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
    const col = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], plain = s => s.replace(/ (the next day|the evening before)$/, '');
    const outs = col.filter(i => r['potype' + i] === 'O').map(i => t12(r['pot' + i])), ins = col.filter(i => r['pitype' + i] === 'I').map(i => t12(r['pit' + i]));
    if (outs.length) assert.deepEqual(x.facts[0].big.map(plain), outs, d.name + day + r.runno); else assert.match(x.facts[0].label, /relief/, d.name + day + r.runno);
    if (ins.length) assert.deepEqual(x.facts[1].big.map(plain), ins, d.name + day + r.runno); else assert.match(x.facts[1].label, /relief/, d.name + day + r.runno);
    assert.equal(plain(x.facts[2].big[0]), t12(r.finish.split(' ').slice(1).join(' ')), d.name + day + r.runno);
    assert.equal(x.facts[4].big[0], [...new Set(col.map(i => r['b' + i]).filter(Boolean))].join(', '));
    n++;
  }
}
// Nothing is guessed when a download fails (a new day's file, not one already loaded).
broken = 'saturday.csv'; 
const { clearCaches } = await import('../assets/pa-schedule.js'); clearCaches();
assert.equal((await ask('run 411 pull out saturday')).kind, 'message');
console.log('ok,', n, 'runs checked');
