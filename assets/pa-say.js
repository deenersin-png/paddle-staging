// The app's own voice: an answer put together from short recorded clips (deen,
// Jan 2027: one natural American voice on every phone, not the phone's machine voice).
// No AI service: the clips were recorded once (tools/voice/) with Kokoro, an open
// model (Apache 2.0, voice af_heart). assets/say/clips-*.bin holds them back to back,
// clips.json says which is where; only the few an answer needs are fetched.
//
// A text with one unknown word gives null and the phone's own voice reads it all (pa-voice.js picks a woman's):
// never two voices in one answer, never a word left out.

const BASE = new URL('say/', import.meta.url);

const pad = n => String(n).padStart(2, '0');
/** A 1-4 digit number as clip keys: 411 "four eleven", 9510 "ninety-five ten". */
function number(s) {
  if (!/^[1-9]\d{0,3}$/.test(s)) return [...s].map(d => +d ? 'n' + d : 'zero');      // longer, or from 0: digit by digit
  const n = +s;
  if (n < 1000 || n % 1000 === 0) return ['n' + n];
  const lo = n % 100;
  return ['n' + Math.floor(n / 100), lo < 10 ? 's' + pad(lo) : 'n' + lo];
}
const PAUSE = [[/^[.?!:]\s*/, .34], [/^[,;·]\s*/, .13]];

/** What to play for a text: clip keys and pauses in seconds, or null. `has(key)`: is there
 *  such a clip; `phrases`: the word clips, longest first. */
export function plan(text, has, phrases) {
  let t = String(text).replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
  const out = [];
  next: while (t) {
    const sp = t.match(/^\s+/);
    if (sp) { t = t.slice(sp[0].length); continue; }
    for (const [re, s] of PAUSE) {
      const m = t.match(re);
      if (m) { if (typeof out[out.length - 1] === 'number') out[out.length - 1] = Math.max(s, out[out.length - 1]); else if (out.length) out.push(s); t = t.slice(m[0].length); continue next; }
    }
    let m = t.match(/^(\d{1,2}:\d\d) ([ap])m\b/), keys = null;
    if (m) keys = [m[1] + ' ' + m[2] + 'm'];
    if (!m) for (const p of phrases) if (t.startsWith(p) && !/^[a-z0-9']/.test(t.slice(p.length))) { m = [p]; keys = [p]; break; }
    if (!m && (m = t.match(/^\d(?: \d)+\b/))) keys = number(m[0].replace(/ /g, ''));
    if (!m && (m = t.match(/^(\d{1,2})\.(\d) hours\b/))) keys = m[2] === '0' ? ['n' + m[1], 'hours'] : ['n' + m[1], 'point ' + m[2] + ' hours'];
    if (!m && (m = t.match(/^\d+\b(?![:.]\d)/))) keys = number(m[0]);
    if (!keys || !keys.every(has)) return null;
    out.push(...keys);
    t = t.slice(m[0].length);
  }
  while (typeof out[out.length - 1] === 'number') out.pop();
  return out.length ? out : null;
}

let index = null;           // { file, at: Map key -> [offset, length], phrases }
export function load() {
  return index = index || fetch(new URL('clips.json', BASE), { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('clips ' + r.status); return r.json(); }).then(j => {
    const at = new Map();
    let p = 0;
    for (const [k, n] of j.clips) { at.set(k, [p, n]); p += n; }
    return { file: new URL(j.file, BASE).href, at, phrases: j.clips.map(c => c[0]).filter(k => !/^([ns]\d+|\d+:\d\d [ap]m)$/.test(k)).sort((a, b) => b.length - a.length) };
  }).catch(e => { index = null; throw e; });
}

const RATE = 24000;
const clips = new Map();    // key -> Promise of its samples
/** One part of the recordings. A weak signal gets a second try. */
async function part(x, from, n) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(x.file, { headers: { Range: `bytes=${from}-${from + n - 1}` } });
      if (!r.ok) throw Object.assign(new Error('clip ' + r.status), { gone: r.status === 404 });
      let b = await r.arrayBuffer();
      if (r.status !== 206) b = b.slice(from, from + n);
      if (b.byteLength !== n) throw new Error('clip cut off');
      return b;
    } catch (e) { if (e.gone || i) throw e; await new Promise(ok => setTimeout(ok, 300)); }
  }
}
function clip(x, key) {
  if (!clips.has(key)) clips.set(key, (async () => {
    const [from, n] = x.at.get(key);
    const b = await part(x, from, n);
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;       // decodes only: the mic's sound is left alone
    const a = (await new AC(1, 1, RATE).decodeAudioData(b)).getChannelData(0);
    let i = 0, e = a.length;                                // the format adds silence at both ends
    while (i < e && Math.abs(a[i]) < .006) i++;
    while (e > i && Math.abs(a[e - 1]) < .006) e--;
    return a.slice(Math.max(0, i - 240), Math.min(a.length, e + 480));
  })().catch(e => { clips.delete(key); throw e; }));
  return clips.get(key);
}

/** The words nearly every answer has, before the first one is needed. */
const OFTEN = ['run', 'starts at', 'finishes at', 'pay', 'route', 'routes', 'block', 'bus', 'pull out', 'pull in', 'route change', 'relief', 'from', 'and', 'on time', 'minutes late', 'is on route', 'by the paddle, this is run', 'it starts at', 'is currently offline', 'has no run', 'today', 'which run number'];
export const ready = depot => load().then(x => Promise.all([...OFTEN, String(depot || '').toLowerCase()].filter(k => x.at.has(k)).map(k => clip(x, k).catch(() => {}))));

/** The whole text as one sound file (a Blob), or null if a word has no clip. An app left open over an
 *  update asks for recordings that are gone by then: it gets the new list and tries again. */
export async function sound(text) {
  try { return await make(text); } catch (e) { if (!e.gone) throw e; index = null; return make(text); }
}
async function make(text) {
  const x = await load(), p = plan(text, k => x.at.has(k), x.phrases);
  if (!p) return null;
  const parts = await Promise.all(p.map(k => typeof k === 'number' ? new Float32Array(Math.round(k * RATE)) : clip(x, k)));
  const gap = new Float32Array(RATE * .015), all = [new Float32Array(RATE * .12)];
  for (const a of parts) all.push(a, gap);
  all.push(new Float32Array(RATE * .2));
  const n = all.reduce((s, a) => s + a.length, 0), v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const a of all) for (const s of a) { v.setInt16(o, Math.max(-1, Math.min(1, s)) * 32767, true); o += 2; }
  return new Blob([v.buffer], { type: 'audio/wav' });
}
