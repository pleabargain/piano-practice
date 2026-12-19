// Durations and positions are measured in quarter-note beats.
export const ALLOWED_DURATIONS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
export const TIME_SIGNATURES = [[4, 4], [3, 4], [2, 4]];

const NAMES = { 0.25: 'sixteenth', 0.5: 'eighth', 0.75: 'dotted eighth', 1: 'quarter', 1.5: 'dotted quarter', 2: 'half', 3: 'dotted half', 4: 'whole' };

export const barLength = (ts) => (ts[0] * 4) / ts[1];

// A "rhythm figure" names a note by its length and where it falls in the beat,
// e.g. "eighth off-beat" (syncopation) or "dotted quarter on-beat".
export function figureOf(beatInBar, duration) {
  const frac = beatInBar - Math.floor(beatInBar);
  const pos = frac === 0 ? 'on-beat' : frac === 0.5 ? 'off-beat' : 'sub-beat';
  return `${NAMES[duration] || duration + '-beat'} ${pos}`;
}

// Split a span (beats) that starts at `start` into allowed durations, largest first.
export function splitSpan(length) {
  const out = [];
  let left = length;
  const sizes = [...ALLOWED_DURATIONS].sort((a, b) => b - a);
  while (left > 1e-9) {
    const d = sizes.find((s) => s <= left + 1e-9);
    if (!d) break;
    out.push(d);
    left -= d;
  }
  return out;
}

export const round = (n, p = 1000) => Math.round(n * p) / p;
