// node assets/tests/official-paddle.test.mjs
// The official paddle wins: version pick, what the "!" says, public <-> paddle times.
import assert from 'node:assert/strict';
import fs from 'node:fs';
globalThis.PaPicks = { load: async () => [], forDate: () => null, current: () => null };
const root = new URL('../../data/', import.meta.url);
globalThis.fetch = async u => {
  const f = new URL(String(u).split('/data/').pop(), root);
  return fs.existsSync(f) ? { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f)), text: async () => fs.readFileSync(f, 'utf8') } : { ok: false, status: 404 };
};
const S = await import('../pa-schedule.js');

// A run printed twice (most weekdays / one weekday): the version with this run's pieces.
const A = { pieces: [[0, 0, 300, 0, 500]] }, B = { pieces: [[0, 0, 300, 0, 560]] };
assert.equal(S.paddleVersion([A, B], [300], [560]), B);
assert.equal(S.paddleVersion([A, B], [300 + 720], [500 + 720]), A);

// "FRIDAY ONLY": that version on Fridays, the unmarked one on the other days.
const F = { on: 'Fri', pieces: A.pieces, secs: [] }, W = { pieces: A.pieces, secs: [] }, src = iso => ({ starts: [300], ends: [500], blocks: ['1'], labels: ['14'], dayType: 'weekday', iso });
assert.equal(await S.versionFor([W, F], src('2027-01-08')), F);
assert.equal(await S.versionFor([W, F], src('2027-01-06')), W);
assert.equal(S.versionText(null), '');
const seven = await S.runVersion('comly-fall-2026', 'weekday', '7');
assert.equal(S.versionDay(seven), 'Friday');
assert.match(S.versionText(seven), /separate Friday paddle.*2 trips are different.*Sesame Place/);

// School trips get no "!", other missing trips do.
for (const l of ['HRS', 'WCS', 'WPS', 'AFG', 'AFL', '88S', 'WR3-4']) assert.ok(S.isSchoolLabel(l), l);
for (const l of ['14', '20-50', '88', 'K', 'M1', 'L1 OWL', 'BLVDDIR', 'D1-D2B', '47']) assert.ok(!S.isSchoolLabel(l), l);
const row = [{ o: false, block: '1057', d: 0, s: 457, e: 483, first: 'A', last: 'B' }];
assert.equal(S.officialTrips(row, [], { routeLabel: 'WR3-4' })[0].diff, undefined);
assert.equal(S.officialTrips(row, [], { routeLabel: 'K' })[0].diff.kind, 'missing');

assert.equal(S.diffText(null), '');
assert.match(S.diffText({ kind: 'missing' }), /Not in SEPTA.s live schedule/);
assert.match(S.diffText({ kind: 'time', s: 600, e: 640, first: 'Broad St & Olney Av - FS', last: 'X' }), /10:00 AM from Broad St & Olney Av, arrives 10:40 AM at X/);

// Every trip in official-trips.json comes back with the paddle's times.
const trips = await S.loadOfficialTrips(), keys = Object.keys(trips);
assert.ok(keys.length > 100);
for (const k of keys) {
  const [day, block, dir, s, e, first, last] = k.split('|'), o = trips[k];
  if (day === 'weekday') continue;
  const t = await S.officialTrip({ block, dir, s: +s, e: +e, first, last }, day, null);
  assert.deepEqual([t.s, t.e, t.first, t.last], o.slice(0, 4));
}
const same = { block: '1', dir: 0, s: 1, e: 2 };
assert.equal(await S.officialTrip(same, 'sunday', null), same);
const t = { s: 600, e: 640, first: 'a', last: 'b', pubS: 605, pubE: 644, diff: { kind: 'time', first: 'c', last: 'd' } };
assert.deepEqual((({ s, e, first, last }) => [s, e, first, last])(S.publicTrip(t)), [605, 644, 'c', 'd']);
console.log('official paddle: ok');
