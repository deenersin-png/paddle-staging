// ==========================================================================
// Voice questions: the round mic button on Paddles and My Run. Tap it, ask
// "Run 411 Callowhill, what time is it pulling out?", and the answer shows in
// large text and is read out loud. The user's own words are never shown or
// kept. The answers come from pa-voice-core.js (the app's paddle data only).
//
// Listening is the browser's own speech recognition, reading out its speech
// synthesis: no server, no key. Without recognition, or when the mic hears
// nothing, a text box takes the same question.
//
// A link opens with its answer: ?run=411&ask=pullout (pullin, finish, route,
// block; also &depot=Callowhill Bus, &day=saturday, or ask=<whole sentence>),
// for an iPhone Shortcut.
//
// iPhone notes (Dec 2026):
//  - iOS 27 can start listening and hear nothing, mostly after the first
//    question (bugs.webkit.org 321436). What helps, by the reports there: a
//    short spoken line first ("Go ahead") and listening right when it ends,
//    never cutting a session off. HEAR_MS catches the rest.
//  - A page may not speak before it is touched, so an answer opened by a link
//    can stay silent: the button then says "Hear it".
// ==========================================================================
import { parseQuestion, merge, answer, questionFromUrl } from './pa-voice-core.js';

const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = window.speechSynthesis || null;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const HEAR_MS = 9000;       // nothing heard for this long: offer the text box
const PAUSE_MS = 1600;      // quiet this long after some words: the question is over
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"/></svg>';
const EXAMPLE = 'Run 411, what time does it pull out?';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let panel = null, pending = null, turn = 0, lastSay = '', direct = !IOS;
const $ = c => panel.querySelector('.' + c);

/** The depot picked in the app, and the pick when the page shows another one. */
function context() {
  const D = document.documentElement.dataset, other = D.paPickOld === '1' || D.paPickOld === 'new';
  const pick = document.getElementById('season-select'), depot = document.getElementById('district-select');
  let label = '';
  try { label = localStorage.getItem('bt_depot') || ''; } catch (_) {}
  if (other && pick && pick.value) return { season: pick.value, depot: depot && depot.selectedOptions[0] ? depot.selectedOptions[0].textContent : label };
  return { depot: label };
}

// ---- reading out loud -----------------------------------------------------

let voiceNow = null;        // kept: browsers drop a line whose object is gone
function speak(text, done) {
  let over = false;
  const end = () => { if (!over) { over = true; if (done) done(); } };
  if (!synth || !window.SpeechSynthesisUtterance) { end(); return; }
  if (synth.speaking || synth.pending) synth.cancel();
  const u = voiceNow = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.onend = u.onerror = end;
  u.onstart = () => { u.started = true; };
  synth.speak(u);
  return u;
}
const hush = () => { if (synth) synth.cancel(); };

/** Read the answer; if the browser won't (page not touched yet), say so on the button. */
function readOut(text) {
  lastSay = text;
  const my = turn, u = speak(text), b = panel.querySelector('[data-pav="hear"]');
  if (!u) { if (b) b.hidden = true; return; }
  setTimeout(() => { if (my === turn && b && !u.started) { b.textContent = 'Hear it'; b.classList.add('go'); } }, 1200);
}

// ---- listening ------------------------------------------------------------

let rec = null;
function stopListening() {
  const r = rec; rec = null;
  if (panel) panel.classList.remove('hearing');
  if (r) try { r.stop(); } catch (_) {}
}

function listen() {
  if (!Rec) { typeInstead('Voice isn’t available in this browser. Type your question.'); return; }
  stopListening(); hush();
  const my = ++turn;
  show(`<div class="pav-say">${pending ? esc(pending.say) : 'Ask about a run'}</div>${pending ? '' : `<div class="pav-eg">For example: “${EXAMPLE}”</div>`}`, 'Get ready…');
  if (direct) return hear(my, false);
  // The line is spoken in the tap itself, which also lets the answer speak later.
  let begun = false;
  const go = () => { if (!begun && my === turn) { begun = true; hear(my, true); } };
  speak('Go ahead.', go);
  setTimeout(go, 2500);
}

function hear(my, primed) {
  let texts = [], done = false, quiet = 0, deaf = 0;
  const r = rec = new Rec();
  r.lang = 'en-US'; r.continuous = false; r.interimResults = true; r.maxAlternatives = 3;
  const finish = fail => {
    if (done) return;
    done = true; clearTimeout(quiet); clearTimeout(deaf);
    if (rec === r) stopListening();
    if (my !== turn) return;
    if (texts.length) return heard(texts);
    if (fail === 'denied' && primed) {
      // Some iPhones only open the mic straight from the tap.
      direct = true;
      return show('<div class="pav-say">Tap the mic once more</div>', 'Tap and ask');
    }
    if (fail === 'denied') return typeInstead('The microphone is off for this app. Type your question, or allow the microphone in your phone’s settings.');
    typeInstead('I didn’t hear anything. Tap the mic to try again, or type your question.');
  };
  r.onstart = () => { if (my === turn && !done) { panel.classList.add('hearing'); $('pav-hint').textContent = 'Listening…'; clearTimeout(deaf); deaf = setTimeout(finish, HEAR_MS); } };
  r.onresult = e => {
    // Whole sentence so far, once per alternative the phone offers.
    const n = Math.max(...Array.from(e.results, x => x.length));
    texts = Array.from({ length: n }, (_, a) => Array.from(e.results, x => (x[a] || x[0]).transcript).join(' ')).filter(t => t.trim());
    clearTimeout(deaf); clearTimeout(quiet);
    if (!texts.length) return;
    if (e.results[e.results.length - 1].isFinal) finish(); else quiet = setTimeout(finish, PAUSE_MS);
  };
  r.onerror = e => finish(/not-allowed|service-not-allowed|audio-capture/.test(e.error) ? 'denied' : e.error);
  r.onend = () => finish();
  deaf = setTimeout(finish, 25000);                  // the first time, the phone asks for permission first
  try { r.start(); } catch (_) { finish('denied'); }
}

/** The phone's first reading counts; another one only fills in what that lacks. */
function heard(texts) {
  let p = parseQuestion(texts[0]);
  for (const t of texts.slice(1)) {
    const o = parseQuestion(t);
    if (!p.runs.length) p.runs = o.runs;
    if (!p.asks.length) p.asks = o.asks;
    if (!p.depot) p.depot = o.depot;
    if (!p.day) p.day = o.day;
  }
  ask(p);
}

// ---- the screen -----------------------------------------------------------

function build() {
  panel = document.createElement('div');
  panel.className = 'pav'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Ask about a run');
  panel.innerHTML = `<div class="pav-top"><button type="button" class="pav-x" data-pav="close" aria-label="Close">&times;</button></div>
    <div class="pav-body"><div class="pav-in" aria-live="polite"></div></div>
    <div class="pav-foot">
      <form class="pav-form" hidden><input type="text" aria-label="Your question" placeholder="Run 411 pull out" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button type="submit">Ask</button></form>
      <div class="pav-row"><button type="button" class="pav-mic" data-pav="mic" aria-label="Ask by voice">${MIC}</button></div>
      <div class="pav-hint" aria-live="polite"></div>
      <button type="button" class="pav-type" data-pav="type">Type instead</button>
    </div>`;
  if (!Rec) panel.querySelector('.pav-row').hidden = true;
  document.body.appendChild(panel);
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-pav]');
    if (!b) return;
    const k = b.dataset.pav;
    if (k === 'close') close();
    else if (k === 'mic') listen();
    else if (k === 'type') { ++turn; stopListening(); hush(); showForm(true); $('pav-hint').textContent = Rec ? 'Or tap the mic and ask' : ''; }
    else if (k === 'hear') { b.textContent = 'Hear it again'; b.classList.remove('go'); speak(lastSay); }
    else if (k === 'opt') ask(pending.options[+b.dataset.i].set);
  });
  $('pav-form').addEventListener('submit', e => {
    e.preventDefault();
    const i = $('pav-form').querySelector('input'), t = i.value.trim();
    if (!t) return;
    i.value = ''; i.blur();                       // the words don't stay on the screen
    // A bare number answers "Which run?"; "bus" answers "Which depot?".
    ask(parseQuestion(t));
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) close(); });
}

let backTo = null;
function open() {
  if (!panel) build();
  if (!panel.hidden) return;
  backTo = document.activeElement;
  panel.hidden = false;
  document.body.classList.add('pam-lock');
  showForm(!Rec);
}
function close() {
  ++turn; pending = null;
  stopListening(); hush();
  panel.hidden = true;
  document.body.classList.remove('pam-lock');
  // A link's question is done: a refresh should not ask it again.
  const u = new URL(location.href);
  if (u.searchParams.has('ask')) { ['ask', 'run', 'depot', 'day'].forEach(k => u.searchParams.delete(k)); history.replaceState(history.state, '', u); }
  if (backTo && backTo.focus) backTo.focus({ preventScroll: true });
}
function showForm(on) {
  $('pav-form').hidden = !on; $('pav-type').hidden = on;
  if (on) $('pav-form').querySelector('input').focus({ preventScroll: true });
}
function show(html, hint) {
  panel.classList.remove('many');
  $('pav-in').innerHTML = html;
  $('pav-body').scrollTop = 0;
  $('pav-hint').textContent = Rec ? hint || 'Tap and ask' : '';
}
function typeInstead(text) {
  show(`<div class="pav-say">${esc(text)}</div><div class="pav-eg">For example: ${EXAMPLE}</div>`);
  showForm(true);
}

/** Answer what was asked, together with an open follow-up. */
async function ask(p) {
  const my = ++turn, asked = merge(pending && pending.asked, p);
  stopListening(); hush();
  show('<div class="pav-eg">Looking it up…</div>');
  const a = await answer(asked, context());
  if (my !== turn) return;
  pending = a.kind === 'question' ? a : null;
  if (a.kind === 'answer') {
    showForm(!Rec);
    show(`<div class="pav-who">Run ${esc(a.run)} · ${esc(a.depot)}</div><div class="pav-when">${esc(a.when)}</div>` +
      a.facts.map(f => `<div class="pav-fact"><div class="pav-label">${esc(f.label)}</div>${f.big.map(big).join('')}${f.note ? `<div class="pav-note">${esc(f.note)}</div>` : ''}</div>`).join('') +
      '<div class="pav-acts"><button type="button" class="pav-act" data-pav="hear">Hear it again</button>' + paddleBtn(a) + '</div>' +
      (a.differs.length ? `<details class="pav-diff"><summary>! Note about this run</summary>${a.differs.map(t => `<p>${esc(t)}</p>`).join('')}</details>` : ''));
    panel.classList.toggle('many', a.facts.reduce((n, f) => n + f.big.length, 0) > 2);
  } else {
    show(`<div class="pav-say">${esc(a.say)}</div>` +
      (a.options && a.options.length ? `<div class="pav-opts">${a.options.map((o, i) => `<button type="button" data-pav="opt" data-i="${i}">${esc(o.label)}</button>`).join('')}</div>` : '') +
      '<div class="pav-acts">' + paddleBtn(a) + '</div>', a.kind === 'question' ? 'Tap and answer' : '');
  }
  readOut(a.say);
}
const paddleBtn = a => a.paddle ? `<a class="pav-act" href="${esc(a.paddle)}">Paddle</a>` : '';
/** "1:20 AM the next day": the time large, the rest small. */
function big(t) {
  const m = t.match(/^(\d{1,2}:\d{2} [AP]M)(.*)$/);
  return m ? `<div class="pav-big">${m[1]}${m[2] ? `<small>${esc(m[2].trim())}</small>` : ''}</div>` : `<div class="pav-big${t.length > 7 ? ' long' : ''}">${esc(t)}</div>`;
}

// ---- start ----------------------------------------------------------------

const fab = document.createElement('button');
fab.type = 'button'; fab.className = 'pav-fab'; fab.setAttribute('aria-label', 'Ask about a run by voice'); fab.innerHTML = MIC;
fab.addEventListener('click', () => {
  open(); pending = null;
  if (Rec) listen(); else typeInstead('Type your question.');
});
const room = document.createElement('div');
room.className = 'pav-room';
document.body.append(room, fab);

const linked = questionFromUrl(location.search);
if (linked) { open(); ask(linked); }
