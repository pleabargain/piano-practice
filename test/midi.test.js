import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser stand-ins so public/js/midi.js can run under Node.
const listeners = {};
globalThis.window = { isSecureContext: true, addEventListener: (t, f) => { listeners[t] = f; } };
globalThis.location = { origin: 'http://localhost:3000' };
let requestMIDIAccess;
Object.defineProperty(globalThis, 'navigator', { value: { get requestMIDIAccess() { return requestMIDIAccess; } }, configurable: true });
const { NoteInput, MidiError } = await import('../public/js/midi.js');

function port(id, name, extra = {}) {
  const p = { id, name, manufacturer: 'Acme', state: 'connected', connection: 'closed', onmidimessage: null, async open() { if (extra.openFails) throw new Error(extra.openFails); this.connection = 'open'; }, async close() { this.connection = 'closed'; }, ...extra };
  return p;
}
const accessWith = (ins, outs = []) => ({ inputs: new Map(ins.map((p) => [p.id, p])), outputs: new Map(outs.map((p) => [p.id, p])), onstatechange: null });

test('unsupported browser gives a clear error', async () => {
  requestMIDIAccess = undefined;
  await assert.rejects(new NoteInput().connect(), (e) => e instanceof MidiError && /Web MIDI/.test(e.message) && Boolean(e.hint));
});

test('permission denied is explained', async () => {
  requestMIDIAccess = async () => { throw Object.assign(new Error('x'), { name: 'SecurityError' }); };
  await assert.rejects(new NoteInput().connect(), (e) => /blocked/.test(e.message) && /Allow/.test(e.hint));
});

test('finds a keyboard, opens it and forwards notes with timestamps', async () => {
  const kb = port('k1', 'Digital Piano');
  requestMIDIAccess = async () => accessWith([kb]);
  const input = new NoteInput();
  const got = [];
  input.onNote((e) => got.push(e));
  const seen = [];
  input.onActivity = (a) => seen.push(a);
  const r = await input.connect();
  assert.equal(r.inputs.length, 1);
  assert.equal(kb.connection, 'open');
  kb.onmidimessage({ data: [0x90, 60, 100], timeStamp: 1234 });
  kb.onmidimessage({ data: [0x90, 60, 0], timeStamp: 1300 }); // note-on velocity 0 = note-off
  kb.onmidimessage({ data: [0xfe], timeStamp: 1400 }); // active sensing ignored
  assert.deepEqual(got.map((e) => [e.type, e.note, e.time]), [['on', 60, 1234], ['off', 60, 1300]]);
  assert.equal(seen.length, 2);
});

test('waits for a keyboard that shows up late', async () => {
  const kb = port('k1', 'Late Piano');
  const access = accessWith([]);
  requestMIDIAccess = async () => access;
  setTimeout(() => access.inputs.set('k1', kb), 400);
  const r = await new NoteInput().connect({ waitMs: 2000 });
  assert.equal(r.inputs[0].name, 'Late Piano');
});

test('reports a device another app is holding instead of hiding it', async () => {
  requestMIDIAccess = async () => accessWith([port('k1', 'Busy Piano', { openFails: 'The port is already in use' })]);
  const r = await new NoteInput().connect({ waitMs: 200 });
  assert.match(r.inputs[0].error, /already in use/);
});

test('no devices: resolves with an empty report (UI explains) and shows outputs', async () => {
  requestMIDIAccess = async () => accessWith([], [port('o1', 'Microsoft GS Wavetable Synth')]);
  const r = await new NoteInput().connect({ waitMs: 300 });
  assert.equal(r.inputs.length, 0);
  assert.equal(r.outputs.length, 1);
});

test('hot-plugging updates the report and selecting a device filters others', async () => {
  const a = port('a', 'A'), b = port('b', 'B');
  const access = accessWith([a]);
  requestMIDIAccess = async () => access;
  const input = new NoteInput();
  const reports = [];
  input.onChange = (r) => reports.push(r.inputs.length);
  const notes = [];
  input.onNote((e) => notes.push(e.note));
  await input.connect();
  access.inputs.set('b', b);
  await access.onstatechange();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(reports.at(-1), 2);
  input.selected = 'b';
  a.onmidimessage({ data: [0x90, 61, 90], timeStamp: 1 });
  b.onmidimessage({ data: [0x90, 62, 90], timeStamp: 2 });
  assert.deepEqual(notes, [62]);
});

test('computer keyboard fallback emits notes', () => {
  const input = new NoteInput();
  const got = [];
  input.onNote((e) => got.push([e.type, e.note]));
  listeners.keydown({ key: 'a', target: { tagName: 'BODY' } });
  listeners.keyup({ key: 'a', target: { tagName: 'BODY' } });
  assert.deepEqual(got, [['on', 60], ['off', 60]]);
});

test('MIDI messages with a bogus timestamp (0, NaN, other clock) still get recorded', async () => {
  const { NoteInput } = await import('../public/js/midi.js');
  const now = 50000;
  assert.equal(NoteInput.sane(0, now), now);
  assert.equal(NoteInput.sane(NaN, now), now);
  assert.equal(NoteInput.sane(undefined, now), now);
  assert.equal(NoteInput.sane(1.7e12, now), now, 'epoch-based clock');
  assert.equal(NoteInput.sane(49900, now), 49900, 'a normal timestamp is kept');
});
