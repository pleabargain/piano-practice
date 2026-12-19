import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../server/analyze.js';
import { generatePiece, validateGenerateParams } from '../server/generate.js';
import { takeOf } from './helpers.js';

const { piece } = generatePiece(validateGenerateParams({ progression: 'pop', key: 'C', difficulty: 2, seed: 4 }));
const rec = (events) => ({ id: 'r_t', tempo: piece.tempo, events });
const run = (opts) => analyze(rec(takeOf(piece, opts)), { ...piece, id: 'p_t' });

test('exact playing scores 100', () => {
  const a = run({});
  assert.equal(a.summary.overall, 100);
  assert.equal(a.summary.wrong + a.summary.missed + a.summary.extra, 0);
});

test('any inversion of the written chord counts as correct', () => {
  // move the lowest right-hand note up an octave (first inversion), keep everything else
  const a = run({ map: (p, { hand, k }) => (hand === 'treble' && k === 0 ? p + 12 : p) });
  assert.equal(a.summary.overall, 100, JSON.stringify(a.summary));
  assert.ok(a.notes.some((n) => n.playedNote !== undefined), 'reports which key was actually pressed');
});

test('chord tones in another octave count, in either hand', () => {
  assert.equal(run({ map: (p, { hand }) => (hand === 'bass' ? p + 12 : p - 12) }).summary.overall, 100);
});

test('a chord with a wrong note is NOT accepted just because the octave is flexible', () => {
  const a = run({ map: (p, { hand, k }) => (hand === 'treble' && k === 1 ? p + 1 : p) });
  assert.ok(a.summary.wrong > 0, JSON.stringify(a.summary));
  assert.ok(a.summary.overall < 90);
});

test('leaving out a chord tone is reported as missed, not hidden by flexible matching', () => {
  const a = run({ map: (p, { hand, k }) => (hand === 'treble' && k === 2 ? null : p) });
  assert.ok(a.summary.missed > 0);
  assert.equal(a.summary.wrong, 0);
});

test('a non-chord (melody) note must still be the exact key', () => {
  const melody = {
    title: 'm', key: 'C', timeSignature: [4, 4], tempo: 60, chords: [{ bar: 1, beat: 0, symbol: 'C' }],
    measures: [{ treble: [{ beat: 0, duration: 4, pitches: [74] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }], // D5 is not in C
  };
  const play = (n) => analyze({ id: 'r', tempo: 60, events: [{ note: n, onMs: 0, offMs: 900 }, { note: 48, onMs: 0, offMs: 900 }] }, { ...melody, id: 'p' });
  assert.equal(play(74).summary.overall, 100);
  assert.notEqual(play(62).summary.overall, 100, 'D4 is not D5 for a melody note');
});

test('timing still matters when notes are inverted', () => {
  const a = run({ shiftMs: 150, map: (p, { hand, k }) => (hand === 'treble' && k === 0 ? p + 12 : p) });
  assert.ok(a.summary.overall < 100);
  assert.equal(a.summary.tendency, 'dragging');
});

test('feedback never contains undefined/NaN and always has actionable text', () => {
  for (const opts of [{}, { shiftMs: 300 }, { skipBar: 2 }, { map: () => null }]) {
    const a = run(opts);
    assert.ok(a.feedback.length >= 1);
    assert.doesNotMatch(JSON.stringify(a), /undefined|NaN/);
  }
  const empty = analyze(rec([]), { ...piece, id: 'p' });
  assert.match(empty.feedback.join(' '), /no notes were captured/i);
});
