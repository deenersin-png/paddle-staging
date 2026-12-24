// Scheduled miles of a run (data/<slug>/miles.json, made by tools/run-miles.py).
// In-service miles only; pull out / pull in deadhead is not in the GTFS feed.
import { PADDLE_BASE, alternateSlug } from './pa-schedule.js';

const cache = new Map();

/** The depot's miles file, or null when it has none (cached, never throws). */
export function loadMiles(slug) {
  if (!slug) return Promise.resolve(null);
  if (!cache.has(slug)) {
    cache.set(slug, fetch(PADDLE_BASE + slug + '/miles.json')
      .then(r => (r.ok ? r.json() : null)).catch(() => null));
  }
  return cache.get(slug);
}

/** The miles file a run is in: an alternate run's is with its alternate paddle. */
export async function loadMilesFor(run) {
  if (!run || !run.slug) return null;
  return loadMiles(run.dayType === 'alternate' ? await alternateSlug(run.slug) : run.slug);
}

/** Total scheduled miles of a normalised run (pieces missing from the feed add nothing). */
export function milesOfRun(run, miles) {
  if (!run || !miles || !run.pieces) return 0;
  const day = miles[String(run.dayType || '').toLowerCase()];
  if (!day) return 0;
  let mi = 0;
  for (const p of run.pieces) {
    const m = day[[p.block, p.startClock, p.endClock].map(v => String(v || '').trim()).join('|')];
    if (m) mi += m.mi;
  }
  return mi;
}
