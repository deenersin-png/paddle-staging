// ==========================================================================
// Paddle App — the link and the words for sharing a swap offer on Facebook.
//
// Facebook does not let an app write the driver's post, and it reads a link's
// preview without running any script. So every day has its own small page,
// offer/<date>.html (made by tools/swap-share-pages.py), whose preview says
// "Looking for a swap on Wed, Dec 30. Check details here." The offer's id
// rides along in ?o=, and the page passes the reader on to swap.html, which
// opens that offer. No name, phone or email is in the link or the preview.
//
// Pure: no Firebase, no DOM. assets/tests/swap-share.test.mjs checks it.
// ==========================================================================

import { dowOf, DAY_SHORT } from './pa-schedule.js';

/** The days that have a page: keep in step with offer/ (the test checks).
 *  Any other day uses offer/any.html, whose preview names no day. */
export const FIRST_PAGE = '2026-12-25';
export const LAST_PAGE = '2027-12-31';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Looking for a swap on Wed, Dec 30." */
export const shareLine = iso => 'Looking for a swap on ' + DAY_SHORT[dowOf(iso)] + ', '
  + MONTHS[Number(iso.slice(5, 7)) - 1] + ' ' + Number(iso.slice(8, 10)) + '.';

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

export const facebookUrl = link => 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(link);

/** What "Copy the words" copies. */
export const shareWords = (offer, link) => shareLine(offer.give.date) + ' Check details here: ' + link;
