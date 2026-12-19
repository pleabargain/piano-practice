// Web MIDI input, computer-keyboard fallback, metronome and recorder.

export class MidiError extends Error {
  constructor(message, hint) { super(message); this.hint = hint; }
}

const KEYMAP = { a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72, o: 73, l: 74, p: 75, ';': 76, z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59 };
export const KEYBOARD_HELP = 'Computer keyboard: A S D F G H J K = C D E F G A B C (W E T Y U = black keys); Z X C V B N M = lower octave.';

let audio;
export function audioCtx() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new MidiError('This browser has no Web Audio support, so the metronome and playback are unavailable.', 'Use a current version of Chrome, Edge, Firefox or Safari.');
    audio = new AC();
  }
  if (audio.state === 'suspended') audio.resume();
  return audio;
}

export function click(ctx, when, accent, dest = ctx.destination) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1500 : 1000;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(accent ? 0.6 : 0.35, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
  o.connect(g).connect(dest);
  o.start(when); o.stop(when + 0.08);
}

export function tone(ctx, when, midi, dur, vol = 0.12, dest = ctx.destination) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'triangle';
  o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vol, when + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.08, dur));
  o.connect(g).connect(dest);
  o.start(when); o.stop(when + Math.max(0.1, dur) + 0.05);
}

export class NoteInput {
  constructor() {
    this.listeners = new Set();
    this.access = null;
    this.selected = null; // port id, or null = every device
    this.keysDown = new Set();
    this.openErrors = new Map(); // port id -> why opening failed
    this.onChange = null; // (report) => void, whenever devices/permission change
    this.onActivity = null; // ({device, kind}) => void, for any incoming MIDI message
    this._bindKeyboard();
  }

  onNote(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  // lets on-screen keys use exactly the same path as a real keyboard
  inject(type, note) { this._emit(type, note, type === 'on' ? 90 : 0, performance.now()); }
  _emit(type, note, velocity, time) { for (const fn of this.listeners) fn({ type, note, velocity, time }); }

  static get supported() { return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'; }

  // 'granted' | 'prompt' | 'denied' | 'unknown'
  static async permission() {
    try { return (await navigator.permissions.query({ name: 'midi' })).state; } catch { return 'unknown'; }
  }

  // Snapshot of everything the browser knows, for the diagnostics panel.
  report() {
    const list = (map) => (map ? [...map.values()].map((p) => ({ id: p.id, name: p.name || '(unnamed device)', manufacturer: p.manufacturer || '', state: p.state, connection: p.connection, error: this.openErrors.get(p.id) || null })) : []);
    return {
      supported: NoteInput.supported,
      secure: window.isSecureContext,
      accessGranted: !!this.access,
      inputs: list(this.access && this.access.inputs),
      outputs: list(this.access && this.access.outputs),
    };
  }

  /**
   * Ask the browser for MIDI access and open every input.
   * Never throws just because no keyboard is present: it returns report() so the UI can explain.
   * It throws MidiError only for problems that make MIDI impossible (unsupported, insecure page, blocked).
   * { fresh: true } drops the old session first, which forces Chrome to re-scan USB devices.
   */
  async connect({ waitMs = 2500, fresh = false } = {}) {
    if (!NoteInput.supported) {
      throw new MidiError('This browser does not support Web MIDI, so a MIDI keyboard cannot be used.', 'Use Chrome or Edge (Safari has no Web MIDI; Firefox needs a MIDI permission prompt). The computer-keyboard fallback still works.');
    }
    if (!window.isSecureContext) {
      throw new MidiError(`Browsers only allow MIDI on https or localhost, but this page is on ${location.origin}.`, 'Open the app at http://localhost:3000 (not the computer\'s network address).');
    }
    if (fresh && this.access) {
      for (const i of this.access.inputs.values()) { i.onmidimessage = null; try { await i.close(); } catch { /* already closed */ } }
      this.access.onstatechange = null;
      this.access = null;
      this.openErrors.clear();
    }
    if (!this.access) {
      try {
        this.access = await navigator.requestMIDIAccess({ sysex: false });
      } catch (e) {
        const denied = e && (e.name === 'SecurityError' || e.name === 'NotAllowedError');
        throw new MidiError(denied ? 'MIDI access is blocked for this page.' : `The browser could not start MIDI (${(e && (e.message || e.name)) || e}).`,
          denied ? 'Click the lock/tune icon left of the address bar, set "MIDI devices" to Allow, then press Rescan (or reload). Also check chrome://settings/content/midiDevices.' : 'Close other programs that use the keyboard (DAWs, manufacturer software, other browser tabs), re-plug it, then press Rescan.');
      }
      this.access.onstatechange = () => { this._refresh(); };
    }
    await this._refresh();
    // Chrome fills the port list asynchronously, and USB devices can take a moment: wait for them.
    const deadline = performance.now() + waitMs;
    while (!this._connectedInputs().length && performance.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      await this._refresh();
    }
    return this.report();
  }

  _connectedInputs() { return this.access ? [...this.access.inputs.values()].filter((i) => i.state === 'connected') : []; }

  async _refresh() {
    if (!this.access) return;
    for (const input of this.access.inputs.values()) {
      input.onmidimessage = (m) => this._onMessage(input, m);
      if (input.state === 'connected' && input.connection !== 'open') {
        // open() reports why a device cannot be used, e.g. another app already holds it.
        try { await input.open(); this.openErrors.delete(input.id); } catch (e) { this.openErrors.set(input.id, (e && (e.message || e.name)) || 'the browser refused to open it'); }
      }
    }
    if (this.selected && !this.access.inputs.has(this.selected)) this.selected = null;
    this.onChange && this.onChange(this.report());
  }

  _onMessage(input, m) {
    const [status, note = 0, vel = 0] = m.data;
    if (status === 0xf8 || status === 0xfe) return; // clock / active sensing: not playing
    const cmd = status & 0xf0;
    const kind = cmd === 0x90 && vel > 0 ? 'note-on' : cmd === 0x80 || cmd === 0x90 ? 'note-off' : 'other';
    this.onActivity && this.onActivity({ device: input.name, kind, note });
    if (this.selected && this.selected !== input.id) return;
    if (kind === 'note-on') this._emit('on', note, vel, m.timeStamp);
    else if (kind === 'note-off') this._emit('off', note, 0, m.timeStamp);
  }

  _bindKeyboard() {
    const target = (e) => /^(input|textarea|select)$/i.test(e.target.tagName);
    window.addEventListener('keydown', (e) => {
      if (target(e) || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const n = KEYMAP[e.key.toLowerCase()];
      if (n === undefined || this.keysDown.has(n)) return;
      this.keysDown.add(n); this._emit('on', n, 90, performance.now());
    });
    window.addEventListener('keyup', (e) => {
      const n = KEYMAP[e.key.toLowerCase()];
      if (n === undefined || !this.keysDown.has(n)) return;
      this.keysDown.delete(n); this._emit('off', n, 0, performance.now());
    });
  }
}

// Records notes relative to the downbeat of bar 1 (after the count-in).
export class Recorder {
  constructor(input) { this.input = input; this.active = null; }
  noteCount() { return this.active ? this.active.events.length : 0; }

  start({ tempo, beatsPerBar, countInBeats, totalBeats, metronome, onBeat, onStop }) {
    if (this.active) throw new MidiError('A recording is already running.', 'Stop it first.');
    const ctx = audioCtx();
    const beatSec = 60 / tempo;
    const t0Audio = ctx.currentTime + 0.15;
    const downbeatPerf = performance.now() + (t0Audio - ctx.currentTime) * 1000 + countInBeats * beatSec * 1000;
    const total = countInBeats + (totalBeats ?? 0);
    const scheduled = totalBeats === undefined ? countInBeats + 64 : total;
    for (let i = 0; i < scheduled; i++) {
      const inCount = i < countInBeats;
      if (metronome || inCount) click(ctx, t0Audio + i * beatSec, (i - (inCount ? 0 : countInBeats)) % beatsPerBar === 0 || (inCount && i === 0));
    }
    const rec = { events: [], open: new Map(), startedAt: new Date().toISOString(), downbeatPerf, timers: [], onStop };
    rec.unsub = this.input.onNote((e) => {
      if (e.time < downbeatPerf - countInBeats * beatSec * 1000) return;
      const t = e.time - downbeatPerf;
      if (e.type === 'on') {
        const ev = { note: e.note, velocity: e.velocity, onMs: Math.round(t * 10) / 10, offMs: null };
        rec.open.set(e.note, ev); rec.events.push(ev);
      } else {
        const ev = rec.open.get(e.note);
        if (ev) { ev.offMs = Math.max(ev.onMs, Math.round(t * 10) / 10); rec.open.delete(e.note); }
      }
    });
    // beat callbacks for the UI (count-in display and playhead)
    let i = 0;
    const tick = () => {
      const elapsedBeats = (performance.now() - (downbeatPerf - countInBeats * beatSec * 1000)) / (beatSec * 1000);
      onBeat && onBeat(elapsedBeats - countInBeats, elapsedBeats < countInBeats);
      i++;
      if (totalBeats !== undefined && elapsedBeats >= total + 1) this.stop();
    };
    rec.timers.push(setInterval(tick, 40));
    this.active = rec;
    void i;
  }

  stop() {
    const rec = this.active;
    if (!rec) return null;
    this.active = null;
    rec.unsub();
    rec.timers.forEach(clearInterval);
    const now = performance.now() - rec.downbeatPerf;
    for (const ev of rec.open.values()) ev.offMs = Math.max(ev.onMs, now);
    const events = rec.events.filter((e) => e.offMs !== null);
    const result = { events, startedAt: rec.startedAt };
    rec.onStop && rec.onStop(result);
    return result;
  }
}

export function playPiece(piece, { onBeat, onDone } = {}) {
  const ctx = audioCtx();
  const beatSec = 60 / piece.tempo;
  const len = (piece.timeSignature[0] * 4) / piece.timeSignature[1];
  const t0 = ctx.currentTime + 0.1;
  const bus = ctx.createGain();
  bus.connect(ctx.destination);
  piece.measures.forEach((m, bi) => {
    for (const hand of ['treble', 'bass']) for (const ev of m[hand]) for (const p of ev.pitches) tone(ctx, t0 + (bi * len + ev.beat) * beatSec, p, ev.duration * beatSec * 0.95, hand === 'bass' ? 0.16 : 0.09, bus);
    for (let b = 0; b < len; b++) click(ctx, t0 + (bi * len + b) * beatSec, b === 0, bus);
  });
  const total = piece.measures.length * len;
  const startPerf = performance.now() + 100;
  const timer = setInterval(() => {
    const beats = (performance.now() - startPerf) / (beatSec * 1000);
    if (beats >= total) { clearInterval(timer); onDone && onDone(); return; }
    if (beats >= 0) onBeat && onBeat(beats);
  }, 40);
  return () => { clearInterval(timer); bus.disconnect(); onDone && onDone(); };
}
