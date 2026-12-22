// The swing countdown: Start 2 first, then the second pull-out / relief.
// Run: node assets/tests/start2.test.mjs
import assert from 'node:assert/strict';
import { normalizeRun, start2Min } from '../pa-schedule.js';
import { computeState, phaseLabel } from '../pa-countdown.js';

const row = {
  runno: '104', start: '2023-10-11 05:23 AM', finish: '2023-10-11 5:42 PM', pullout2: '01:17 PM', pay: '8',
  r1: '60', b1: '6001', potype1: 'O', pot1: '05:33 AM', pitype1: 'I', pit1: '11:11 AM',
  r2: '60', b2: '6002', potype2: 'O', pot2: '01:17 PM', pitype2: 'I', pit2: '05:39 PM', start22: '1:07'
};
const at = (run, h, m) => { const s = computeState({ run, nowMin: h * 60 + m }); return [s.phase, phaseLabel(s), s.targetMin]; };

const run = normalizeRun(row, 'weekday');
assert.equal(run.pieces[0].reportMin, null);
assert.deepEqual(at(run, 11, 11), ['in_piece', 'Pull-in', 671]);
assert.deepEqual(at(run, 11, 12), ['swing', 'Start 2', 787]);
assert.deepEqual(at(run, 13, 6), ['swing', 'Start 2', 787]);
assert.deepEqual(at(run, 13, 7), ['swing', 'Next piece', 797]);
assert.equal(at(run, 13, 17)[0], 'in_piece');

// No Start 2 in the paddle: straight to the second pull-out, as before.
assert.deepEqual(at(normalizeRun({ ...row, start22: '' }, 'weekday'), 11, 12), ['swing', 'Next piece', 797]);

assert.equal(start2Min('12:50', 13 * 60, 600), 770);          // across noon
assert.equal(start2Min('11:55', 1445, 1200), 1435);           // across midnight
assert.equal(start2Min('10:30', 660, 640), null);             // before the first piece ended
console.log('start2 ok');
