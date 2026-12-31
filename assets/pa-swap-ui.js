// ==========================================================================
// Paddle App — swap lines, pop-ups and small form pieces.
//
// Shared by the public board (swap.html) and the SWAP tab (pa-swap-tab.js),
// so an offer looks the same everywhere: one plain line (offerRow: day, date,
// run, hours), and a tap opens the rest in a pop-up (sheet). DOM only; no
// Firebase.
// ==========================================================================

import { slugFor, getRun, paddleLinkFor, printPaddleUrl } from './pa-schedule.js';
import * as W from './pa-swap.js';
import { shareUrl, runShareUrl, shareWords, facebookUrl } from './pa-swap-share.js';

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

export function button(cls, text, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

/** A labelled input in the account form style. */
export function field(parent, label, attrs = {}) {
  const wrap = el('div', 'pa-field');
  wrap.appendChild(el('label', 'pa-label', label));
  const i = el(attrs.tag === 'select' ? 'select' : 'input', attrs.tag === 'select' ? 'pa-select' : 'pa-input');
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'tag' || k === 'options') return;
    if (k === 'value') i.value = v; else i.setAttribute(k, v);
  });
  (attrs.options || []).forEach(([v, t]) => { const o = el('option', null, t); o.value = v; i.appendChild(o); });
  if (attrs.tag === 'select' && attrs.value != null) i.value = attrs.value;
  wrap.appendChild(i);
  parent.appendChild(wrap);
  return i;
}

// The offered run as the paddle has it, for its
// PADDLE link: { run, url } or null. One lookup per run.
const runCache = new Map();
function paddleRun(offer) {
  const g = offer.give || {};
  if (!offer.depotKey || !g.date || !g.runNo || !g.dayType) return Promise.resolve(null);
  const k = offer.depotKey + '|' + g.date + '|' + g.dayType + '|' + g.runNo;
  if (!runCache.has(k)) {
    const p = slugFor(offer.depotKey, g.date).then(async ({ slug }) => {
      if (!slug) return null;
      const [run, url] = await Promise.all([getRun(slug, g.dayType, g.runNo, g.date), paddleLinkFor(slug, g.dayType, g.runNo).catch(() => '')]);
      return run ? { run, url } : null;
    });
    p.catch(() => runCache.delete(k));
    runCache.set(k, p);
  }
  return runCache.get(k).catch(() => null);
}

// ---- the board: one line per offer, the rest in a pop-up --------------------

/** One offer as one line. `tag` is a short word such as YOURS; `status`
 *  ({ text, color }) says under the hours where it stands. */
export function offerRow(offer, onOpen, tag, status) {
  const g = offer.give || {};
  const b = button('sw-line', null, onOpen);
  b.dataset.offer = offer.id || '';
  const day = el('span', 'd');
  day.append(el('b', null, W.shortDay(g.date)), el('span', null, W.fmtDay(g.date).slice(4)));
  const run = el('span', 'r');
  run.append(el('b', null, 'Run ' + g.runNo), el('span', null, W.hoursText(g)));
  if (status) run.appendChild(el('span', 'st ' + (status.color || ''), status.text));
  b.append(day, run);
  if (tag) b.appendChild(el('span', 'tag', tag));
  const go = el('span', 'go', '›'); go.setAttribute('aria-hidden', 'true');
  b.appendChild(go);
  return b;
}

/** A pop-up: from the bottom on a phone, centered on a computer. Closes on ✕,
 *  Esc, or a tap outside, then calls onClose. Returns { body, close() }. */
export function sheet(title, onClose) {
  const d = el('dialog', 'sw-sheet');
  const head = el('div', 'sw-sheet-h');
  const h = el('h2', null, title);
  const x = button('sw-sheet-x', '✕', () => d.close());
  x.setAttribute('aria-label', 'Close');
  head.append(h, x);
  const body = el('div', 'sw-sheet-b');
  d.append(head, body);
  d.setAttribute('aria-label', title);
  // Only the backdrop is the dialog itself; everything inside is a child.
  d.addEventListener('mousedown', e => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => { d.remove(); if (onClose) onClose(); });
  document.body.appendChild(d);
  d.showModal();
  return { body, close: () => d.close() };
}

export const sheetTitle = offer => W.longDay(offer.give.date) + ' ' + W.fmtDay(offer.give.date).slice(4) + ' · Run ' + offer.give.runNo;

/** The colored answer at the top of the pop-up; `lines` say why. */
export function verdict(color, title, lines = []) {
  const v = el('div', 'sw-verdict ' + color);
  v.appendChild(el('b', null, title));
  lines.forEach(t => v.appendChild(el('p', null, t)));
  return v;
}

/** One side of the swap: a label, the day, the run and its hours. */
export function runBox(label, card, offer) {
  const n = el('div', 'sw-side');
  n.appendChild(el('span', 'k', label));
  n.appendChild(el('b', null, W.longDay(card.date) + ' ' + W.fmtDay(card.date).slice(4)));
  n.appendChild(el('span', null, 'Run ' + card.runNo + (card.routeLabel ? ' · Route ' + card.routeLabel : '')));
  n.appendChild(el('span', null, W.hoursText(card)));
  if (card.payHours) n.appendChild(el('span', null, 'Pays ' + card.payHours.toFixed(2) + ' h'));
  // The two buttons every run card has: the run number (the printed paddle)
  // and PADDLE (SEPTA's).
  if (offer) paddleRun(offer).then(x => {
    if (!x) return;
    const g = offer.give, row = el('div', 'sw-paddle');
    const add = (cls, text, href) => { const a = el('a', cls, text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; row.appendChild(a); };
    add('', 'Run ' + g.runNo, printPaddleUrl(offer.depotKey, g.runNo, g.dayType, g.date));
    if (x.url) add('', 'PADDLE', x.url);
    n.appendChild(row);
  });
  return n;
}

/** What the poster asked for: days, hours, routes, and their note. */
export function wantsBox(offer, label) {
  const n = el('div', 'sw-side');
  n.appendChild(el('span', 'k', label || (offer.posterName || 'The poster') + ' wants'));
  const days = (offer.wants || []).filter(w => w.type === 'day').map(w => w.date).sort();
  n.appendChild(el('b', null, days.length
    ? 'To work ' + days.map(d => W.longDay(d) + ' ' + W.fmtDay(d).slice(4)).join(' or ') + ' instead'
    : W.describeWants(offer)));
  W.describePrefs(offer.prefs).forEach(t => n.appendChild(el('span', null, t)));
  if (offer.prefs && offer.prefs.note) n.appendChild(el('span', 'sw-note', '“' + offer.prefs.note + '”'));
  return n;
}

/** Share an offer: Facebook, opened with its link, and the words to paste. */
export function shareBox(offer) {
  let words;
  const track = method => { try { window.gtag('event', 'share', { method, content_type: 'swap_offer' }); } catch (_) {} };
  const box = el('div', 'sw-share');
  const fb = el('a', 'pa-submit', 'Share on Facebook');
  fb.target = '_blank'; fb.rel = 'noopener';
  fb.addEventListener('click', () => track('facebook'));
  const text = el('p', 'sw-words');
  const use = link => { words = shareWords(offer, link); text.textContent = words; fb.href = facebookUrl(link); };
  use(shareUrl(offer));
  runShareUrl(offer).then(link => { if (link) use(link); });
  const copy = button('pa-ghost', 'Copy the words', async () => {
    try { await navigator.clipboard.writeText(words); copy.textContent = 'Copied. Paste it in your post'; track('copy_words'); }
    catch (_) { getSelection().selectAllChildren(text); copy.textContent = 'Press and hold the words to copy'; }
  });
  box.append(el('p', null, 'Facebook opens with your run, its hours and pay. Choose your page or a group, then tap Post.'), fb,
    el('p', null, 'Want words in your post too? Copy these and paste them.'), text, copy,
    el('p', 'hint', 'The link does not show your name, phone or email.'));
  return box;
}

/** Contact buttons: call, text, email. */
export function contactLine(c) {
  const box = el('div', 'sw-contact');
  if (!c || (!c.phone && !c.email)) { box.textContent = 'No contact left yet.'; return box; }
  const link = (label, href, value) => { const a = el('a', null, label); a.append(el('small', null, value)); a.href = href; box.appendChild(a); };
  const num = (c.phone || '').replace(/[^\d+]/g, '');
  if (num) { link('Call', 'tel:' + num, c.phone); link('Text', 'sms:' + num, c.phone); }
  else if (c.phone) box.appendChild(el('span', null, c.phone));
  if (c.email) link('Email', 'mailto:' + c.email, c.email);
  return box;
}

/** Inline phone / email entry; returns { node, value() }. */
export function contactFields(parent, initial, label) {
  const p = el('div', 'sw-panel');
  p.appendChild(el('span', 'k', label || 'How should they reach you?'));
  const row = el('div', 'sw-row');
  const phone = field(row, 'Phone', { type: 'tel', autocomplete: 'tel', maxlength: '30', value: initial.phone || '' });
  const email = field(row, 'Email', { type: 'email', autocomplete: 'email', maxlength: '120', value: initial.email || '' });
  p.appendChild(row);
  p.appendChild(el('div', 'hint', 'Shared only with the one person matched with you.'));
  parent.appendChild(p);
  return { node: p, value: () => ({ phone: phone.value.trim(), email: email.value.trim() }) };
}
