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
