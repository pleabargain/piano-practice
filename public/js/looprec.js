// Continuous loop recording: the piece repeats back to bar 1 without stopping, and one long take
// is cut into one take per pass afterwards. Pure functions, so they can be tested without a browser.

// Where the playhead is during a continuous take: pass number (0-based) and beat inside the piece.
export function loopPosition(beat, pieceBeats) {
  if (!(pieceBeats > 0)) return { pass: 0, beat: Math.max(0, beat) };
  if (beat < 0) return { pass: 0, beat };
  const pass = Math.floor(beat / pieceBeats);
  return { pass, beat: beat - pass * pieceBeats };
}

// Split events (onMs/offMs measured from the first downbeat) into passes of passMs each.
// A note played up to `leadBeats` before a pass starts belongs to that next pass (players
// often come in a hair early on bar 1). Each pass's times are shifted so bar 1 beat 1 = 0 ms,
// which is what the server expects for one take of the piece.
// Returns [{ pass, events }] for every pass that has notes, in order.
export function splitPasses(events, { passMs, beatMs, leadBeats = 0.25 }) {
  if (!(passMs > 0)) throw new Error('passMs must be a positive number');
  const lead = Math.max(0, leadBeats) * beatMs;
  const groups = new Map();
  for (const e of events) {
    const pass = Math.max(0, Math.floor((e.onMs + lead) / passMs));
    const shift = pass * passMs;
    if (!groups.has(pass)) groups.set(pass, []);
    groups.get(pass).push({ ...e, onMs: round(e.onMs - shift), offMs: round(Math.max(e.onMs, e.offMs) - shift) });
  }
  return [...groups.keys()].sort((a, b) => a - b).map((pass) => ({ pass, events: groups.get(pass).sort((a, b) => a.onMs - b.onMs) }));
}

// How much of the piece a pass covered, 0..1, given where the take stopped (in ms from the first downbeat).
export function passCoverage(pass, stoppedMs, passMs) {
  return Math.max(0, Math.min(1, (stoppedMs - pass * passMs) / passMs));
}

const round = (x) => Math.round(x * 10) / 10;
