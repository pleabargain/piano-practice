import { ApiError } from './errors.js';
import { barLength, splitSpan, round } from './rhythm.js';

const GRID = 0.5; // quantize to eighth notes
const q = (x) => Math.round(x / GRID) * GRID;

// Turn a recording into notation: notes >= middle C go to the treble staff, the rest to bass.
export function recordingToPiece(rec, { timeSignature = [4, 4], key = 'C', title } = {}) {
  if (!rec.events.length) {
    throw new ApiError(422, 'recording_empty', 'This recording has no notes, so there is nothing to turn into sheet music.', { hint: 'Record a take with at least one note first.' });
  }
  const beatMs = 60000 / rec.tempo;
  const len = barLength(timeSignature);
  const evs = rec.events.map((e) => ({ note: e.note, on: Math.max(0, q(e.onMs / beatMs)), held: Math.max(GRID, q((e.offMs - e.onMs) / beatMs)) }));
  const last = Math.max(...evs.map((e) => e.on));
  const bars = Math.min(64, Math.max(1, Math.ceil((last + GRID) / len)));
  if (last >= 64 * len) throw new ApiError(422, 'recording_too_long', 'This recording is longer than 64 bars and cannot be notated.', { hint: 'Record a shorter take.' });

  const measures = Array.from({ length: bars }, () => ({ treble: [], bass: [] }));
  for (const hand of ['treble', 'bass']) {
    const mine = evs.filter((e) => (hand === 'treble' ? e.note >= 60 : e.note < 60));
    const clusters = new Map();
    for (const e of mine) {
      const c = clusters.get(e.on) || { on: e.on, pitches: new Set(), held: 0 };
      c.pitches.add(e.note);
      c.held = Math.max(c.held, e.held);
      clusters.set(e.on, c);
    }
    const list = [...clusters.values()].sort((a, b) => a.on - b.on);
    for (let b = 0; b < bars; b++) {
      const out = measures[b][hand];
      const start = b * len;
      let cursor = 0;
      const push = (span, pitches) => {
        for (const d of splitSpan(span)) { out.push({ beat: round(cursor), duration: d, pitches: [...pitches].sort((x, y) => x - y) }); cursor += d; }
      };
      const inBar = list.filter((c) => c.on >= start && c.on < start + len);
      inBar.forEach((c, i) => {
        const at = c.on - start;
        if (at > cursor) push(at - cursor, []);
        const nextAt = i + 1 < inBar.length ? inBar[i + 1].on - start : len;
        push(Math.min(c.held, nextAt - at), c.pitches);
      });
      if (cursor < len) push(len - cursor, []);
    }
  }
  return {
    title: title || `${rec.title || 'Recording'} (notated)`,
    key, timeSignature, tempo: rec.tempo, chords: [], measures, tags: ['from-recording'],
  };
}
