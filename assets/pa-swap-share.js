// ==========================================================================
// Paddle App — the link and the words for sharing a swap offer on Facebook.
//
// Facebook does not let an app write the driver's post, and it reads a link's
// preview without running any script. So the previews are small pages made
// ahead of time by tools/swap-share-pages.mjs:
//
//   offer/<depot>/fri-209.html   one per run and weekday: "Run 209, 5:12 AM –
//                                1:40 PM, pays 8.50 h, is available for a swap
//                                on Friday." (fri-sunday-51.html: a Friday
//                                that runs the Sunday paddle, a holiday)
//   offer/<date>.html            "Looking for a swap on Wed, Dec 30.", used when
//                                a run has no page or its page says other hours
//
// The offer's id rides along in ?o=, and the page passes the reader on to
// swap.html, which opens that offer. No name, phone or email is in the link,
// the preview or the words.
//
// assets/tests/swap-share.test.mjs checks it.
// ==========================================================================

import { dowOf, DAY_NAMES, DAY_SHORT, slugFor } from './pa-schedule.js';
import { hoursText } from './pa-swap.js';

/** The days that have a page: keep in step with offer/ (the test checks).
 *  Any other day uses offer/any.html, whose preview names no day. */
export const FIRST_PAGE = '2026-12-25';
export const LAST_PAGE = '2027-12-31';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const monthDay = iso => MONTHS[Number(iso.slice(5, 7)) - 1] + ' ' + Number(iso.slice(8, 10));

/** "Looking for a swap on Wed, Dec 30." */
export const shareLine = iso => 'Looking for a swap on ' + DAY_SHORT[dowOf(iso)] + ', ' + monthDay(iso) + '.';

/** "Run 209, 5:12 AM – 1:40 PM, pays 8.50 h, is available for a swap on
 *  Friday", or '' when the run's hours are not known. */
export const runLine = card => (card.reportMin == null || card.finishMin == null ? ''
  : 'Run ' + card.runNo + ', ' + hoursText(card) + (card.payHours ? ', pays ' + card.payHours.toFixed(2) + ' h' : '')
    + ', is available for a swap on ' + DAY_NAMES[dowOf(card.date)]);

/** The run's page under offer/, for a RunCard and its depot's paddle folder. */
export function runPage(slug, card) {
  const dow = dowOf(card.date), usual = dow === 0 ? 'sunday' : dow === 6 ? 'saturday' : 'weekday';
  return slug + '/' + DAY_SHORT[dow].toLowerCase() + '-' + (card.dayType === usual ? '' : card.dayType + '-')
    + encodeURIComponent(card.runNo) + '.html';
}

/** The site a shared link points to. The old address of the live app is
 *  closing, so a link shared from there uses the new one. */
export function siteRoot(moduleUrl) {
  const root = new URL('../', moduleUrl);
  return root.pathname === '/septa-scheduler/' ? 'https://paddleapp.github.io/' : root.href;
}

export function shareUrl(offer, root = siteRoot(import.meta.url)) {
  const d = offer.give.date;
  const page = d >= FIRST_PAGE && d <= LAST_PAGE ? d : 'any';
  return root + 'offer/' + page + '.html?o=' + encodeURIComponent(offer.id);
}

/** The run's own link, or null when its page is missing or says something
 *  else than this offer (a paddle corrected since the offer was posted). */
export async function runShareUrl(offer, root = siteRoot(import.meta.url)) {
  const line = runLine(offer.give);
  if (!line || !offer.give.dayType) return null;
  try {
    const { slug } = await slugFor(offer.depotKey, offer.give.date);
    if (!slug) return null;
    const page = 'offer/' + runPage(slug, offer.give);
    const res = await fetch(new URL('../' + page, import.meta.url));
    return res.ok && (await res.text()).includes('content="' + line + '."') ? root + page + '?o=' + encodeURIComponent(offer.id) : null;
  } catch (_) { return null; }
}

export const facebookUrl = link => 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(link);

/** What "Copy the words" copies. */
export function shareWords(offer, link) {
  const line = runLine(offer.give);
  return (line ? line + ', ' + monthDay(offer.give.date) + '.' + (offer.depotLabel ? ' ' + offer.depotLabel + '.' : '')
    : shareLine(offer.give.date)) + ' Check details here: ' + link;
}
