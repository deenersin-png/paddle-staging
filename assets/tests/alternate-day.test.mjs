// The paddle a day's run is read from on SEPTA's alternate weekdays.
//   node --test assets/tests/alternate-day.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
globalThis.PA_SITE = 'https://app.test/';
let calendar = { '2026-12-30': { day: 'weekday', alt: true }, '2027-01-01': { day: 'sunday', alt: true }, '2027-01-06': { day: 'weekday' } };
globalThis.fetch = async url => {
  const u = String(url);
  if (u.endsWith('/calendar-days.json')) return new Response(JSON.stringify(calendar));
  if (u.startsWith('https://app.test/')) { try { return new Response(readFileSync(new URL(u.slice(17), ROOT))); } catch (_) {} }
  return new Response('', { status: 404 });
};
const S = await import('../pa-schedule.js');
const BUS = 'callowhillb-fall-2026';
const day = (over, assignment) => ({ dayType: 'weekday', runDayType: null, ...over, assignment });

test('an alternate weekday reads the alternate paddle, other days the regular one', async () => {
  assert.equal(await S.runDay(day(), BUS, '2026-12-30'), 'alternate');
  assert.equal(await S.runDay(day(), BUS, '2027-01-06'), 'weekday');
  assert.equal(await S.runDay(day({ dayType: 'sunday' }), BUS, '2027-01-01'), 'sunday');
});
test('a depot without alternate paddles keeps its regular ones', async () => {
  assert.equal(await S.runDay(day(), 'victory-fall-2026', '2026-12-30'), 'weekday');
});
test('a run entered for an alternate day is the alternate run', async () => {
  for (const source of ['edit', 'manual', 'swap'])
    assert.equal(await S.runDay(day({ runDayType: 'weekday' }, { source }), BUS, '2026-12-30'), 'alternate', source);
});
test('a schedule picked by hand stays', async () => {
  assert.equal(await S.runDay(day({ runDayType: 'weekday' }, { source: 'edit', runDayPicked: true }), BUS, '2026-12-30'), 'weekday');
  assert.equal(await S.runDay(day({ runDayType: 'sunday' }, { source: 'edit' }), BUS, '2026-12-30'), 'sunday');
  assert.equal(await S.runDay(day({ runDayType: 'alternate' }, { source: 'edit' }), BUS, '2027-01-06'), 'alternate');
});
test('a past alternate day SEPTA\'s calendar has dropped is still one', async () => {
  assert.equal(await S.isAlternateWeekday('2026-12-23'), true);
  assert.equal(await S.isAlternateWeekday('2026-12-22'), false);
});
