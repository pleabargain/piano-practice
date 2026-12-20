// A metronome that asks "is it on?" every time it schedules a click, and only schedules a short
// window ahead. Turning it off (or stopping) therefore takes effect immediately, instead of the
// whole run's clicks having been queued up front.
//
// audio: { now(): seconds, createBus(): {gain:{value}, disconnect()}, click(time, accent, bus) }
export class Metronome {
  static active = new Set();
  // call when the user flips the checkbox: mutes/unmutes every running metronome right away
  static refreshAll() { for (const m of Metronome.active) m.refresh(); }

  constructor({ audio, tempo, beatsPerBar, startAt, downbeatBeat = 0, lastBeat = Infinity, isOn, timers = globalThis, lookahead = 0.15, intervalMs = 25 }) {
    Object.assign(this, { audio, beatsPerBar, startAt, downbeatBeat, lastBeat, isOn, timers, lookahead, intervalMs });
    this.beatSec = 60 / tempo;
    this.next = 0;
    this.stopped = false;
    this.timer = null;
    this.bus = null;
  }

  start() {
    this.bus = this.audio.createBus();
    this.refresh();
    Metronome.active.add(this);
    this.timer = this.timers.setInterval(() => this.tick(), this.intervalMs);
    this.tick();
    return this;
  }

  tick() {
    if (this.stopped) return;
    const now = this.audio.now();
    const horizon = now + this.lookahead;
    while (this.next <= this.lastBeat) {
      const t = this.startAt + this.next * this.beatSec;
      if (t >= horizon) break;
      // beats that are already well in the past (tab was asleep) are skipped, never replayed in a burst
      if (t >= now - 0.05 && this.isOn()) {
        const rel = this.next - this.downbeatBeat;
        this.audio.click(t, ((rel % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar === 0, this.bus);
      }
      this.next++;
    }
    if (this.next > this.lastBeat && this.timer !== null) { this.timers.clearInterval(this.timer); this.timer = null; }
  }

  // mute/unmute what is already queued in the lookahead window
  refresh() { if (this.bus && !this.stopped) this.bus.gain.value = this.isOn() ? 1 : 0; }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer !== null) { this.timers.clearInterval(this.timer); this.timer = null; }
    if (this.bus) { this.bus.gain.value = 0; this.bus.disconnect(); }
    Metronome.active.delete(this);
  }
}
