// ==========================================================================
// Voice questions: the round mic button on Paddles and My Run. Tap it, ask
// "Run 411 Callowhill, what time is it pulling out?", and the answer shows in
// large text and is read out loud. "Run 411" alone tells everything about the run,
// "Bus 3160" where that bus is and its run, "Block 9510" its runs and bus. The user's own words are never shown or
// kept. The answers come from pa-voice-core.js (the app's paddle data only).
//
// Listening is the browser's own speech recognition, reading out its speech
// synthesis: no server, no key. iPhones use the app's own listener instead
// (pa-ear.js, downloaded once). Without either, or when the mic hears nothing, a
// text box takes the same question.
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
import { parseQuestion, merge, answer, questionFromUrl } from './pa-voice-core.js';
import * as ear from './pa-ear.js';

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
function readOut(text, listenAfter) {
  lastSay = text;
  if ($('pav-mute')) $('pav-mute').hidden = false;
  const my = turn, b = panel.querySelector('[data-pav="hear"]');
  const next = () => { if (listenAfter) listenNext(my); };
  if (!synth) { if (b) b.hidden = true; next(); return; }
  micClosed().then(async () => {
    for (const again of [false, true]) {
      if (my !== turn) return;
      let ended = false;
      const u = sayAnswer(() => { ended = true; });
      for (let i = 0; i < 15 && !ended; i++) await wait(100);
      if (u.started) {
        if (!listenAfter) return;
        // Some iPhones never tell the end of a line.
        for (let i = 0; i < text.length + 20 && !ended && my === turn; i++) await wait(100);
        await wait(250);
        return next();
      }
      if (!again && my === turn) { synth.cancel(); await wait(200); }        // iPhones can get stuck: once more
    }
    if (my === turn && b) { b.textContent = 'Hear it'; b.classList.add('go'); }
    next();
  });
}
/** Speak the answer over the speaker; the audio session goes back after it. */
function sayAnswer(done) {
  audio(WAYS[way]);
  const u = speak(lastSay, () => { if (voiceNow === u) audio('auto'); if (done) done(); });
  return u;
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
const listenNext = my => { if (my === turn && pending && canHear && autos < AUTO_MAX && !panel.hidden && !document.hidden) { autos++; listen(true); } };

function listen(auto) {
  if (!canHear) { typeInstead('Voice isn’t available in this browser. Type your question.'); return; }
  stopListening();
  const my = ++turn;
  if (!auto) autos = 0;
  hush(); audio('auto');
  if (auto) $('pav-hint').textContent = 'Get ready…';       // the question and its buttons stay
  else show(`<div class="pav-say">${pending ? esc(pending.say) : 'Ask about a run, bus or block'}</div>${pending ? '' : EXAMPLES}`, IOS && here ? 'If your iPhone asks, tap Allow' : 'Get ready…');
  if (IOS) hearIos(my, auto); else if (micOpen) micClosed().then(() => { if (my === turn) hear(my); }); else hear(my);
}
const listening = () => { showForm(false); if (!pending) panel.querySelector('.pav-say').textContent = 'Listening…'; panel.classList.add('hearing'); $('pav-hint').textContent = 'Listening…'; };

/** iPhone: the app's own listener. The first time, it is downloaded. */
let here = false, again = false;
if (IOS) ear.isHere().then(v => { here = here || v; });   // known before the tap: the mic must open right in it
async function hearIos(my, auto) {
  // A line in the tap itself lets the answer speak later.
  if (!(voiceNow && voiceNow.started)) { const u = speak(' '); if (u) u.volume = 0; }
  if (!here) {
    here = await ear.isHere();
    if (my !== turn) return;
    if (!here) return offer();
  }
  ear.load().catch(() => {});                        // it may still be starting: the sound is kept
  let broken = false;
  const s = rec = ear.listen({
    auto,
    onStart: () => { if (my === turn) listening(); },
    onLevel: v => { if (my === turn && panel) panel.style.setProperty('--lv', Math.min(1, v * 3).toFixed(2)); }
  });
  ear.load().catch(() => { broken = true; s.stop(); });
  micOpen = s.done;
  const { text, why, peak } = await s.done;
  if (micOpen === s.done) micOpen = null;
  if (rec === s) { rec = null; stopListening(); }
  if (my !== turn) return;
  if (text) { again = false; return heard([text]); }
  if (broken) { here = false; return typeInstead('The listener didn’t start. Close the app and open it again, or type your question.'); }
  if (why === 'denied') return typeInstead('The microphone is off for this app. Type your question, or allow the microphone in your phone’s settings.');
  if (why === 'silent' && !again) { again = true; return hearIos(my, auto); }        // a dead mic: open it once more
  again = false;
  missed(why === 'nothing' ? '' : 'Mic: ' + why + ' ' + Math.round((peak || 0) * 100));
}
/** Nothing understood: ask again, out loud, and listen. After a few times, wait for a tap. */
function missed(note) {
  if (autos >= 2) { autos = 0; $('pav-hint').textContent = pending ? 'Tap and answer' : 'Tap and ask'; return; }
  const q = pending || { kind: 'question', say: 'Which run, bus or block number?', options: [], asked: null };
  pending = q;
  present({ ...q, aloud: 'I didn’t get that. ' + q.say, note });
}
function offer() {
  show(`<div class="pav-say">Set up the listener</div><div class="pav-eg">The app needs its own listener to hear you every time. It is ${ear.megabytes} MB and downloads once. Wi-Fi is best.</div>
    <div class="pav-acts"><button type="button" class="pav-act go" data-pav="get">Download</button></div>`);
}
async function getEar() {
  const my = ++turn;
  show('<div class="pav-say">Downloading… <span class="pav-pc">0%</span></div><div class="pav-eg">Keep this open.</div>');
  try {
    await ear.load(v => { const e = panel.querySelector('.pav-pc'); if (e) e.textContent = Math.floor(v * 100) + '%'; if (v === 1 && e && my === turn) e.parentNode.textContent = 'Almost ready…'; });
    here = true;
    if (my === turn) show(`<div class="pav-say">Ready. Tap the mic and ask.</div>${EXAMPLES}`);
  } catch (e) {
    console.warn('listener', e);
    if (my === turn) { offer(); $('pav-in').insertAdjacentHTML('beforeend', '<div class="pav-note">The download didn’t finish. Check your signal and try again.</div>'); }
  }
}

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
    if (fail === 'denied') return typeInstead('The microphone is off for this app. Type your question, or allow the microphone in your phone’s settings.');
    missed();
  };
  r.onstart = () => { if (my === turn && !done) { listening(); clearTimeout(deaf); deaf = setTimeout(finish, HEAR_MS); } };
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
  ask(p);
}

// ---- the screen -----------------------------------------------------------

function build() {
  panel = document.createElement('div');
  panel.className = 'pav'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Ask about a run, bus or block');
  panel.innerHTML = `<div class="pav-top"><button type="button" class="pav-x" data-pav="close" aria-label="Close">&times;</button></div>
    <div class="pav-body"><div class="pav-in" aria-live="polite"></div></div>
    <div class="pav-foot">
      <form class="pav-form" hidden><input type="text" aria-label="Your question" placeholder="Run 411, bus 3160, block 9510" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button type="submit">Ask</button></form>
      <div class="pav-row"><button type="button" class="pav-mic" data-pav="mic" aria-label="Ask by voice">${MIC}</button></div>
      <div class="pav-hint" aria-live="polite"></div>
      <button type="button" class="pav-type" data-pav="type">Type instead</button>${IOS ? '<button type="button" class="pav-type pav-mute" data-pav="mute" hidden>No sound?</button>' : ''}
    </div>`;
  if (!canHear) panel.querySelector('.pav-row').hidden = true;
  document.body.appendChild(panel);
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-pav]');
    if (!b) return;
    const k = b.dataset.pav;
    if (k === 'close') close();
    else if (k === 'mic') listen();
    else if (k === 'get') getEar();
    else if (k === 'type') { ++turn; stopListening(); hush(); showForm(true); $('pav-hint').textContent = canHear ? 'Or tap the mic and ask' : ''; }
    else if (k === 'hear') { if (rec) { ++turn; stopListening(); } b.textContent = 'Hear it again'; b.classList.remove('go'); sayAnswer(); }
    else if (k === 'mute') {
      way = (way + 1) % WAYS.length;
      try { localStorage.setItem(WAY_KEY, WAYS[way]); } catch (_) {}
      hush(); audio('auto');
      $('pav-hint').textContent = 'Trying sound ' + (way + 1) + ' of ' + WAYS.length + '. Turn the volume up and the silent switch off, too.';
      setTimeout(() => sayAnswer(), 300);
    }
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
  showForm(!canHear);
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
function showForm(on) {
  $('pav-form').hidden = !on; $('pav-type').hidden = on;
  panel.classList.toggle('typing', on);
  $('pav-form').querySelector('input').value = '';
  if (on) $('pav-form').querySelector('input').focus({ preventScroll: true });
}
function show(html, hint) {
  panel.classList.remove('many');
  $('pav-in').innerHTML = html;
  $('pav-body').scrollTop = 0;
  $('pav-hint').textContent = canHear ? hint || 'Tap and ask' : '';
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
  if (a.kind !== 'question') autos = 0;
  pending = a.kind === 'question' ? a : null;
  present(a);
}
/** Show an answer or a question, and say it. */
function present(a) {
  if (a.kind === 'answer') {
    showForm(!canHear);
    show((a.bus ? busHtml(a) : a.block ? blockHtml(a) : '') + (a.run ? `<div class="pav-who">Run ${esc(a.run)} · ${esc(a.depot)}</div>${a.block ? '' : `<div class="pav-when">${esc(a.when)}</div>`}` : '') +
      a.facts.map(f => `<div class="pav-fact"><div class="pav-label">${esc(f.label)}</div>${f.big.map(big).join('')}${f.note ? `<div class="pav-note">${esc(f.note)}</div>` : ''}</div>`).join('') +
      (a.all ? wholeHtml(a.all) : '') + (a.note ? `<div class="pav-eg">${esc(a.note)}</div>` : '') + acts(a) +
      (a.differs.length ? `<details class="pav-diff"><summary>! Note about this run</summary>${a.differs.map(t => `<p>${esc(t)}</p>`).join('')}</details>` : ''));
    panel.classList.toggle('many', a.facts.reduce((n, f) => n + f.big.length, 0) > 2);
  } else {
    showForm(!canHear);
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
  if (canHear) listen(); else typeInstead('Type your question.');
});
const room = document.createElement('div');
room.className = 'pav-room';
document.body.append(room, fab);

const linked = questionFromUrl(location.search);
if (linked) { open(); ask(linked); }
