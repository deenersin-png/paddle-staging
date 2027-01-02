// ==========================================================================
// Voice questions: the round mic button on Paddles and My Run. Tap it, ask
// "Run 411 Callowhill, what time is it pulling out?", and the answer shows in
// large text and is read out loud. "Run 411" alone tells everything about the run,
// "Bus 3160" where that bus is and its run, "Block 9510" its runs and bus. The user's own words are never shown or
// kept. The answers come from pa-voice-core.js (the app's paddle data only).
//
// The answer is read out with the app's own recorded American voice (pa-say.js;
// deen, Jan 2027); the phone's voice (a woman's) only when the recordings can't be loaded at all.
// Listening is the browser's own speech recognition: no server, no key. iPhones use the app's own listener instead
// (pa-ear.js): the first tap on the mic gets it in the background, without a
// word about it (deen), and it goes on over page changes. Meanwhile, or without a mic,
// a number box with Run, Bus and Block takes the question. It opens the phone's
// number pad, never the letters (deen).
//
// A link opens with its answer: ?run=411&ask=pullout (pullin, finish, route,
// block; also &depot=Callowhill Bus, &day=saturday, or ask=<whole sentence>),
// for an iPhone Shortcut.
//
// iPhone notes (Dec 2026):
//  - Apple's recognition for web pages hears only the first question in iOS 27
//    (bugs.webkit.org 321436; WebKit pull 84786 fixes it in a later iOS). Three
//    workarounds failed on deen's iPhone: a spoken line first, the keyboard's
//    dictation (deen does not want it), rebuilding the mic. Hence pa-ear.js.
//  - The answer SHOWS at once but is SPOKEN only after the mic has closed.
//  - The iPhone asks for the microphone once per page, and again after 10 minutes.
//  - While the mic is open, sound goes to the quiet earpiece, and the silent
//    switch mutes a page's voice. The audio session "playback" (as for music)
//    uses the speaker. It blocks the mic, so it is on only while answering. It is
//    said to mute the voice on some iPhones: "No sound?" goes to the next of
//    WAYS and the phone remembers it.
//  - A page may not speak before it is touched, so an answer opened by a link
//    can stay silent: the button then says "Hear it".
// ==========================================================================
import { parseQuestion, merge, answer, questionFromUrl, depotNumbers, kindsOf, followUp } from './pa-voice-core.js';
import * as ear from './pa-ear.js';
import { sound, ready as warm } from './pa-say.js';

const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = window.speechSynthesis || null;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const HEAR_MS = 9000;       // nothing heard for this long: offer the text box
const PAUSE_MS = 1800;      // quiet this long after some words: the question is over
const canHear = IOS ? ear.supported : !!Rec;
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"/></svg>';
const EXAMPLES = '<div class="pav-eg">For example:<br>“Run 411”<br>“Run 411, what time does it pull out?”<br>“Bus 3160”<br>“Block 9510”</div>';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let panel = null, pending = null, turn = 0, lastSay = '';
const $ = c => panel.querySelector('.' + c);

// A depot named in a question stays for the next ones (deen), until another is named, the app's
// own depot is changed or the app is closed. The app's depot itself is not touched.
const STICK_KEY = 'pa_voice_depot';
function stick(label) {
  const c = appContext();
  try { sessionStorage.setItem(STICK_KEY, JSON.stringify({ label, of: [c.depot, c.season || ''] })); } catch (_) {}
}
function context() {
  const c = appContext();
  try {
    const s = JSON.parse(sessionStorage.getItem(STICK_KEY));
    if (s && s.label && s.of[0] === c.depot && s.of[1] === (c.season || '')) return { ...c, depot: s.label };
  } catch (_) {}
  return c;
}
/** The depot picked in the app, and the pick when the page shows another one. */
function appContext() {
  const D = document.documentElement.dataset, other = D.paPickOld === '1' || D.paPickOld === 'new';
  const pick = document.getElementById('season-select'), depot = document.getElementById('district-select');
  let label = '';
  try { label = localStorage.getItem('bt_depot') || ''; } catch (_) {}
  if (other && pick && pick.value) return { season: pick.value, depot: depot && depot.selectedOptions[0] ? depot.selectedOptions[0].textContent : label };
  return { depot: label };
}

// ---- reading out loud -----------------------------------------------------

const WAYS = ['playback', 'auto', 'transient'];        // navigator.audioSession types for the answer. The phone's own voice is no choice here: one voice (deen)
const WAY_KEY = 'pa_voice_sound';
let way = 0;
try { way = Math.max(0, WAYS.indexOf(localStorage.getItem(WAY_KEY))); } catch (_) {}
function audio(type) {
  try { if (IOS && navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch (_) {}
}
const wait = ms => new Promise(r => setTimeout(r, ms));

// The app's own voice (pa-say.js) plays as one sound file. Starting a silent load in a tap is
// what lets an iPhone play it later; nothing sounds and the mic is left alone.
const player = new Audio();
player.preload = 'auto';
let canPlay = false, toPlay = { text: null, file: null };
const HUSHED = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQIAAAAAAA==';
function unlock() { if (canPlay) return; canPlay = true; player.src = HUSHED; player.load(); }
/** The text's sound file, or null: then the phone's voice reads it. Made while the mic closes. */
function soundOf(text) {
  if (toPlay.text !== text) { toPlay.file && toPlay.file.then(u => { if (u) setTimeout(() => URL.revokeObjectURL(u), 1000); }); toPlay = { text, file: Promise.race([sound(text), wait(12000)]).then(b => b ? URL.createObjectURL(b) : null).catch(() => null).then(u => { if (!u) toPlay.text = null; return u; }) }; }
  return toPlay.file;
}

// The phone's own voice is only the last resort. Then a woman's, like ours: many phones have a man's as their first.
const WOMEN = /samantha|\bava\b|allison|susan|\bzoe\b|nicky|joelle|noelle|\baria\b|\bjenny\b|michelle|\bzira\b|google us english|female|en-us-x-(sfg|tpf|tpc|iob|iog)/i;
const woman = () => { const all = synth.getVoices().filter(v => /^en[-_]us/i.test(v.lang)); return all.find(v => WOMEN.test(v.name + ' ' + v.voiceURI)) || null; };
if (synth) synth.getVoices();            // the list comes late: asked for once before it is needed
let voiceNow = null, line = null;        // kept: browsers drop a line whose object is gone
function speak(text, done) {
  let over = false;
  const end = () => { if (!over) { over = true; if (done) done(); } };
  if (!synth || !window.SpeechSynthesisUtterance) { end(); return; }
  if (synth.speaking || synth.pending) synth.cancel();
  if (synth.paused) synth.resume();
  const u = line = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US'; u.volume = 1;
  const w = woman(); if (w) u.voice = w;
  u.onend = u.onerror = end;
  synth.speak(u);
  return u;
}
const hush = () => {
  voiceNow = null;
  player.onended = player.onerror = player.onplaying = null;
  // Emptied, not just paused: a loaded player keeps a hold on the iPhone's sound while the mic is open.
  if (player.src) { player.pause(); player.removeAttribute('src'); player.load(); }
  if (synth) synth.cancel();
};

/** Read the answer; if the browser won't (page not touched yet), say so on the button. */
function readOut(text, listenAfter) {
  lastSay = text;
  if ($('pav-mute')) $('pav-mute').hidden = false;
  const my = turn, b = panel.querySelector('[data-pav="hear"]');
  const next = () => { if (listenAfter) listenNext(my); };
  soundOf(text);
  micClosed().then(async () => {
    await soundOf(text);
    for (const again of [false, true]) {
      if (my !== turn) return;
      let ended = false;
      const u = sayAnswer(() => { ended = true; });
      for (let i = 0; i < 15 && !ended; i++) await wait(100);
      if (u.started) {
        if (!listenAfter) return;
        // Some iPhones never tell the end of a line.
        for (let i = 0; i < text.length * 1.5 + 20 && !ended && my === turn; i++) await wait(100);
        await wait(250);
        return next();
      }
      if (!again && my === turn) { hush(); await wait(200); }        // iPhones can get stuck: once more
    }
    if (my === turn && b) { b.textContent = 'Hear it'; b.classList.add('go'); }
    next();
  });
}
/** Speak the answer over the speaker; the audio session goes back after it. */
function sayAnswer(done) {
  hush();
  audio(WAYS[way]);
  const text = lastSay, u = voiceNow = { started: false };
  let over = false;
  const end = () => { if (over) return; over = true; if (voiceNow === u) audio('auto'); if (done) done(); };
  soundOf(text).then(url => {
    if (voiceNow !== u) return;
    if (!url) { const s = speak(text, end); if (s) s.onstart = () => { u.started = true; }; return; }
    player.onplaying = () => { u.started = true; };
    player.onended = player.onerror = end;
    player.src = url;
    player.play().catch(end);
  });
  return u;
}

// ---- the signal to talk -------------------------------------------------------
// Other browsers; the app's own listener plays it itself.
let bell = null;
function bellReady() {                                // in the tap, or it stays silent
  const AC = window.AudioContext || window.webkitAudioContext;
  if (IOS || !AC || /Android/.test(navigator.userAgent)) return;      // Android has its own
  if (!bell) bell = new AC();
  bell.resume().catch(() => {});
}

// ---- listening ------------------------------------------------------------

let rec = null;             // the running session: { stop() }
let micOpen = null;         // resolves when the mic has really closed
async function micClosed() {
  if (!micOpen) return;
  const m = micOpen;
  await Promise.race([m, wait(2000)]);
  if (micOpen === m) micOpen = null;
  if (IOS) await wait(350);                          // the sound comes back to the speaker
}
function stopListening() {
  const r = rec;
  rec = null;
  if (r) r.stop();
  if (panel) { panel.classList.remove('hearing'); panel.style.removeProperty('--lv'); }
}

// A question from the app is followed by listening, without another tap (deen):
// once it has been spoken. Only so many times in a row, then the mic waits for a tap.
const AUTO_MAX = 3;
let autos = 0;
const listenNext = my => { if (my === turn && pending && voice() && autos < AUTO_MAX && !panel.hidden && !document.hidden) { autos++; listen(true); } };

// Google Analytics counts that the mic was used and that it got an answer. Never what was asked.
const count = name => { try { if (typeof window.gtag === 'function') window.gtag('event', name); } catch (_) {} };
let tapped = false;                   // a tap on the mic that is not counted yet
function listen(auto) {
  if (!canHear) { typeInstead('Voice isn’t available in this browser. Type a number.'); return; }
  stopListening();
  const my = ++turn;
  tapped = !auto;
  if (!auto) { autos = 0; bellReady(); unlock(); warm(context().depot).catch(() => {}); }
  hush(); audio('auto');
  if (auto) $('pav-hint').textContent = 'Get ready…';       // the question and its buttons stay
  else show(`<div class="pav-say">${pending ? esc(pending.say) : 'Ask about a run, bus or block'}</div>${pending ? '' : EXAMPLES}`, !IOS ? 'Get ready…' : here ? 'If your iPhone asks, tap Allow' : ' ');
  if (IOS) hearIos(my, auto); else if (micOpen) micClosed().then(() => { if (my === turn) hear(my); }); else hear(my);
}
const listening = () => { if (tapped) { tapped = false; count('voice_search_used'); } showForm(false); if (!pending) panel.querySelector('.pav-say').textContent = 'Listening…'; panel.classList.add('hearing'); $('pav-hint').textContent = 'Listening…'; };

/** Tell the listener the chosen depot's runs and blocks. */
let aimedAt = '';
function aim() {
  const c = context(), k = JSON.stringify(c);
  if (!IOS || k === aimedAt) return;
  aimedAt = k;
  depotNumbers(c).then(n => { if (aimedAt === k) ear.aim(n); }).catch(() => { aimedAt = ''; });
}

/** iPhone: the app's own listener. The first time, setUp() gets it. */
let here = false, again = false, lineOk = false;
if (IOS) ear.isHere().then(v => { here = here || v; if (v) setTimeout(aim, 2500); });   // known before the tap: the mic must open right in it
async function hearIos(my, auto) {
  // A line in the tap itself lets the answer speak later.
  if (!lineOk) { lineOk = true; const u = speak(' '); if (u) u.volume = 0; }        // and the phone's voice, should it be needed
  if (!here) {
    here = await ear.isHere();
    if (my !== turn) return;
    if (!here) return setUp(auto);
  }
  aim();
  ear.load().catch(() => {});                        // it may still be starting: the sound is kept
  let broken = false;
  const s = rec = ear.listen({
    auto,
    onStart: () => { if (my === turn) listening(); },
    onLevel: v => { if (my === turn && panel) panel.style.setProperty('--lv', Math.min(1, v).toFixed(2)); }
  });
  ear.load().catch(() => { broken = true; s.stop(); });
  micOpen = s.done;
  const { text, why, mic } = await s.done;
  if (micOpen === s.done) micOpen = null;
  if (rec === s) { rec = null; stopListening(); }
  if (my !== turn) return;
  if (text) { again = false; return heard([text]); }
  if (broken) { here = false; return typeInstead('The mic didn’t start. Close the app and open it again, or type a number.'); }
  if (why === 'denied') return typeInstead('The microphone is off for this app. Type a number, or allow the microphone in your phone’s settings.');
  if (why === 'silent' && !again) { again = true; audio('play-and-record'); return hearIos(my, auto); }        // a dead mic: open it once more
  again = false;
  missed(/staging/.test(location.pathname) ? 'Mic: ' + why + ' ' + mic : '');      // for deen's tests only
}
/** Nothing understood: ask again, out loud, and listen. After a few times, wait for a tap. */
function missed(note) {
  if (autos >= 2) { autos = 0; $('pav-hint').textContent = pending ? 'Tap and answer' : 'Tap and ask'; return; }
  const q = pending || { kind: 'question', say: 'Which run, bus or block number?', options: [], asked: null };
  pending = q;
  present({ ...q, aloud: 'I didn’t get that. ' + q.say, note });
}

// Getting the listener, in the background: nothing on the screen speaks of it (deen, Jan 2027).
// Until it is here a tap on the mic shows the number box; then the mic is simply there. A
// download that was cut off (another page, no signal) goes on where it stopped.
const WANT_KEY = 'pa_voice_setup';
const RETRY_MS = [3000, 10000, 30000, 60000];
let getting = null, stuck = false, full = false;      // the running download; gave up until the next tap or page; no room on the phone
const voice = () => canHear && !getting && !stuck;
function setUp(auto) {
  try { localStorage.setItem(WANT_KEY, '1'); } catch (_) {}
  const noRoom = full;
  getEar();
  // Not after a question of the app: that stays, to be answered by typing or a button.
  if (!auto) show(`<div class="pav-say">${noRoom ? 'Voice search needs more free space on this phone. Type a number.' : 'Type a run, bus or block number.'}</div>`);
  $('pav-hint').textContent = '';
  showForm(true, false);
}
function getEar() {
  if (getting) return getting;
  stuck = full = false;
  getting = (async () => {
    for (let i = 0; ; i++) {
      try { await ear.download(); here = true; break; } catch (e) {
        console.warn('listener', e);
        if (e.full || i >= RETRY_MS.length) { stuck = true; full = !!e.full; break; }
        await wait(RETRY_MS[i]);
      }
    }
    getting = null;
    micRow();
    if (!here) return;
    try { localStorage.removeItem(WANT_KEY); } catch (_) {}
    aim();
    if (panel && !panel.hidden) {
      ear.load().catch(() => {});
      if (!$('pav-form').hidden && !$('pav-hint').textContent) $('pav-hint').textContent = 'Or tap the mic and ask';
    }
  })();
  micRow();
  return getting;
}
/** The mic is in the panel only when it can hear. */
function micRow() { if (panel) $('pav-row').hidden = !voice(); }

/** Other browsers: their own recognition. */
function hear(my) {
  let texts = [], done = false, quiet = 0, deaf = 0;
  const r = new Rec(), me = rec = { stop: () => { try { r.stop(); } catch (_) {} } };
  let closed; const mine = micOpen = new Promise(ok => { closed = ok; });
  const shut = () => { closed(); if (micOpen === mine) micOpen = null; };
  r.lang = 'en-US'; r.continuous = false; r.interimResults = true; r.maxAlternatives = 3;
  const finish = fail => {
    if (done) return;
    done = true; clearTimeout(quiet); clearTimeout(deaf);
    if (rec === me) stopListening();
    if (my !== turn) return;
    if (texts.length) return heard(texts);
    if (fail === 'denied') return typeInstead('The microphone is off for this app. Type a number, or allow the microphone in your phone’s settings.');
    missed();
  };
  r.onstart = () => { if (my === turn && !done) { listening(); if (bell && bell.state === 'running') ear.notes(bell); clearTimeout(deaf); deaf = setTimeout(finish, HEAR_MS); } };
  r.onresult = e => {
    // Whole sentence so far, once per alternative the phone offers.
    const n = Math.max(...Array.from(e.results, x => x.length));
    texts = Array.from({ length: n }, (_, a) => Array.from(e.results, x => (x[a] || x[0]).transcript).join(' ')).filter(t => t.trim());
    clearTimeout(deaf); clearTimeout(quiet);
    if (!texts.length) return;
    if (e.results[e.results.length - 1].isFinal) finish(); else quiet = setTimeout(finish, PAUSE_MS);
  };
  r.onerror = e => finish(/not-allowed|service-not-allowed|audio-capture/.test(e.error) ? 'denied' : e.error);
  r.onend = () => { shut(); finish(); };
  deaf = setTimeout(finish, 25000);                  // the first time, the browser asks for permission
  try { r.start(); } catch (_) { shut(); finish('denied'); }
}

/** The phone's first reading counts; another one only fills in what that lacks. */
function heard(texts) {
  let p = parseQuestion(texts[0]);
  for (const t of texts.slice(1)) {
    const o = parseQuestion(t);
    if (!p.runs.length && !p.bus && !p.block) { p.runs = o.runs; p.bus = o.bus; p.block = o.block; p.bare = o.bare; }
    if (!p.asks.length) p.asks = o.asks;
    if (!p.depot) p.depot = o.depot;
    if (!p.day) p.day = o.day;
  }
  ask(p, true);
}

// ---- the screen -----------------------------------------------------------

function build() {
  panel = document.createElement('div');
  panel.className = 'pav'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Ask about a run, bus or block');
  panel.innerHTML = `<div class="pav-top"><button type="button" class="pav-x" data-pav="close" aria-label="Close">&times;</button></div>
    <div class="pav-body"><div class="pav-in" aria-live="polite"></div></div>
    <div class="pav-foot">
      <form class="pav-form" hidden><input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" aria-label="Run, bus or block number" placeholder="Number" autocomplete="off">
        <div class="pav-kinds"><button type="button" data-pav="kind" data-k="run" disabled>Run</button><button type="button" data-pav="kind" data-k="bus" disabled>Bus</button><button type="button" data-pav="kind" data-k="block" disabled>Block</button></div></form>
      <div class="pav-row"><button type="button" class="pav-mic" data-pav="mic" aria-label="Ask by voice">${MIC}</button></div>
      <div class="pav-hint" aria-live="polite"></div>
      <button type="button" class="pav-type" data-pav="type">Type a number</button>${IOS ? '<button type="button" class="pav-type pav-mute" data-pav="mute" hidden>No sound?</button>' : ''}
    </div>`;
  micRow();
  document.body.appendChild(panel);
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-pav]');
    if (!b) return;
    const k = b.dataset.pav;
    if (k !== 'close') unlock();
    if (k === 'close') close();
    else if (k === 'mic') listen();
    else if (k === 'kind') typed(b.dataset.k);
    else if (k === 'type') { ++turn; stopListening(); hush(); showForm(true); $('pav-hint').textContent = voice() ? 'Or tap the mic and ask' : ''; }
    else if (k === 'hear') { if (rec) { ++turn; stopListening(); } b.textContent = 'Hear it again'; b.classList.remove('go'); sayAnswer(); }
    else if (k === 'mute') {
      way = (way + 1) % WAYS.length;
      try { localStorage.setItem(WAY_KEY, WAYS[way]); } catch (_) {}
      hush(); audio('auto');
      $('pav-hint').textContent = 'Trying sound ' + (way + 1) + ' of ' + WAYS.length + '. Turn the volume up and the silent switch off, too.';
      setTimeout(() => sayAnswer(), 300);
    }
    else if (k === 'opt') ask(pending.options[+b.dataset.i].set, pending.spoken);
  });
  $('pav-form').addEventListener('submit', e => { e.preventDefault(); typed(''); });
  box().addEventListener('input', () => { const d = box().value.replace(/\D/g, ''); if (d !== box().value) box().value = d; kinds(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) close(); });
}

const box = () => $('pav-form').querySelector('input');
/** Which of Run, Bus and Block the typed number can be: only those can be tapped (deen: not
 *  a block or bus there isn't). Looked up; if that takes long, by its length alone. */
const FITS = { run: /^(?=.*[1-9])\d{1,3}$/, bus: /^\d{3,4}$/, block: /^\d{4}$/ };
const SLOW_MS = 2500, UNKNOWN = 'I don’t recognize this number';
let kindsTurn = 0;
function kinds() {
  const my = ++kindsTurn, n = box().value, hint = $('pav-hint');
  const can = k => panel.querySelectorAll('[data-pav="kind"]').forEach(b => { b.disabled = !k[b.dataset.k]; });
  const byLength = Object.fromEntries(Object.entries(FITS).map(([k, re]) => [k, re.test(n)]));
  if (hint.textContent === UNKNOWN) hint.textContent = voice() ? 'Or tap the mic and ask' : '';
  can({});
  if (!n) return;
  const slow = setTimeout(() => { if (my === kindsTurn) can(byLength); }, SLOW_MS);
  kindsOf(n, context()).catch(() => byLength).then(async k => {
    clearTimeout(slow);
    if (my !== kindsTurn) return;
    can(k);
    if (k.run || k.bus || k.block) return;
    await wait(n.length < 4 ? 900 : 0);                // more digits may come
    if (my === kindsTurn && !$('pav-form').hidden) hint.textContent = UNKNOWN;
  });
}
/** A typed number. Without a kind (the Go key of some phones) the app asks when it is unclear. */
function typed(kind) {
  const n = box().value;
  if (!n) return;
  box().blur();
  ask(parseQuestion((kind + ' ' + n).trim()));
}

let backTo = null;
function open() {
  if (!panel) build();
  if (!panel.hidden) return;
  backTo = document.activeElement;
  panel.hidden = false;
  document.body.classList.add('pam-lock');
  showForm(!voice(), false);
  micRow();
}
function close() {
  ++turn; pending = null;
  stopListening(); hush(); audio('auto');
  panel.hidden = true;
  document.body.classList.remove('pam-lock');
  // A link's question is done: a refresh should not ask it again.
  const u = new URL(location.href);
  if (questionFromUrl(u.search)) { ['ask', 'run', 'bus', 'block', 'depot', 'day'].forEach(k => u.searchParams.delete(k)); history.replaceState(history.state, '', u); }
  if (backTo && backTo.focus) backTo.focus({ preventScroll: true });
}
function showForm(on, focus = on) {
  $('pav-form').hidden = !on; panel.querySelector('[data-pav="type"]').hidden = on;
  panel.classList.toggle('typing', on);
  box().value = ''; kinds();
  if (on) kindsOf('1000', context()).catch(() => {});      // has the numbers ready before the first one is typed
  if (focus) box().focus({ preventScroll: true });
}
function show(html, hint) {
  panel.classList.remove('many');
  $('pav-in').innerHTML = html;
  $('pav-body').scrollTop = 0;
  $('pav-hint').textContent = voice() ? hint || 'Tap and ask' : '';
}
function typeInstead(text) {
  show(`<div class="pav-say">${esc(text)}</div>`);
  showForm(true);
}

/** Answer what was asked, together with an open follow-up. */
let last = null, none = '';            // the last run or block asked about; the run it just said the depot doesn't have
async function ask(p, spoken) {
  // "Yes" to "Did you say run 112?".
  if (p.yes && !p.runs.length && !p.bus && !p.block && pending && pending.options.length === 1) p = pending.options[0].set;
  const my = ++turn, asked = followUp(pending && pending.asked, last, p);
  stopListening(); hush();
  show('<div class="pav-eg">Looking it up…</div>');
  const a = await answer(asked, { ...context(), again: p.depot || p.day ? '' : none });
  if (my !== turn) return;
  none = a.none || '';
  if (a.searched) { stick(a.searched); aim(); }
  if (asked.block) last = asked;
  else if (a.run && a.depot) last = merge(asked, { runs: [a.run], depot: { label: a.depot, kinds: [] } });
  else if (asked.runs.length === 1) last = asked;
  if (a.kind !== 'question') autos = 0;
  pending = a.kind === 'question' ? { ...a, spoken } : null;
  if (spoken && a.kind === 'answer') count('voice_search_answer');
  present(a);
}
/** Show an answer or a question, and say it. */
function present(a) {
  if (a.kind === 'answer') {
    showForm(!voice(), false);
    show((a.bus ? busHtml(a) : a.block ? blockHtml(a) : '') + (a.run ? `<div class="pav-who">Run ${esc(a.run)} · ${esc(a.depot)}</div>${a.block ? '' : `<div class="pav-when">${esc(a.when)}</div>`}` : '') +
      a.facts.map(f => `<div class="pav-fact"><div class="pav-label">${esc(f.label)}</div>${f.big.map(big).join('')}${f.note ? `<div class="pav-note">${esc(f.note)}</div>` : ''}</div>`).join('') +
      (a.all ? wholeHtml(a.all) : '') + (a.note ? `<div class="pav-eg">${esc(a.note)}</div>` : '') + acts(a) +
      (a.differs.length ? `<details class="pav-diff"><summary>! Note about this run</summary>${a.differs.map(t => `<p>${esc(t)}</p>`).join('')}</details>` : ''));
    panel.classList.toggle('many', a.facts.reduce((n, f) => n + f.big.length, 0) > 2);
  } else {
    showForm(!voice(), false);
    show(`<div class="pav-say">${esc(a.say)}</div>${a.note ? `<div class="pav-eg">${esc(a.note)}</div>` : ''}` +
      opts(a) +
      acts(a), a.kind === 'question' ? 'Tap and answer' : '');
  }
  readOut(a.aloud || a.say, a.kind === 'question');
}
const opts = a => a.options && a.options.length ? `<div class="pav-opts">${a.options.map((o, i) => `<button type="button" data-pav="opt" data-i="${i}">${esc(o.label)}</button>`).join('')}</div>` : '';
const acts = a => '<div class="pav-acts"><button type="button" class="pav-act" data-pav="hear">Hear it again</button>' + paddleBtn(a) + '</div>';
/** The live bus: number, route, block, how late. */
const busHtml = a => `<div class="pav-who">Bus ${esc(a.bus)} · <span class="pav-on${a.online.tag === 'Online' ? '' : ' off'}">${esc(a.online.tag)}</span></div>
  <div class="pav-pair"><div><span>Route</span>${esc(a.online.route)}</div><div><span>Block</span>${esc(a.online.block)}</div></div>
  <div class="pav-when">${esc(cap(a.online.text))}</div>${a.run ? '<hr>' : ''}`;
/** A block: its routes, the bus on it now, then its runs (one run alone is shown whole below). */
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const blockHtml = a => `<div class="pav-who">Block ${esc(a.block)} · Route ${esc(a.routes.join(', '))}</div><div class="pav-when">${esc(a.when)}</div>
  ${a.buses.map(b => `<div class="pav-pair one"><div><span>${b.route ? 'Bus on it now' : 'Bus'}</span>${esc(b.bus)}</div></div><div class="pav-when">${esc((a.buses.length > 1 ? 'Route ' + b.route + ' · ' : '') + cap(b.late) + (b.to ? ' · to ' + b.to : ''))}</div>`).join('')}
  ${a.liveNote ? `<div class="pav-eg">${esc(a.liveNote)}</div>` : ''}${a.run ? '<hr>' : `<div class="pav-rows">${a.rows.map(r => `<div class="pav-piece"><b>Run ${esc(r.run)} · ${esc(r.depot)}${a.routes.length > 1 ? ' · Route ' + esc(r.routes) : ''}</b>
    <div><span>${esc(r.from)}</span>${small(r.s)}</div><div><span>${esc(r.to)}</span>${small(r.e)}</div><i>${esc(r.note)}</i></div>`).join('')}</div>`}`;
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
  if (canHear) listen(); else typeInstead('Type a run, bus or block number.');
});
const room = document.createElement('div');
room.className = 'pav-room';
document.body.append(room, fab);
// A download that another page began; and a newer listener, once the page has settled.
if (IOS && canHear) ear.isHere().then(v => {
  if (v) setTimeout(() => ear.refresh().catch(e => console.warn('listener', e)), 15000);
  else try { if (localStorage.getItem(WANT_KEY)) getEar(); } catch (_) {}
});

const linked = questionFromUrl(location.search);
if (linked) { open(); ask(linked); }
