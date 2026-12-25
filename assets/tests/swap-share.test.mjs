// Sharing a swap offer: the link, the words, and the page behind each day.
//
//   node --test assets/tests/swap-share.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { FIRST_PAGE, LAST_PAGE, runLine, runPage, shareLine, shareUrl, facebookUrl, shareWords, siteRoot } from '../pa-swap-share.js';
import { addDays, dowOf } from '../pa-schedule.js';

const page = name => new URL('../../offer/' + name, import.meta.url);
const offer = { id: 'aB3', posterName: 'Ann', give: { date: '2026-12-30', runNo: '704' } };

test('the words and the link name the day and nothing about the poster', () => {
  const link = shareUrl(offer, 'https://x.io/app/');
  assert.equal(link, 'https://x.io/app/offer/2026-12-30.html?o=aB3');
  assert.equal(shareWords(offer, link), 'Looking for a swap on Wed, Dec 30. Check details here: ' + link);
  assert.equal(facebookUrl(link), 'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fx.io%2Fapp%2Foffer%2F2026-12-30.html%3Fo%3DaB3');
});

const card = { date: '2027-01-08', dayType: 'weekday', runNo: '209', reportMin: 869, finishMin: 1402, payHours: 9.1 };

test('a run with known hours is told in full, in the preview and the words', () => {
  assert.equal(runLine(card), 'Run 209, 2:29 PM – 11:22 PM, pays 9.10 h, is available for a swap on Friday');
  assert.equal(shareWords({ ...offer, depotLabel: 'Callowhill Bus', give: card }, 'L'),
    'Run 209, 2:29 PM – 11:22 PM, pays 9.10 h, is available for a swap on Friday, Jan 8. Callowhill Bus. Check details here: L');
  assert.equal(runLine({ ...card, reportMin: null }), '');
});

test('a run page is named by depot, weekday and run; a holiday paddle is its own page', () => {
  assert.equal(runPage('callowhillb-fall-2026', card), 'callowhillb-fall-2026/fri-209.html');
  assert.equal(runPage('x', { ...card, dayType: 'sunday' }), 'x/fri-sunday-209.html');
  assert.equal(runPage('x', { ...card, date: '2027-01-10', dayType: 'sunday' }), 'x/sun-209.html');
});

test('every district of the pick has run pages', () => {
  const { districts } = JSON.parse(readFileSync(new URL('../../data/manifest.json', import.meta.url)));
  districts.forEach(d => assert.ok(readdirSync(page(d.name)).length > 20, d.name));
});

test('a day with no page uses the page that names no day', () => {
  assert.match(shareUrl({ id: 'a', give: { date: addDays(LAST_PAGE, 1) } }, 'https://x.io/'), /offer\/any\.html\?o=a$/);
});

test('the old live address shares the new one', () => {
  assert.equal(siteRoot('https://deenersin-png.github.io/septa-scheduler/assets/a.js'), 'https://paddleapp.github.io/');
  assert.equal(siteRoot('https://deenersin-png.github.io/paddle-staging/assets/a.js'), 'https://deenersin-png.github.io/paddle-staging/');
});

test('every day has its page, with its own preview and picture', () => {
  const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  [...names, 'any'].forEach(n => assert.ok(existsSync(page(n + '.png')), n + '.png'));
  names.forEach(n => assert.ok(existsSync(page('run-' + n + '.png')), 'run-' + n));
  assert.ok(existsSync(page('any.html')));
  for (let d = FIRST_PAGE; d <= LAST_PAGE; d = addDays(d, 1)) {
    const html = readFileSync(page(d + '.html'), 'utf8');
    assert.ok(html.includes('<meta property="og:title" content="' + shareLine(d) + ' Check details here.">'), d);
    assert.ok(html.includes('offer/' + names[dowOf(d)] + '.png"'), d);
    assert.ok(!html.includes('og:url'), d);
  }
});
