// ==========================================================================
// Voice questions: the round mic button on Paddles and My Run. Tap it, ask
// "Run 411 Callowhill, what time is it pulling out?", and the answer shows in
// large text and is read out loud. "Run 411" alone tells everything about the run,
// "Bus 3160" where that bus is and its run, "Block 9510" its runs and bus. The user's own words are never shown or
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
//    SPOKEN only after the phone has closed the mic.
//  - That alone did not bring back a second question on deen's iPhone. The cause
//    (WebKit pull 84786, fixed Dec 2026, wait for the iOS update): the phone's
//    recording unit stays "running" after the first question while it is really
//    stopped, so the next one is never started. The unit is rebuilt when somebody
//    asks for other microphone settings (CoreAudioCaptureSource.cpp,
//    initializeToStartProducingData). wakeMic() does that: it opens the mic for a
//    moment without echo cancellation; the recognition after it wants it on again.
//    It worked on deen's iPhone, then stopped again: so another way follows by itself.
//    deen does not want the keyboard's dictation instead.
//  - Permission: a page's grant for getUserMedia also covers its recognition, not
//    the other way round, and lasts about 10 minutes, in that page only
//    (UserMediaPermissionRequestManagerProxy.cpp). So wakeMic() comes first, before
//    the first question too: one prompt, not two.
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
const HEAR_IOS_MS = 6500;   // the same on an iPhone, which may be deaf: then another way of waking it
const HEAR_MS = 9000;       // nothing heard for this long: offer the text box
const PAUSE_MS = 1800;      // quiet this long after some words: the question is over
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"/></svg>';
const EXAMPLES = '<div class="pav-eg">For example:<br>“Run 411”<br>“Run 411, what time does it pull out?”<br>“Bus 3160”<br>“Block 9510”</div>';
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

const WAKE_KEY = 'pa_voice_wake2';
// hold: keep that stream until the recognition has the mic, so the phone never leaves recording mode.
const WAKES = [{ echoCancellation: false }, { echoCancellation: false, hold: true }, { echoCancellation: false, sampleRate: 16000 }];
let wake = 0, begunOnce = false, held = null;
try { wake = Math.min(WAKES.length - 1, +localStorage.getItem(WAKE_KEY) || 0); } catch (_) {}
let trace = '';                                      // what the mic did, shown small when nothing was heard
const release = () => { if (held) { held.getTracks().forEach(t => t.stop()); held = null; } };
async function wakeMic(my) {
  const t0 = Date.now(), md = navigator.mediaDevices, { hold, ...audio } = WAKES[wake];
  trace = 'way ' + (wake + 1);
  if (!md || !md.getUserMedia) { trace += ' none'; return; }
  release();
  try {
    const st = await md.getUserMedia({ audio });
    held = st;
    trace += ' ok ' + (Date.now() - t0);
    if (hold && my === turn) return;
    await wait(250);
    if (held === st) release();
    await wait(250);
  } catch (e) { trace += ' ' + (e && e.name); }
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
  release();
  rec = null;                                        // its words no longer count; it ends by itself
  if (panel) panel.classList.remove('hearing');
}

function listen(retry) {
  if (!Rec) { typeInstead('Voice isn’t available in this browser. Type your question.'); return; }
  stopListening();
  const my = ++turn, talking = !!synth && (synth.speaking || synth.pending);
  hush(); audio('auto');
  show(`<div class="pav-say">${pending ? esc(pending.say) : 'Ask about a run, bus or block'}</div>${pending ? '' : EXAMPLES}`, IOS && !begunOnce ? 'If your iPhone asks, tap Allow' : 'Get ready…');
  if (direct) { if (micOpen) micClosed().then(() => { if (my === turn) hear(my, false); }); else hear(my, false); return; }
  let begun = false;
  const go = async () => {
    if (begun) return;
    begun = true;
    await wait(300); await micClosed();
    if (my === turn) hear(my, true, retry);
  };
  const cue = () => { if (my === turn) { speak(retry ? 'Please say it again.' : 'Go ahead.', go); setTimeout(go, 3000); } };
  // Right after cutting off a line, iPhones drop the next one.
  if (IOS && !retry && !(voiceNow && voiceNow.started)) { const u = speak(' '); if (u) u.volume = 0; }   // a line in the tap itself lets later ones play
  const ready = IOS ? micClosed().then(() => my === turn && wakeMic(my)) : talking ? wait(150) : null;
  if (ready) ready.then(cue); else cue();
}

function hear(my, primed, retry) {
  let texts = [], done = false, quiet = 0, deaf = 0;
  const t0 = Date.now(), seen = [];
  const r = rec = new Rec();
  let closed; const mine = micOpen = { r, done: new Promise(ok => { closed = ok; }) };
  r.lang = 'en-US'; r.continuous = false; r.interimResults = true; r.maxAlternatives = 3;
  const finish = fail => {
    if (done) return;
    done = true; clearTimeout(quiet); clearTimeout(deaf);
    if (rec === r) stopListening();
    if (my !== turn) return;
    if (texts.length) {
      if (IOS) try { localStorage.setItem(WAKE_KEY, wake); } catch (_) {}     // this way works here
      return heard(texts);
    }
    if (fail === 'denied' && primed) {
      // Some iPhones only open the mic straight from the tap.
      direct = true;
      return show('<div class="pav-say">Tap the mic once more</div>', 'Tap and ask');
    }
    if (fail === 'denied') return typeInstead('The microphone is off for this app. Type your question, or allow the microphone in your phone’s settings.');
    if (IOS && !seen.includes('speech')) {
      // Deaf: the next way of waking it, once by itself, then from the tap.
      wake = (wake + 1) % WAKES.length;
      if (!retry) return listen(true);
    }
    if (IOS) return show(`<div class="pav-say">I didn’t hear anything. Tap the mic and ask again.</div><div class="pav-note">Mic: ${esc(trace)} · ${esc(seen.join(' ') || 'no start')}${typeof fail === 'string' ? ' · ' + esc(fail) : ''}</div>`);
    typeInstead('I didn’t hear anything. Tap the mic to try again, or type your question.');
  };
  r.onaudiostart = () => { seen.push('audio' + (Date.now() - t0)); setTimeout(() => { if (rec === r) release(); }, 400); };
  r.onspeechstart = () => seen.push('speech');
  r.onstart = () => { begunOnce = true; seen.push('start' + (Date.now() - t0)); if (my === turn && !done) { panel.classList.add('hearing'); $('pav-hint').textContent = 'Listening…'; clearTimeout(deaf); deaf = setTimeout(finish, IOS ? HEAR_IOS_MS : HEAR_MS); } };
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
  deaf = setTimeout(finish, begunOnce && IOS ? 8000 : 25000);        // the first time, the phone asks for permission first
  try { r.start(); } catch (_) { closed(); if (micOpen === mine) micOpen = null; finish('denied'); }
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
  if (!Rec) panel.querySelector('.pav-row').hidden = true;
  document.body.appendChild(panel);
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-pav]');
    if (!b) return;
    const k = b.dataset.pav;
    if (k === 'close') close();
    else if (k === 'mic') listen(false);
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
    show((a.bus ? busHtml(a) : a.block ? blockHtml(a) : '') + (a.run ? `<div class="pav-who">Run ${esc(a.run)} · ${esc(a.depot)}</div>${a.block ? '' : `<div class="pav-when">${esc(a.when)}</div>`}` : '') +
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
  <div class="pav-when">${esc(cap(a.online.late))}${a.online.to ? ' · to ' + esc(a.online.to) : ''}</div>${a.run ? '<hr>' : ''}`;
/** A block: its routes, the bus on it now, then its runs (one run alone is shown whole below). */
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const blockHtml = a => `<div class="pav-who">Block ${esc(a.block)} · Route ${esc(a.routes.join(', '))}</div><div class="pav-when">${esc(a.when)}</div>
  ${a.buses.map(b => `<div class="pav-pair one"><div><span>Bus on it now</span>${esc(b.bus)}</div></div><div class="pav-when">${esc((a.buses.length > 1 ? 'Route ' + b.route + ' · ' : '') + cap(b.late) + (b.to ? ' · to ' + b.to : ''))}</div>`).join('')}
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
  if (Rec) listen(false); else typeInstead('Type your question.');
});
const room = document.createElement('div');
room.className = 'pav-room';
document.body.append(room, fab);

const linked = questionFromUrl(location.search);
if (linked) { open(); ask(linked); }
