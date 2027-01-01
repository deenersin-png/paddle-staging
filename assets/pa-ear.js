// ==========================================================================
// The app's own listener for voice questions, used on iPhones (pa-voice.js).
// iOS 27's speech recognition for web pages hears one question and then goes deaf
// (bugs.webkit.org 321436); this one only needs the plain microphone. It is Vosk,
// an open-source recognizer, running in a worker on the phone: no server, no key,
// and the sound never leaves the phone. Files and licenses: assets/ear/.
//
//   supported                 can this browser run it
//   isHere()                  Promise: already downloaded to this phone
//   download(onProgress)      get it once (0..1); Promise. Goes on where an earlier try stopped
//   load()                    start it (gets it first if need be); Promise
//   listen({ ding, onStart, onLevel }) -> { done: Promise<{ text, why, mic }>, stop() }
//        call it straight from the tap (auto: a follow-up without one). why: '' | 'nothing' | 'silent' (the mic
//        gives no sound at all) | 'denied' | 'failed'. The mic is closed when done.
//
// `ding` plays the sound that says "talk now"; it comes when the mic is allowed, just
// before it opens. It may listen before load() is through: the sound is kept until then.
// ==========================================================================
import { sentences, clean } from './pa-ear-words.js';
import { gain } from './pa-ear-gain.js';

const DIR = new URL('ear/', import.meta.url).href;
const MODEL = DIR + 'model-en.bin', MODEL_BYTES = 41137796;
const AC = window.AudioContext || window.webkitAudioContext;
export const supported = !!(window.WebAssembly && window.Worker && window.indexedDB && AC && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
export const megabytes = Math.round(MODEL_BYTES / 1e6);

const NOTHING_MS = 8000;    // no words at all for this long
const QUIET_MS = 900;       // no new words for this long: the question is over
const MOST_MS = 15000;      // one question, at most
const SILENT_MS = 2500;     // not even noise: the mic is dead

// ---- the files, once per phone -----------------------------------------------
// The worker keeps them in the IndexedDB of its file system ("/vosk"); the
// download is put there from here, so that it can show how far it is.

const HOME = '/vosk/' + MODEL.replace(/[\W]/g, '_');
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
const has = name => store('readonly', s => s.count(HOME + '/' + name)).then(n => n > 0);
export const isHere = () => supported ? Promise.all([has('extracted.ok'), has('downloaded.ok')]).then(a => a[0] || a[1]).catch(() => false) : Promise.resolve(false);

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
let coming = null, tell = [];
export function download(onProgress = () => {}) {
  tell.push(onProgress);
  if (!coming) coming = isHere().then(v => v || fetchAll(x => tell.forEach(f => f(x)))).finally(() => { coming = null; tell = []; });
  return coming;
}
async function fetchAll(onProgress) {
  const all = new Uint8Array(MODEL_BYTES);
  for (let at = 0; at < MODEL_BYTES; at += PIECE) {
    const size = Math.min(PIECE, MODEL_BYTES - at), key = MODEL_BYTES + ':' + at;
    const had = await parts('readonly', s => s.get(key)).catch(() => null);
    if (had && had.length === size) { all.set(had, at); onProgress((at + size) / MODEL_BYTES); continue; }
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
      onProgress(n / MODEL_BYTES);
    }
    if (n !== to) throw new Error('download size');
    if (res.status !== 206) break;
    await parts('readwrite', s => s.put(all.slice(at, at + size), key)).catch(() => {});       // no room: go on without
  }
  const now = new Date();
  await store('readwrite', s => {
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
    await download();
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
      worker.postMessage({ action: 'load', modelUrl: MODEL, wasmUrl: DIR + 'vosk.wasm' });
    });
    ready = true;
  })().catch(e => { loading = null; ready = false; rate = sent = got = old = 0; if (worker) worker.terminate(); worker = null; throw e; });
  return loading;
}
function send(data, sampleRate) {
  if (rate !== sampleRate) {
    if (rate) { sent++; old++; worker.postMessage({ action: 'remove', recognizerId: 'q' }); }
    rate = sampleRate;
    worker.postMessage({ action: 'create', recognizerId: 'q', sampleRate, grammar: JSON.stringify(sentences()) });
  }
  sent++;
  worker.postMessage({ action: 'audioChunk', recognizerId: 'q', data, sampleRate }, [data.buffer]);
}

// ---- one question ---------------------------------------------------------------

// Two ways to open the mic. The iPhone's own voice processing is made for phone calls:
// it may take a voice from farther away for noise and turn it down. So the plain mic
// comes first, made louder here; after a question with nothing heard, the other way.
let plain = true;
const ASKS_MS = 9 * 60000;     // the iPhone forgets an allowed mic about 10 minutes after its last use
let allowedAt = 0;
let lastCtx = null;            // the last question's AudioContext, for a follow-up that no tap starts
export function listen({ onStart = () => {}, onLevel = () => {}, ding = null, auto = false } = {}) {
  let ctx = null, stream = null, src = null, node = null, over = false, finish, kept = [], timer = 0;
  let said = '', now = '', changed = 0, loud = 0, ended = false, openedAt = 0, hearingAt = 0;
  const louder = gain(), way = plain;
  const done = new Promise(ok => { finish = ok; });
  const end = async why => {
    if (over) return;
    over = true; clearInterval(timer);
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
    finish({ text: why ? '' : text, why: why || (text ? '' : 'nothing'), mic: `${way ? 'plain' : 'phone'} ${Math.round(louder.peak * 1000)}/${Math.round(louder.noise * 1000)}` });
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
      const open = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: !way, noiseSuppression: !way, autoGainControl: !way } });
      const shut = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
      // The iPhone may ask for the mic first, and that answer is not the moment to talk:
      // then the mic is closed again for the sound. Otherwise the sound comes right away.
      let asks = !!ding && Date.now() - allowedAt > ASKS_MS;
      if (ding && !asks) await ding();
      const t = Date.now();
      if (!over) stream = await open();
      if (ding && !asks && Date.now() - t > 1500) asks = true;
      if (asks && !over) { shut(); await ding(); if (!over) stream = await open(); }
      if (stream) allowedAt = Date.now();
      if (over) return shut();
      await Promise.race([wake, new Promise(r => setTimeout(r, 500))]);
      if (ctx.state !== 'running') ctx.resume().catch(() => {});       // allowed once the mic is open
    } catch (e) { return end(e && /NotAllowed|Security/.test(e.name) ? 'denied' : 'failed'); }
    src = ctx.createMediaStreamSource(stream);
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = e => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      const v = louder(d);
      onLevel(v.level);
      if (v.loud) loud = Date.now();
      for (let i = 0; i < d.length; i++) d[i] *= 32768;                    // the recognizer counts in 16 bits
      kept.push(d);
      if (!ready) return;
      for (const k of kept) send(k, ctx.sampleRate);
      kept = [];
      if (!hearingAt) hearingAt = Date.now();
    };
    src.connect(node); node.connect(ctx.destination);  // no output is written: silence
    openedAt = Date.now();
    onStart();
    timer = setInterval(() => {
      const t = Date.now(), some = (said + now).replace(/\[unk\]/g, '').trim();
      if (!louder.peak && t - openedAt > SILENT_MS) return end('silent');
      if (!hearingAt) { if (t - openedAt > 45000) end('failed'); return; }
      // Over: no new words, and quiet, too (unless the recognizer itself found the end).
      if (some && t - changed > QUIET_MS && (ended || t - loud > QUIET_MS)) return end();
      if (!some && t - hearingAt > NOTHING_MS) return end('nothing');
      if (t - hearingAt > MOST_MS) end();
    }, 100);
  })();
  return { done, stop: () => end('stopped') };
}
