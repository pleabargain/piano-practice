import test from 'node:test';
import assert from 'node:assert/strict';
import { readRiff, riffLesson, detectChord, detectKey, alignRiff } from '../server/riff.js';
import { validatePiece } from '../server/validate.js';
import { startApp } from './helpers.js';

// 4 bars at 120 BPM (beat = 500 ms): bass root on beat 1 held, right hand arpeggio in eighths
const BARS = [[48, [60, 64, 67]], [43, [62, 67, 71]], [45, [60, 64, 69]], [41, [60, 65, 69]]]; // C G Am F
function riffEvents({ startMs = 0 } = {}) {
  const ev = [];
  BARS.forEach(([bass, tri], b) => {
    const t0 = startMs + b * 2000;
    ev.push({ note: bass, velocity: 80, onMs: t0, offMs: t0 + 1900 });
    for (let i = 0; i < 8; i++) ev.push({ note: tri[i % 3] + (i >= 6 ? 12 : 0), velocity: 80, onMs: t0 + i * 250, offMs: t0 + i * 250 + 230 });
  });
  return ev;
}
const rec = (events) => ({ id: 'r_riff', title: 'Riff', tempo: 120, events });

test('detects the key and one chord per bar', () => {
  const r = readRiff(rec(riffEvents()));
  assert.equal(r.key, 'C');
  assert.deepEqual(r.chords, ['C', 'G', 'Am', 'F']);
  assert.equal(r.bars, 4);
  assert.equal(r.level, 2, 'eighth notes = level 2');
  assert.ok(r.figures.some((f) => f.figure.startsWith('eighth')));
  assert.deepEqual(r.piece.chords.map((c) => c.symbol), ['C', 'G', 'Am', 'F']);
  validatePiece(r.piece); // the notated riff is a valid piece
});

test('a riff played after some silence still starts in bar 1', () => {
  const r = readRiff(rec(riffEvents({ startMs: 6000 })));
  assert.equal(r.bars, 4);
  assert.deepEqual(r.chords, ['C', 'G', 'Am', 'F']);
  const late = alignRiff([{ note: 60, onMs: 2700, offMs: 2900 }], 500, 4, 'first-note');
  assert.equal(late[0].onMs, 0, 'first-note alignment puts the first note on beat 1');
});

test('key and chords follow the notes (G major, D chord with F#)', () => {
  const ev = [{ note: 50, onMs: 0, offMs: 1900 }, { note: 62, onMs: 0, offMs: 900 }, { note: 66, onMs: 0, offMs: 900 }, { note: 69, onMs: 1000, offMs: 1900 },
    { note: 43, onMs: 2000, offMs: 3900 }, { note: 67, onMs: 2000, offMs: 3900 }, { note: 71, onMs: 2000, offMs: 3900 }, { note: 74, onMs: 2000, offMs: 3900 }]
    .map((e) => ({ velocity: 80, ...e }));
  assert.equal(detectKey(ev), 'G');
  assert.equal(detectChord(ev, 0, 2000, 'G'), 'D');
  assert.equal(detectChord(ev, 2000, 4000, 'G'), 'G');
  assert.equal(detectChord(ev, 4000, 6000, 'G'), null, 'an empty bar has no chord');
});

test('a lesson uses the riff chords at the chosen level and favours its rhythms', () => {
  const r = readRiff(rec(riffEvents()));
  for (const level of [1, 2, 3]) {
    const { piece, meta } = riffLesson(r, { difficulty: level, tempo: 90, seed: 7 });
    validatePiece(piece);
    assert.deepEqual(piece.chords.map((c) => c.symbol), ['C', 'G', 'Am', 'F']);
    assert.equal(meta.difficulty, level);
    assert.equal(piece.tempo, 90);
    assert.ok(piece.tags.includes('from-riff'));
    assert.ok(piece.title.startsWith('Lesson from riff: C G Am F in C'), piece.title);
  }
});

test('an empty riff explains itself', () => {
  assert.throws(() => readRiff(rec([])), (e) => e.code === 'recording_empty');
  assert.throws(() => readRiff(rec(riffEvents()), { key: 'H' }), (e) => e.details.some((d) => d.field === 'key'));
});

test('API: read, notate and lesson modes', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const r = await app.call('POST', '/recordings', { title: 'My riff', tempo: 120, events: riffEvents() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const read = await app.call('POST', `/recordings/${r.body.id}/riff`, {});
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.deepEqual(read.body.chords, ['C', 'G', 'Am', 'F']);
  assert.equal(read.body.piece, undefined, 'read mode returns only what was found');
  const notate = await app.call('POST', `/recordings/${r.body.id}/riff?save=true`, { mode: 'notate' });
  assert.equal(notate.status, 201, JSON.stringify(notate.body));
  assert.ok(notate.body.piece.id);
  const lesson = await app.call('POST', `/recordings/${r.body.id}/riff`, { mode: 'lesson', difficulty: 1 });
  assert.equal(lesson.status, 200, JSON.stringify(lesson.body));
  assert.equal(lesson.body.meta.difficulty, 1);
  const bad = await app.call('POST', `/recordings/${r.body.id}/riff`, { mode: 'dance' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.some((d) => d.field === 'mode'));
  const ts = await app.call('POST', `/recordings/${r.body.id}/riff`, { timeSignature: [7, 8] });
  assert.equal(ts.status, 400);
});

test('a riff with F natural and Am-G-F-G chords is in C (heard as A minor), not G', () => {
  // weighted towards G, B and D, but uses F natural and never F#
  const chords = [[45, [57, 60, 64]], [43, [55, 59, 62]], [41, [53, 57, 60]], [43, [55, 59, 62, 67, 71]]];
  const ev = [];
  chords.forEach(([bass, tri], b) => {
    ev.push({ note: bass, velocity: 80, onMs: b * 2000, offMs: b * 2000 + 1900 });
    tri.forEach((p, i) => ev.push({ note: p + 12, velocity: 80, onMs: b * 2000 + i * 300, offMs: b * 2000 + 1900 }));
  });
  const r = readRiff({ id: 'r', title: 'Riff', tempo: 120, events: ev });
  assert.deepEqual(r.chords, ['Am', 'G', 'F', 'G']);
  assert.equal(r.key, 'C');
  assert.equal(r.mode.name, 'A minor');
});
