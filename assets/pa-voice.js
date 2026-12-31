// ==========================================================================
// Voice questions: the round mic button on Paddles and My Run. Tap it, ask
// "Run 411 Callowhill, what time is it pulling out?", and the answer shows in
// large text and is read out loud. "Run 411" alone tells everything about the run,
// "Bus 3160" where that bus is and its run. The user's own words are never shown or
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
//    short spoken line first ("Go ahead"), listening just after it, and never
//    cutting a session off or talking into it. So the answer SHOWS at once but is
//    SPOKEN only after the phone has closed the mic. That did not help on deen's
//    iPhone: the first question works, the next is not heard, whatever a page
//    does (WebKit fixed it in Dec 2026, pull 84786; wait for the iOS update). So
//    there the mic button opens the text box, and the keyboard's own mic (not
//    affected) takes the question: askByKeyboard(). A phone that does hear a
//    second question keeps the normal mic: micWorksAgain().
//  - While the mic is open, sound goes to the quiet earpiece, and the silent
//    switch mutes a page's voice. The audio session "playback" (as for music)
//    uses the speaker. It blocks the mic, so it is on only while answering. It is
//    said to mute the voice on some iPhones: "No sound?" goes to the next of
//    WAYS and the phone remembers it.
//  - A page may not speak before it is touched, so an answer opened by a link
//    can stay silent: the button then says "Hear it".
// ==========================================================================
import { parseQuestion, merge, answer, questionFromUrl } from './pa-voice-core.js';

const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = window.speechSynthesis || null;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const HEAR_AGAIN_MS = 5000; // the same for a second question on an iPhone, which may be deaf
const HEAR_MS = 9000;       // nothing heard for this long: offer the text box
const PAUSE_MS = 1800;      // quiet this long after some words: the question is over
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"/></svg>';
const EXAMPLES = '<div class="pav-eg">For example:<br>“Run 411”<br>“Run 411, what time does it pull out?”<br>“Bus 3160”</div>';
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

const WAYS = ['playback', 'auto', 'transient'];        // navigator.audioSession types for the answer
const WAY_KEY = 'pa_voice_sound';
let way = 0;
try { way = Math.max(0, WAYS.indexOf(localStorage.getItem(WAY_KEY))); } catch (_) {}
function audio(type) {
  try { if (IOS && navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch (_) {}
}
const wait = ms => new Promise(r => setTimeout(r, ms));

let voiceNow = null;        // kept: browsers drop a line whose object is gone
function speak(text, done) {
  let over = false;
  const end = () => { if (!over) { over = true; if (done) done(); } };
  if (!synth || !window.SpeechSynthesisUtterance) { end(); return; }
  if (synth.speaking || synth.pending) synth.cancel();
  if (synth.paused) synth.resume();
  const u = voiceNow = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US'; u.volume = 1;
  u.onend = u.onerror = end;
  u.onstart = () => { u.started = true; };
  synth.speak(u);
  return u;
}
const hush = () => { if (synth) synth.cancel(); };

/** Read the answer; if the browser won't (page not touched yet), say so on the button. */
function readOut(text) {
  lastSay = text;
  if ($('pav-mute')) $('pav-mute').hidden = false;
  const my = turn, b = panel.querySelector('[data-pav="hear"]');
  if (!synth) { if (b) b.hidden = true; return; }
  micClosed().then(async () => {
    for (const again of [false, true]) {
      if (my !== turn) return;
      const u = sayAnswer();
      await wait(1500);
      if (u.started) return;
      if (!again && my === turn) { synth.cancel(); await wait(200); }        // iPhones can get stuck: once more
    }
    if (my === turn && b) { b.textContent = 'Hear it'; b.classList.add('go'); }
  });
}
/** Speak the answer over the speaker; the audio session goes back after it. */
function sayAnswer() {
  audio(WAYS[way]);
  const u = speak(lastSay, () => { if (voiceNow === u) audio('auto'); });
  return u;
}

// ---- the iPhone mic that hears only once ------------------------------------

const USED_KEY = 'pa_voice_used', AGAIN_KEY = 'pa_voice_again';
const REST_MS = 3 * 60000;                           // left alone this long, the mic mostly hears again
const getKey = (st, k) => { try { return window[st].getItem(k) || ''; } catch (_) { return ''; } };
const setKey = (st, k, v) => { try { window[st].setItem(k, v); } catch (_) {} };
/** The mic was used in this tab a moment ago (a reload does not repair it, so sessionStorage). */
const usedLately = () => IOS && Date.now() - (+getKey('sessionStorage', USED_KEY) || 0) < REST_MS;
/** Was a second question ever heard here? Kept per browser version: an update asks anew. */
const again = () => { const [ua, v] = getKey('localStorage', AGAIN_KEY).split('\n'); return ua === navigator.userAgent ? v : ''; };
const setAgain = v => setKey('localStorage', AGAIN_KEY, navigator.userAgent + '\n' + v);
const micWorksAgain = () => !usedLately() || again() === 'yes' || (!again() && !/Version\/27\.[0-3]\b/.test(navigator.userAgent));

/** The text box with the keyboard up; its mic key takes the question. Called in
 *  the tap itself, or the iPhone does not open the keyboard. */
function askByKeyboard() {
  ++turn; stopListening(); hush(); audio('auto');
  // Something spoken in a tap lets the answer speak later.
  if (synth && !(voiceNow && voiceNow.started)) { const u = speak(' '); if (u) u.volume = 0; }
  show(`${pending ? `<div class="pav-say">${esc(pending.say)}</div>` : ''}<div class="pav-kb">Tap the ${MIC} on your keyboard and ask</div><div class="pav-eg">It is at the bottom right of the keyboard. Pause when you’re done, and the answer comes by itself.</div>${pending ? opts(pending) : ''}`);
  showForm(true);
  panel.classList.add('kb');
}

// ---- listening ------------------------------------------------------------

let rec = null;
let micOpen = null;         // resolves when the phone has really closed the mic
/** Wait for the running session to end by itself; stop it only if it hangs. */
async function micClosed() {
  if (!micOpen) return;
  const m = micOpen;
  await Promise.race([m.done, wait(4000)]);
  if (micOpen === m) { try { m.r.stop(); } catch (_) {} await Promise.race([m.done, wait(800)]); micOpen = null; }
  if (IOS) await wait(500);                          // the sound comes back to the speaker
}
function stopListening() {
  rec = null;                                        // its words no longer count; it ends by itself
  if (panel) panel.classList.remove('hearing');
}

function listen() {
  if (!Rec) { typeInstead('Voice isn’t available in this browser. Type your question.'); return; }
  if (!micWorksAgain()) return askByKeyboard();
  stopListening();
  const my = ++turn, talking = !!synth && (synth.speaking || synth.pending);
  hush(); audio('auto');
  show(`<div class="pav-say">${pending ? esc(pending.say) : 'Ask about a run or a bus'}</div>${pending ? '' : EXAMPLES}`, 'Get ready…');
  if (direct) { if (micOpen) micClosed().then(() => { if (my === turn) hear(my, false); }); else hear(my, false); return; }
  // The line is spoken in the tap itself, which also lets the answer speak later.
  let begun = false;
  const go = async () => {
    if (begun) return;
    begun = true;
    await wait(300); await micClosed();
    if (my === turn) hear(my, true);
  };
  const cue = () => { if (my === turn) { speak('Go ahead.', go); setTimeout(go, 2500); } };
  if (talking) setTimeout(cue, 150); else cue();     // right after cutting off a line, iPhones drop the next one
}

function hear(my, primed) {
  let texts = [], done = false, quiet = 0, deaf = 0;
  const second = usedLately();
  const r = rec = new Rec();
  let closed; const mine = micOpen = { r, done: new Promise(ok => { closed = ok; }) };
  r.lang = 'en-US'; r.continuous = false; r.interimResults = true; r.maxAlternatives = 3;
  const finish = fail => {
    if (done) return;
    done = true; clearTimeout(quiet); clearTimeout(deaf);
    if (rec === r) stopListening();
    if (my !== turn) return;
    if (IOS && fail !== 'denied') setKey('sessionStorage', USED_KEY, Date.now());
    if (second && fail !== 'denied') setAgain(texts.length ? 'yes' : 'no');
    if (texts.length) return heard(texts);
    if (fail === 'denied' && primed) {
      // Some iPhones only open the mic straight from the tap.
      direct = true;
      return show('<div class="pav-say">Tap the mic once more</div>', 'Tap and ask');
    }
    if (fail === 'denied') return typeInstead('The microphone is off for this app. Type your question, or allow the microphone in your phone’s settings.');
    if (IOS) return show('<div class="pav-say">I didn’t hear anything</div><div class="pav-acts"><button type="button" class="pav-act go" data-pav="kb">Ask with the keyboard mic</button></div>');
    typeInstead('I didn’t hear anything. Tap the mic to try again, or type your question.');
  };
  r.onstart = () => { if (my === turn && !done) { panel.classList.add('hearing'); $('pav-hint').textContent = 'Listening…'; clearTimeout(deaf); deaf = setTimeout(finish, second ? HEAR_AGAIN_MS : HEAR_MS); } };
  r.onresult = e => {
    // Whole sentence so far, once per alternative the phone offers.
    const n = Math.max(...Array.from(e.results, x => x.length));
    texts = Array.from({ length: n }, (_, a) => Array.from(e.results, x => (x[a] || x[0]).transcript).join(' ')).filter(t => t.trim());
    clearTimeout(deaf); clearTimeout(quiet);
    if (!texts.length) return;
    if (e.results[e.results.length - 1].isFinal) finish(); else quiet = setTimeout(finish, PAUSE_MS);
  };
  r.onerror = e => finish(/not-allowed|service-not-allowed|audio-capture/.test(e.error) ? 'denied' : e.error);
  r.onend = () => { closed(); if (micOpen === mine) micOpen = null; finish(); };
  deaf = setTimeout(finish, second ? 8000 : 25000);                  // the first time, the phone asks for permission first
  try { r.start(); } catch (_) { closed(); if (micOpen === mine) micOpen = null; finish('denied'); }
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
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Ask about a run or a bus');
  panel.innerHTML = `<div class="pav-top"><button type="button" class="pav-x" data-pav="close" aria-label="Close">&times;</button></div>
    <div class="pav-body"><div class="pav-in" aria-live="polite"></div></div>
    <div class="pav-foot">
      <form class="pav-form" hidden><input type="text" aria-label="Your question" placeholder="Run 411 or bus 3160" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button type="submit">Ask</button></form>
      <div class="pav-row"><button type="button" class="pav-mic" data-pav="mic" aria-label="Ask by voice">${MIC}</button></div>
      <div class="pav-hint" aria-live="polite"></div>
      <button type="button" class="pav-type" data-pav="type">Type instead</button>${IOS ? '<button type="button" class="pav-type pav-mute" data-pav="mute" hidden>No sound?</button>' : ''}
    </div>`;
  if (!Rec) panel.querySelector('.pav-row').hidden = true;
  document.body.appendChild(panel);
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-pav]');
    if (!b) return;
    const k = b.dataset.pav;
    if (k === 'close') close();
    else if (k === 'mic') listen();
    else if (k === 'kb') askByKeyboard();
    else if (k === 'type') { ++turn; stopListening(); hush(); showForm(true); $('pav-hint').textContent = Rec ? 'Or tap the mic and ask' : ''; }
    else if (k === 'hear') { b.textContent = 'Hear it again'; b.classList.remove('go'); sayAnswer(); }
    else if (k === 'mute') {
      way = (way + 1) % WAYS.length;
      try { localStorage.setItem(WAY_KEY, WAYS[way]); } catch (_) {}
      hush(); audio('auto');
      $('pav-hint').textContent = 'Trying sound ' + (way + 1) + ' of ' + WAYS.length + '. Turn the volume up and the silent switch off, too.';
      setTimeout(sayAnswer, 300);
    }
    else if (k === 'opt') ask(pending.options[+b.dataset.i].set);
  });
  // Dictated words come in pieces, typed ones letter by letter. After dictation
  // the question goes off by itself, once it names a run or a bus.
  const box = $('pav-form').querySelector('input');
  let had = 0, pause = 0;
  box.addEventListener('input', () => {
    clearTimeout(pause);
    const more = box.value.length - had;
    had = box.value.length;
    if (more < 2) return;
    pause = setTimeout(() => {
      const p = parseQuestion(box.value);
      if (!$('pav-form').hidden && (p.runs.length || p.bus || pending)) $('pav-form').requestSubmit();
    }, PAUSE_MS);
  });
  $('pav-form').addEventListener('submit', e => {
    e.preventDefault();
    const i = $('pav-form').querySelector('input'), t = i.value.trim();
    if (!t) return;
    clearTimeout(pause); had = 0;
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
  stopListening(); hush(); audio('auto');
  panel.hidden = true;
  document.body.classList.remove('pam-lock');
  // A link's question is done: a refresh should not ask it again.
  const u = new URL(location.href);
  if (questionFromUrl(u.search)) { ['ask', 'run', 'bus', 'depot', 'day'].forEach(k => u.searchParams.delete(k)); history.replaceState(history.state, '', u); }
  if (backTo && backTo.focus) backTo.focus({ preventScroll: true });
}
function showForm(on) {
  $('pav-form').hidden = !on; $('pav-type').hidden = on;
  panel.classList.toggle('typing', on); panel.classList.remove('kb');
  $('pav-form').querySelector('input').value = '';
  if (on) $('pav-form').querySelector('input').focus({ preventScroll: true });
}
function show(html, hint) {
  panel.classList.remove('many');
  $('pav-in').innerHTML = html;
  $('pav-body').scrollTop = 0;
  $('pav-hint').textContent = Rec ? hint || 'Tap and ask' : '';
}
function typeInstead(text) {
  show(`<div class="pav-say">${esc(text)}</div>${EXAMPLES}`);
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
    show((a.bus ? busHtml(a) : '') + (a.run ? `<div class="pav-who">Run ${esc(a.run)} · ${esc(a.depot)}</div><div class="pav-when">${esc(a.when)}</div>` : '') +
      a.facts.map(f => `<div class="pav-fact"><div class="pav-label">${esc(f.label)}</div>${f.big.map(big).join('')}${f.note ? `<div class="pav-note">${esc(f.note)}</div>` : ''}</div>`).join('') +
      (a.all ? wholeHtml(a.all) : '') + (a.note ? `<div class="pav-eg">${esc(a.note)}</div>` : '') + acts(a) +
      (a.differs.length ? `<details class="pav-diff"><summary>! Note about this run</summary>${a.differs.map(t => `<p>${esc(t)}</p>`).join('')}</details>` : ''));
    panel.classList.toggle('many', a.facts.reduce((n, f) => n + f.big.length, 0) > 2);
  } else {
    showForm(!Rec);
    show(`<div class="pav-say">${esc(a.say)}</div>${a.note ? `<div class="pav-eg">${esc(a.note)}</div>` : ''}` +
      opts(a) +
      acts(a), a.kind === 'question' ? 'Tap and answer' : '');
  }
  readOut(a.aloud || a.say);
}
const opts = a => a.options && a.options.length ? `<div class="pav-opts">${a.options.map((o, i) => `<button type="button" data-pav="opt" data-i="${i}">${esc(o.label)}</button>`).join('')}</div>` : '';
const acts = a => '<div class="pav-acts"><button type="button" class="pav-act" data-pav="hear">Hear it again</button>' + paddleBtn(a) + '</div>';
/** The live bus: number, route, block, how late. */
const busHtml = a => `<div class="pav-who">Bus ${esc(a.bus)} · <span class="pav-on">Online</span></div>
  <div class="pav-pair"><div><span>Route</span>${esc(a.online.route)}</div><div><span>Block</span>${esc(a.online.block)}</div></div>
  <div class="pav-when">${esc(a.online.late.charAt(0).toUpperCase() + a.online.late.slice(1))}${a.online.to ? ' · to ' + esc(a.online.to) : ''}</div>${a.run ? '<hr>' : ''}`;
/** Everything about a run: start, finish, pay, then a line per piece. */
const wholeHtml = w => `<div class="pav-pair"><div><span>Start</span>${small(w.start)}</div><div><span>Finish</span>${small(w.finish)}</div></div>
  <div class="pav-when">${[w.pay ? 'Pay ' + w.pay + ' hours' : '', w.swing ? 'Swing ' + w.swing : ''].filter(Boolean).map(esc).join(' · ')}</div>
  <div class="pav-rows">${w.rows.map(r => `<div class="pav-piece"><b>Route ${esc(r.route)} · Block ${esc(r.block)}</b>
    <div><span>${esc(r.from)}</span>${small(r.s)}</div><div><span>${esc(r.to)}</span>${small(r.e)}</div></div>`).join('')}</div>`;
const small = t => esc(t || '—').replace(/ (the next day|the evening before)$/, '<small>$1</small>');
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
