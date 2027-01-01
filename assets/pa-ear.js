// ==========================================================================
// The app's own listener for voice questions, used on iPhones (pa-voice.js).
// iOS 27's speech recognition for web pages hears one question and then goes deaf
// (bugs.webkit.org 321436); this one only needs the plain microphone. It is Vosk,
// an open-source recognizer, running in a worker on the phone: no server, no key,
// and the sound never leaves the phone. Files and licenses: assets/ear/.
//
//   supported                 can this browser run it
//   isHere()                  Promise: already downloaded to this phone (an older one counts, too)
//   download()                get it once; Promise. Goes on where an earlier try stopped
//   refresh()                 an older one is here: get the new one and put it in its place
//   load()                    start it (gets it first if need be); Promise
//   aim({ runs, blocks })     the numbers of the chosen depot, heard more easily from the next question on
//   listen({ onStart, onLevel }) -> { done: Promise<{ text, why, mic }>, stop() }
//        call it straight from the tap (auto: a follow-up without one). why: '' | 'nothing' | 'silent' (the mic
//        gives no sound at all) | 'denied' | 'failed'. The mic is closed when done.
//
// The signal to talk sounds when the mic really hears, then comes onStart.
// It may listen before load() is through: the sound is kept until then.
// ==========================================================================
import { sentences, clean } from './pa-ear-words.js';
import { gain } from './pa-ear-gain.js';

const DIR = new URL('ear/', import.meta.url).href;
// Since Jan 2027 16 MB instead of 41 (assets/ear/README.md). A phone that has the big one keeps
// it, except on staging, where the small one is to be tried.
// For a new file, change MODEL (another "?...") and MODEL_BYTES: a phone goes on with the one it
// has until the new one is there, and nobody notices (deen). Nothing else makes it load again.
const STAGING = /staging/.test(location.pathname);
const MODEL = DIR + 'model-en.bin' + (STAGING ? '?small' : ''), MODEL_BYTES = 16213024;
const AC = window.AudioContext || window.webkitAudioContext;
// iOS 16.4 brought what the recognizer needs (WebAssembly SIMD) together with lookbehind, which
// is easy to ask for. Older iPhones get the number box and no download.
const recent = (() => { try { return new RegExp('(?<=a)b').test('ab'); } catch (_) { return false; } })();
export const supported = !!(recent && window.WebAssembly && window.Worker && window.indexedDB && AC && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

const NOTHING_MS = 8000;    // no words at all for this long
const QUIET_MS = 900;       // no new words for this long: the question is over
const MOST_MS = 15000;      // one question, at most
const SILENT_MS = 2500;     // not even noise: the mic is dead

// ---- the files, once per phone -----------------------------------------------
// The worker keeps them in the IndexedDB of its file system ("/vosk"); the
// download is put there from here, in pieces.

const homeOf = url => '/vosk/' + url.replace(/[\W]/g, '_');
const HOME = homeOf(MODEL), ANY = homeOf(DIR + 'model-en');
const family = () => IDBKeyRange.bound(ANY, ANY + '\uffff');         // every version of it
function store(mode, work) {
  return new Promise((ok, no) => {
    const o = indexedDB.open('/vosk', 21);
    o.onupgradeneeded = () => {
      const s = o.result.objectStoreNames.contains('FILE_DATA') ? o.transaction.objectStore('FILE_DATA') : o.result.createObjectStore('FILE_DATA');
      if (!s.indexNames.contains('timestamp')) s.createIndex('timestamp', 'timestamp', { unique: false });
    };
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const db = o.result, tx = db.transaction('FILE_DATA', mode), r = work(tx.objectStore('FILE_DATA'));
      tx.oncomplete = () => { db.close(); ok(r && r.result); };
      tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
    };
  });
}
/** Where the listener to use is kept: the current one, else an older one, else ''. */
async function home() {
  if (!supported) return '';
  const all = (await store('readonly', s => s.getAllKeys(family())).catch(() => null) || []).map(k => String(k).match(/^(.*)\/(?:extracted|downloaded)\.ok$/)).filter(Boolean).map(m => m[1]);
  return all.includes(HOME) ? HOME : all[0] || '';
}
export const isHere = () => home().then(h => !!h);

// In pieces, each kept on the phone as it comes: the app changes pages, and that
// stops a download.
const PIECE = 3e6, PARTS = 'pa_ear_parts';
function parts(mode, work) {
  return new Promise((ok, no) => {
    const o = indexedDB.open(PARTS, 1);
    o.onupgradeneeded = () => o.result.createObjectStore('p');
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const db = o.result, tx = db.transaction('p', mode), r = work(tx.objectStore('p'));
      tx.oncomplete = () => { db.close(); ok(r && r.result); };
      tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
    };
  });
}
let coming = null, placing = null;
export function download() {
  if (!coming) coming = home().then(h => h === HOME || fetchAll()).finally(() => { coming = null; });
  return coming;
}
export const refresh = () => home().then(h => { if (h && h !== HOME) return download(); });
async function fetchAll() {
  const all = new Uint8Array(MODEL_BYTES);
  for (let at = 0; at < MODEL_BYTES; at += PIECE) {
    const size = Math.min(PIECE, MODEL_BYTES - at), key = MODEL + ':' + at;
    const had = await parts('readonly', s => s.get(key)).catch(() => null);
    if (had && had.length === size) { all.set(had, at); continue; }
    const res = await fetch(MODEL, { headers: { Range: `bytes=${at}-${at + size - 1}` } });
    if (!res.ok) throw new Error('download ' + res.status);
    // A server without ranges sends it all, from the start.
    let n = res.status === 206 ? at : 0;
    const to = res.status === 206 ? at + size : MODEL_BYTES, rd = res.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (n + value.length > to) throw new Error('download size');
      all.set(value, n); n += value.length;
    }
    if (n !== to) throw new Error('download size');
    if (res.status !== 206) break;
    await parts('readwrite', s => s.put(all.slice(at, at + size), key)).catch(() => {});       // no room: go on without
  }
  // An older one that is running stays: its worker would write its files back. The pieces are
  // kept, so the next time the app opens only this last step is left.
  if (loading && await home()) return;
  placing = place(all).finally(() => { placing = null; });
  await placing;
}
async function place(all) {
  const now = new Date();
  await store('readwrite', s => {
    // Two at once would fill the phone's memory: the worker reads all that is stored.
    s.delete(family());
    s.put({ timestamp: now, mode: 16877 }, HOME);
    s.put({ timestamp: now, mode: 33206, contents: all }, HOME + '/downloaded.tar.gz');
    s.put({ timestamp: now, mode: 33206, contents: new Uint8Array(0) }, HOME + '/downloaded.ok');
    }).catch(e => { throw Object.assign(new Error('no room: ' + e), { full: true }); });
  await parts('readwrite', s => s.clear()).catch(() => {});
}

// ---- the recognizer -----------------------------------------------------------

// Every chunk, remove and final result gets one reply, in order: `old` of them still
// belong to earlier questions and don't count.
let worker = null, loading = null, ready = false, rate = 0, hears = () => {}, sent = 0, got = 0, old = 0;
export function load() {
  if (loading) return loading;
  loading = (async () => {
    if (placing) await placing.catch(() => {});
    let at = await home();
    if (!at) { await download(); at = HOME; }
    await new Promise((ok, no) => {
      worker = new Worker(DIR + 'vosk.worker.js', { type: 'module' });
      worker.onerror = e => no(new Error('worker ' + (e.message || '')));
      worker.onmessage = ({ data: m }) => {
        if (!m) return;
        if (m.event === 'load') return m.result ? ok() : no(new Error('model'));
        if (m.event === 'error') { if (!ready) no(new Error(m.error)); else if (++got > old) hears({ error: m.error }); return; }
        if (++got <= old) return;
        if (m.event === 'partialresult') hears({ now: m.result.partial || '' });
        else if (m.event === 'result') hears({ part: m.result.text || '' });
      };
      worker.postMessage({ action: 'set', key: 'logLevel', value: -1 });
      worker.postMessage({ action: 'load', modelUrl: at === HOME ? MODEL : at.slice('/vosk/'.length), wasmUrl: DIR + 'vosk.wasm' });
    });
    ready = true;
  })().catch(e => { loading = null; ready = false; rate = sent = got = old = 0; if (worker) worker.terminate(); worker = null; throw e; });
  return loading;
}
let mine = {}, aimed = null;
export function aim(numbers) { if (JSON.stringify(numbers) !== JSON.stringify(aimed || mine)) aimed = numbers; }
function send(data, sampleRate, first) {
  if (rate !== sampleRate || (first && aimed)) {
    if (aimed) { mine = aimed; aimed = null; }
    if (rate) { sent++; old++; worker.postMessage({ action: 'remove', recognizerId: 'q' }); }
    rate = sampleRate;
    worker.postMessage({ action: 'create', recognizerId: 'q', sampleRate, grammar: JSON.stringify(sentences(mine)) });
  }
  sent++;
  worker.postMessage({ action: 'audioChunk', recognizerId: 'q', data, sampleRate }, [data.buffer]);
}

/** The signal to talk: two short rising notes on a running AudioContext. -> how long, in ms. */
export function notes(ctx) {
  const t = ctx.currentTime + .01;
  for (const [hz, at] of [[880, 0], [1320, .1]]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = hz;
    g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(.9, t + at + .01); g.gain.exponentialRampToValueAtTime(.001, t + at + .14);
    o.connect(g).connect(ctx.destination); o.start(t + at); o.stop(t + at + .15);
  }
  return 280;
}

// ---- one question ---------------------------------------------------------------

// Two ways to open the mic. The iPhone's own voice processing is made for phone calls:
// it may take a voice from farther away for noise and turn it down. So the plain mic
// comes first, made louder here; after a question with nothing heard, the other way.
let plain = true;
let lastCtx = null;            // the last question's AudioContext, for a follow-up that no tap starts
export function listen({ onStart = () => {}, onLevel = () => {}, auto = false } = {}) {
  let ctx = null, stream = null, src = null, node = null, over = false, finish, kept = [], timer = 0;
  let said = '', now = '', changed = 0, loud = 0, ended = false, openedAt = 0, hearingAt = 0, talkAt = 0, pieces = 0;
  const louder = gain(), way = plain;
  const done = new Promise(ok => { finish = ok; });
  const end = async why => {
    if (over) return;
    over = true; clearInterval(timer);
    const how = why === 'silent' ? ` ${pieces} ${ctx.state} ${(stream.getAudioTracks()[0] || {}).muted ? 'muted' : 'on'}` : '';
    if (node) { node.onaudioprocess = null; node.disconnect(); src.disconnect(); }
    if (stream) stream.getTracks().forEach(t => t.stop());
    // The last words: the running text lags behind. Also empties the recognizer.
    if (ready && rate) {
      const last = ++sent;
      worker.postMessage({ action: 'retrieveFinalResult', recognizerId: 'q' });
      for (let i = 0; !why && got < last && i < 60; i++) await new Promise(r => setTimeout(r, 50));
      if (got >= last) now = '';
    }
    hears = () => {};
    old = sent;
    if (ctx) await Promise.race([ctx.suspend().catch(() => {}), new Promise(r => setTimeout(r, 600))]);
    if (why === 'nothing' || why === 'silent') plain = !way;
    const text = clean((said + ' ' + now).trim());
    finish({ text: why ? '' : text, why: why || (text ? '' : 'nothing'), mic: `${way ? 'plain' : 'phone'} ${Math.round(louder.peak * 1000)}/${Math.round(louder.noise * 1000)}${how}` });
  };
  hears = m => {
    if (m.error) { console.warn('listener', m.error); return end('failed'); }
    if (m.part != null) { if (m.part) { said += ' ' + m.part; changed = Date.now(); ended = true; } now = ''; }
    else if (m.now !== now) { now = m.now; changed = Date.now(); if (now) ended = false; }
  };
  (async () => {
    try {
      // A new one belongs in the tap, or it stays paused; one from an earlier tap may go on.
      if (auto && lastCtx && lastCtx.state !== 'closed') ctx = lastCtx;
      else { if (lastCtx) lastCtx.close().catch(() => {}); ctx = lastCtx = new AC(); }
      const wake = ctx.resume();
      // Nothing else may touch the mic or the phone's audio session here: a sound played
      // before this, with the session switched for it, left the mic silent (Dec 31).
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: !way, noiseSuppression: !way, autoGainControl: !way } });
      if (over) { stream.getTracks().forEach(t => t.stop()); return; }
      await Promise.race([wake, new Promise(r => setTimeout(r, 500))]);
      if (ctx.state !== 'running') ctx.resume().catch(() => {});       // allowed once the mic is open
    } catch (e) { return end(e && /NotAllowed|Security/.test(e.name) ? 'denied' : 'failed'); }
    src = ctx.createMediaStreamSource(stream);
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = e => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      pieces++;
      // The first sound proves that the mic is on: now the signal to talk. What the mic
      // hears of the signal itself is left out.
      if (!talkAt) {
        if (!d.some(v => v)) return;
        talkAt = Date.now() + notes(ctx);
        setTimeout(() => { if (!over) onStart(); }, talkAt - Date.now());
      }
      if (Date.now() < talkAt) return;
      const v = louder(d);
      onLevel(v.level);
      if (v.loud) loud = Date.now();
      for (let i = 0; i < d.length; i++) d[i] *= 32768;                    // the recognizer counts in 16 bits
      kept.push(d);
      if (!ready) return;
      for (const k of kept) { send(k, ctx.sampleRate, !hearingAt); if (!hearingAt) hearingAt = Date.now(); }
      kept = [];
    };
    src.connect(node); node.connect(ctx.destination);  // no output is written: silence
    openedAt = Date.now();
    timer = setInterval(() => {
      const t = Date.now(), some = (said + now).replace(/\[unk\]/g, '').trim();
      if (!talkAt && t - openedAt > SILENT_MS) return end('silent');
      if (!hearingAt) { if (t - openedAt > 45000) end('failed'); return; }
      // Over: no new words, and quiet, too (unless the recognizer itself found the end).
      if (some && t - changed > QUIET_MS && (ended || t - loud > QUIET_MS)) return end();
      if (!some && t - hearingAt > NOTHING_MS) return end('nothing');
      if (t - hearingAt > MOST_MS) end();
    }, 100);
  })();
  return { done, stop: () => end('stopped') };
}
