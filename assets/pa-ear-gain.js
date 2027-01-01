// Makes a far voice as loud as a near one for the app's own listener (pa-ear.js).
// The phone is often on a dashboard or at arm's length, and the recognizer hears a
// quiet voice badly as soon as there is some noise (computer voices across a room: 0
// of 40 questions without this, 28 of 40 with it).
//
//   const g = gain();  g(samples) -> { level, loud }   changes the samples in place
//        level  how loud the voice is, 0..1, without the steady noise
//        loud   someone is speaking, as far as loudness tells
//   g.peak, g.noise   the loudest sound so far and the steady noise, before the change
const TARGET = .3;          // the loudest sound goes here (1 = full scale)
const NOISE = .12;          // and steady noise no higher than this
const MOST = 40;
export function gain() {
  let top = 0, by = 0;
  const g = d => {
    let m = 0;
    for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
    if (!m) return { level: 0, loud: false };
    top = Math.max(m, top * .99);
    g.peak = Math.max(g.peak, m);
    g.noise = m < g.noise || !g.noise ? m : g.noise * 1.01;
    // Down at once, or it gets too loud; up within one piece of sound.
    const to = Math.min(MOST, TARGET / top, NOISE / g.noise), from = !by || to < by ? to : by;
    for (let i = 0; i < d.length; i++) d[i] *= from + (to - from) * i / d.length;
    by = to;
    return { level: Math.max(0, m - g.noise * 1.5) * to / TARGET, loud: m > Math.max(.002, g.peak * .15, g.noise * 2.5) };
  };
  g.peak = g.noise = 0;
  return g;
}
