import test from 'node:test';
import assert from 'node:assert/strict';
import { Metronome } from '../public/js/metronome.js';
import { Recorder, playPiece } from '../public/js/midi.js';

// ---- fakes: a controllable clock, audio output and interval timers
function fakeAudio() {
  let t = 0;
  const a = { clicks: [], tones: [], buses: [], now: () => t, advance: (s) => { t += s; } };
  a.createBus = () => { const b = { gain: { value: 1 }, connected: true, disconnect() { b.connected = false; } }; a.buses.push(b); return b; };
  a.click = (time, accent, bus) => a.clicks.push({ time, accent, bus });
  a.tone = (time, midi, dur, vol, bus) => a.tones.push({ time, midi, bus });
  return a;
}
function fakeTimers() {
  let id = 0; const fns = new Map();
  return { setInterval: (fn) => { fns.set(++id, fn); return id; }, clearInterval: (i) => fns.delete(i), tick: () => [...fns.values()].forEach((f) => f()), count: () => fns.size };
}
const run = (audio, timers, seconds, step = 0.025) => { for (let i = 0; i < Math.round(seconds / step); i++) { audio.advance(step); timers.tick(); } };
const metro = (over = {}) => {
  const audio = fakeAudio(), timers = fakeTimers();
  let on = true;
  const m = new Metronome({ audio, tempo: 120, beatsPerBar: 4, startAt: 1, downbeatBeat: 4, lastBeat: 11, isOn: () => on, timers, ...over }).start();
  return { audio, timers, m, set: (v) => { on = v; m.refresh(); } };
};

test('metronome OFF is silent for the whole run, count-in included', () => {
  const { audio, timers, set } = metro();
  set(false);
  run(audio, timers, 10);
  assert.equal(audio.clicks.length, 0);
});

test('metronome ON clicks on every beat of the count-in and the piece, accenting each bar', () => {
  const { audio, timers } = metro();
  run(audio, timers, 8);
  assert.equal(audio.clicks.length, 12);
  audio.clicks.forEach((c, k) => assert.ok(Math.abs(c.time - (1 + k * 0.5)) < 1e-9, `beat ${k} at ${c.time}`));
  assert.deepEqual(audio.clicks.map((c) => c.accent).map((x, k) => (x ? k : -1)).filter((k) => k >= 0), [0, 4, 8], 'accent on count-in beat 1 and on every bar downbeat');
});

test('switching it off mid-run silences it at once and no later click is ever scheduled', () => {
  const { audio, timers, m, set, } = metro({ lastBeat: Infinity });
  run(audio, timers, 3);
  const before = audio.clicks.length;
  assert.ok(before >= 4);
  set(false);
  assert.equal(m.bus.gain.value, 0, 'what is already queued is muted immediately');
  run(audio, timers, 10);
  assert.equal(audio.clicks.length, before, 'no click scheduled after switching off');
});

test('even if refresh() is never called, the off setting is honoured at scheduling time', () => {
  const audio = fakeAudio(), timers = fakeTimers();
  let on = true;
  new Metronome({ audio, tempo: 120, beatsPerBar: 4, startAt: 0, isOn: () => on, timers }).start();
  run(audio, timers, 2);
  const n = audio.clicks.length;
  on = false;
  run(audio, timers, 5);
  assert.equal(audio.clicks.length, n);
});

test('switching back on resumes on the beat grid without a catch-up burst', () => {
  const { audio, timers, set } = metro({ lastBeat: Infinity });
  run(audio, timers, 2); set(false); run(audio, timers, 3);
  const n = audio.clicks.length;
  const toggledAt = audio.now();
  set(true);
  assert.equal(audio.buses[0].gain.value, 1);
  run(audio, timers, 2);
  const later = audio.clicks.slice(n);
  assert.ok(later.length >= 3 && later.length <= 5);
  for (const c of later) {
    assert.ok(c.time >= toggledAt - 0.05, 'never replays beats from while it was off');
    assert.ok(Math.abs(((c.time - 1) / 0.5) - Math.round((c.time - 1) / 0.5)) < 1e-9, 'stays on the original beat grid');
  }
});

test('clicks are only queued a short time ahead (so Off/Stop can take effect)', () => {
  const { audio, timers, m } = metro({ lastBeat: Infinity });
  for (let i = 0; i < 400; i++) {
    audio.advance(0.025); timers.tick();
    for (const c of audio.clicks) assert.ok(c.time <= audio.now() + m.lookahead + 1e-9);
  }
});

test('stop() clears the timer, mutes and disconnects, and nothing more is scheduled', () => {
  const { audio, timers, m } = metro({ lastBeat: Infinity });
  run(audio, timers, 1);
  const n = audio.clicks.length;
  m.stop();
  assert.equal(timers.count(), 0);
  assert.equal(audio.buses[0].connected, false);
  assert.equal(audio.buses[0].gain.value, 0);
  assert.equal(Metronome.active.has(m), false);
  m.tick(); run(audio, timers, 3);
  assert.equal(audio.clicks.length, n);
  m.stop(); // safe to call twice
});

test('after a long stall it does not replay the missed beats in a burst', () => {
  const { audio, timers } = metro({ lastBeat: Infinity });
  run(audio, timers, 1);
  const n = audio.clicks.length;
  audio.advance(10); timers.tick();
  assert.ok(audio.clicks.length - n <= 1);
});

test('refreshAll() mutes every running metronome when the checkbox changes', () => {
  const a = metro(), b = metro();
  let on = true;
  a.m.isOn = () => on; b.m.isOn = () => on;
  on = false; Metronome.refreshAll();
  assert.deepEqual([a.audio.buses[0].gain.value, b.audio.buses[0].gain.value], [0, 0]);
  on = true; Metronome.refreshAll();
  assert.deepEqual([a.audio.buses[0].gain.value, b.audio.buses[0].gain.value], [1, 1]);
  a.m.stop(); b.m.stop();
});

test('a finished run releases its timer', () => {
  const { audio, timers } = metro({ lastBeat: 3 });
  run(audio, timers, 5);
  assert.equal(timers.count(), 0);
});

// ---- Recorder: the exact bug report (metronome kept playing after being switched off)
function recorderRig(extra = {}) {
  const audio = fakeAudio(), timers = fakeTimers();
  const input = { onNote: () => () => {} };
  const rec = new Recorder(input, { audio: () => audio, timers, perfNow: () => audio.now() * 1000 });
  const base = { tempo: 120, beatsPerBar: 4, countInBeats: 4, totalBeats: 8, onBeat() {} };
  return { audio, timers, rec, start: (o) => rec.start({ ...base, ...extra, ...o }) };
}

test('Recorder with the metronome off: not one click, not even in the count-in', () => {
  const { audio, timers, start } = recorderRig();
  start({ metronome: false });
  run(audio, timers, 8);
  assert.equal(audio.clicks.length, 0);
});

test('Recorder with the metronome on: count-in + every beat of the piece', () => {
  const { audio, timers, start } = recorderRig();
  start({ metronome: () => true });
  run(audio, timers, 8);
  assert.equal(audio.clicks.length, 12);
});

test('Recorder: switching the metronome off mid-take stops the clicking', () => {
  const { audio, timers, start } = recorderRig();
  let on = true;
  start({ metronome: () => on, totalBeats: 64 });
  run(audio, timers, 4);
  const n = audio.clicks.length;
  assert.ok(n >= 5);
  on = false; Metronome.refreshAll();
  assert.equal(audio.buses[0].gain.value, 0);
  run(audio, timers, 10);
  assert.equal(audio.clicks.length, n);
});

test('Recorder: pressing Stop silences the click immediately and releases everything', () => {
  const { audio, timers, rec, start } = recorderRig();
  let stops = 0;
  start({ metronome: () => true, totalBeats: 64, onStop: () => { stops++; } });
  run(audio, timers, 3);
  const n = audio.clicks.length;
  rec.stop();
  assert.equal(stops, 1);
  assert.equal(audio.buses[0].connected, false, 'queued clicks are cut off');
  assert.equal(timers.count(), 0, 'no timers left running');
  run(audio, timers, 10);
  assert.equal(audio.clicks.length, n);
  assert.equal(rec.stop(), null, 'a second stop is harmless');
});

test('Recorder: reaching the end of the piece stops the metronome by itself', () => {
  const { audio, timers, rec, start } = recorderRig();
  let stops = 0;
  start({ metronome: () => true, onStop: () => { stops++; } });
  run(audio, timers, 12);
  assert.equal(stops, 1);
  assert.equal(rec.active, null);
  assert.equal(timers.count(), 0);
  assert.equal(audio.clicks.length, 12);
});

test('Recorder: a plain boolean still works, and a free take keeps clicking until stopped', () => {
  const off = recorderRig(); off.start({ metronome: false }); run(off.audio, off.timers, 6); assert.equal(off.audio.clicks.length, 0);
  const free = recorderRig();
  free.start({ metronome: true, totalBeats: undefined });
  run(free.audio, free.timers, 45);
  assert.ok(free.audio.clicks.length > 70, `free take stopped clicking at ${free.audio.clicks.length}`);
  free.rec.stop();
  assert.equal(free.timers.count(), 0);
});

// ---- Listen (playPiece) used to click on every beat no matter what the checkbox said
const song = {
  title: 's', key: 'C', timeSignature: [4, 4], tempo: 120, chords: [],
  measures: [0, 1].map(() => ({ treble: [{ beat: 0, duration: 4, pitches: [64, 67] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] })),
};
function listenRig(opts) {
  const audio = fakeAudio(), timers = fakeTimers();
  let done = 0;
  const stop = playPiece(song, { onDone: () => { done++; }, ...opts }, { audio: () => audio, timers, perfNow: () => audio.now() * 1000 });
  return { audio, timers, stop, done: () => done };
}

test('Listen with the metronome off plays the music but no clicks', () => {
  const { audio, timers } = listenRig({ metronome: () => false });
  run(audio, timers, 6);
  assert.equal(audio.clicks.length, 0);
  assert.equal(audio.tones.length, 6, '3 notes in each of 2 bars');
});

test('Listen with the metronome on clicks every beat; switching it off mid-way stops it', () => {
  const full = listenRig({ metronome: () => true });
  run(full.audio, full.timers, 6);
  assert.equal(full.audio.clicks.length, 8);

  let on = true;
  const part = listenRig({ metronome: () => on });
  run(part.audio, part.timers, 1.2);
  const n = part.audio.clicks.length;
  assert.ok(n >= 2 && n < 8);
  on = false; Metronome.refreshAll();
  run(part.audio, part.timers, 6);
  assert.equal(part.audio.clicks.length, n);
});

test('Listen: Stop cuts off music and clicks, ends once; the natural end also ends once', () => {
  const a = listenRig({ metronome: true });
  run(a.audio, a.timers, 1);
  a.stop();
  assert.equal(a.done(), 1);
  assert.ok(a.audio.buses.every((b) => !b.connected), 'everything already scheduled is silenced');
  assert.equal(a.timers.count(), 0);
  a.stop(); assert.equal(a.done(), 1);

  const b = listenRig({ metronome: true });
  run(b.audio, b.timers, 8);
  assert.equal(b.done(), 1);
  assert.equal(b.timers.count(), 0);
});

test('Listen: the playhead and lights follow the sound as heard, after the speaker delay', () => {
  const seen = (latency) => {
    const audio = fakeAudio(), timers = fakeTimers();
    if (latency !== undefined) audio.latency = () => latency;
    const beats = [];
    playPiece(song, { onBeat: (b) => beats.push({ at: audio.now(), b }) }, { audio: () => audio, timers, perfNow: () => audio.now() * 1000 });
    run(audio, timers, 2);
    // the first moment beat 1 (the second note of the bar) is reached
    return beats.find((x) => x.b >= 1).at;
  };
  const noDelay = seen(0);
  assert.ok(Math.abs(noDelay - 0.6) < 0.03, `beat 1 at 120 BPM: 0.1 s lead-in + 0.5 s, got ${noDelay}`);
  assert.ok(Math.abs(seen(0.2) - (noDelay + 0.2)) < 0.03, 'with 200 ms of output delay the lights wait 200 ms too');
});
