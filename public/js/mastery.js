// Tracks runs of an exercise. "Mastered" = the last N runs in a row were all clean.
// What "clean" means is decided by the caller: play-along = no wrong notes, recording = score >= pass mark.
export class Mastery {
  constructor() { this.reset(); }
  reset() { this.runs = 0; this.streak = 0; this.history = []; }
  finish({ clean, label = '' }) {
    this.runs += 1;
    this.streak = clean ? this.streak + 1 : 0;
    this.history.push({ run: this.runs, clean: !!clean, label });
    return { run: this.runs, clean: !!clean, streak: this.streak };
  }
  // What to do after a run: 'mastered' (stop, celebrate) | 'repeat' (start the next run) | 'stop' (loop is off)
  next({ loop, target }) { return this.isMastered(target) ? 'mastered' : loop ? 'repeat' : 'stop'; }
  isMastered(target) { return this.streak >= target; }
  dots(target) { return Array.from({ length: target }, (_, k) => (k < Math.min(this.streak, target) ? '●' : '○')).join(' '); }
}

// Is a recorded take a clean run? Timing (score >= pass mark), keys (no wrong keys), notes (none
// missed) and chords (every chord complete; with shape 'written' also the written inversion and
// octave) must all be right. Returns { clean, reasons: [what still needs work] }.
export function recordClean(analysis, { pass, shape = 'any' }) {
  const s = analysis.summary;
  const v = (analysis.voicing && analysis.voicing.summary) || null;
  const reasons = [];
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (s.overall < pass) reasons.push(`score ${s.overall}% (needs ${pass}%)`);
  const wrong = v ? v.wrongKeys : s.wrong;
  if (wrong) reasons.push(plural(wrong, 'wrong key'));
  if (s.missed) reasons.push(plural(s.missed, 'missed note'));
  if (shape === 'written' && v) {
    if (v.otherInversion) reasons.push(`${plural(v.otherInversion, 'chord')} in another inversion`);
    const octave = v.wrongOctaveOutsideInversion ?? v.wrongOctave;
    if (octave) reasons.push(`${plural(octave, 'key')} in the wrong octave`);
  }
  return { clean: reasons.length === 0, reasons };
}
