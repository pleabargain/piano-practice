// Play-along logic: turn a piece into "steps" (everything that starts at the same moment)
// and decide whether the notes the user is holding satisfy a step.
//
// Chords are judged by note NAME (pitch class), not by exact key, so ANY inversion, spacing or
// octave of the written chord is correct. The lowest note you hold is treated as the left hand
// (bass) and must be the bass note of the step; together, the notes you hold must sound every note
// name of the chord (the left-hand root counts toward the chord) and nothing outside it.

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db']);
export const pcName = (pc, key = 'C') => (FLAT_KEYS.has(key) ? FLAT : SHARP)[((pc % 12) + 12) % 12];

export function buildSteps(piece) {
  const len = (piece.timeSignature[0] * 4) / piece.timeSignature[1];
  const byStart = new Map();
  piece.measures.forEach((m, bi) => {
    for (const hand of ['treble', 'bass']) {
      m[hand].forEach((e, index) => {
        if (!e.pitches.length) return;
        const abs = bi * len + e.beat;
        if (!byStart.has(abs)) byStart.set(abs, { abs, bar: bi + 1, beat: e.beat, ids: [], pitches: new Map(), bassPitches: [], treblePcs: new Set() });
        const s = byStart.get(abs);
        s.ids.push(`${bi + 1}:${hand}:${index}`);
        for (const p of e.pitches) {
          s.pitches.set(p, s.pitches.has(p) && s.pitches.get(p) !== hand ? 'both' : hand);
          if (hand === 'bass') s.bassPitches.push(p); else s.treblePcs.add(p % 12);
        }
      });
    }
  });
  const chordAt = (abs) => {
    let cur = null;
    for (const c of piece.chords || []) if ((c.bar - 1) * len + c.beat <= abs + 1e-6) cur = c;
    return cur;
  };
  return [...byStart.values()].sort((a, b) => a.abs - b.abs).map((s) => {
    let bassPc = null;
    if (s.bassPitches.length) {
      const lowest = Math.min(...s.bassPitches);
      bassPc = lowest % 12;
      for (const p of s.bassPitches) if (p !== lowest) s.treblePcs.add(p % 12);
    }
    const chord = chordAt(s.abs);
    return { abs: s.abs, bar: s.bar, beat: s.beat, ids: s.ids, pitches: s.pitches, bassPc, treblePcs: [...s.treblePcs].sort((a, b) => a - b), chord, chordKey: chord ? `${chord.bar}:${chord.beat}` : null };
  });
}

/**
 * notes: MIDI numbers the user has pressed since this step began.
 * returns { done, wrong: [midi], missing: [{hand, pc}] }
 */
export function evaluate(step, notes) {
  const sorted = [...notes].sort((a, b) => a - b);
  const allowed = new Set(step.treblePcs);
  if (step.bassPc !== null) allowed.add(step.bassPc);
  const wrong = sorted.filter((n) => !allowed.has(n % 12));
  const missing = [];
  // the lowest note you hold is the left hand and must be the bass note...
  if (step.bassPc !== null && !(sorted.length && sorted[0] % 12 === step.bassPc)) missing.push({ hand: 'bass', pc: step.bassPc });
  // ...and every note name of the chord must be sounding somewhere (the bass note may double the chord's root).
  const have = new Set(sorted.map((n) => n % 12));
  for (const pc of step.treblePcs) if (!have.has(pc)) missing.push({ hand: 'treble', pc });
  return { done: wrong.length === 0 && missing.length === 0, wrong, missing };
}

// Plain-English instruction for a step.
export function describeStep(step, key) {
  const parts = [];
  if (step.treblePcs.length) parts.push(`right hand: ${step.treblePcs.map((p) => pcName(p, key)).join(' ')}${step.treblePcs.length > 2 ? ' (any order or inversion)' : ''}`);
  if (step.bassPc !== null) parts.push(`left hand (lowest note): ${pcName(step.bassPc, key)}`);
  return `${step.chord ? `Chord ${step.chord.symbol}: ` : ''}${parts.join(' · ')}`;
}

export function describeFeedback(res, step, key) {
  if (res.done) return 'Correct!';
  if (res.wrong.length) {
    const names = [...new Set(res.wrong.map((n) => pcName(n % 12, key)))].join(', ');
    return `${names} ${res.wrong.length > 1 ? 'are' : 'is'} not part of this chord. Let go and try again.`;
  }
  const bits = res.missing.map((m) => `${pcName(m.pc, key)} (${m.hand === 'bass' ? 'left hand, lowest note' : 'right hand'})`);
  return `Still need: ${bits.join(', ')}`;
}
