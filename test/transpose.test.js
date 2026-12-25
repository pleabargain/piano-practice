import test from 'node:test';
import assert from 'node:assert/strict';
import { transposePiece, homeKey, TARGET_KEYS } from '../public/js/transpose.js';
import { scaleNames, keyInfo } from '../public/js/keyinfo.js';
import { spell } from '../public/js/staff.js';
import { validatePiece } from '../server/validate.js';
import { startApp } from './helpers.js';

const bar = (rh, lh, symbol) => ({ m: { treble: [{ beat: 0, duration: 4, pitches: rh }], bass: [{ beat: 0, duration: 4, pitches: [lh] }] }, symbol });
const make = (bars, key = 'C', extra = {}) => ({
  title: 'Test', key, timeSignature: [4, 4], tempo: 80, tags: [],
  chords: bars.map((b, i) => ({ bar: i + 1, beat: 0, symbol: b.symbol })), measures: bars.map((b) => b.m), ...extra,
});
const popC = make([bar([60, 64, 67], 48, 'C'), bar([59, 62, 67], 43, 'G'), bar([60, 64, 69], 45, 'Am'), bar([60, 65, 69], 41, 'F')]);

test('24 target keys: 12 major and 12 minor, each with a supported key signature', () => {
  assert.equal(TARGET_KEYS.filter((k) => k.mode === 'major').length, 12);
  assert.equal(TARGET_KEYS.filter((k) => k.mode === 'minor').length, 12);
  for (const k of TARGET_KEYS) validatePiece({ ...popC, key: k.signature, mode: k.mode });
});

test('major to major moves every note by the same interval, by the shortest way', () => {
  const { piece, from, to } = transposePiece(popC, 'G');
  assert.equal(from, 'C major'); assert.equal(to, 'G major');
  assert.equal(piece.key, 'G'); assert.equal(piece.mode, 'major');
  assert.deepEqual(piece.chords.map((c) => c.symbol), ['G', 'D', 'Em', 'C']);
  assert.deepEqual(piece.measures[0].treble[0].pitches, [55, 59, 62], 'C E G down a fourth to G B D (5 semitones, shorter than up 7)');
  const down = transposePiece(popC, 'A').piece;
  assert.deepEqual(down.measures[0].treble[0].pitches, [57, 61, 64], 'to A: down a minor third, not up a sixth');
  assert.equal(down.title, 'Test (in A major)');
  validatePiece(piece);
});

test('flat keys spell chords with flats', () => {
  assert.deepEqual(transposePiece(popC, 'Eb').piece.chords.map((c) => c.symbol), ['Eb', 'Bb', 'Cm', 'Ab']);
  assert.deepEqual(transposePiece(popC, 'Db').piece.chords.map((c) => c.symbol), ['Db', 'Ab', 'Bbm', 'Gb']);
});

test('major to minor lowers the 3rd, 6th and 7th: C G Am F in C becomes Cm Gm Ab Fm in C minor', () => {
  const { piece } = transposePiece(popC, 'Cm');
  assert.equal(piece.key, 'Eb'); assert.equal(piece.mode, 'minor');
  assert.deepEqual(piece.chords.map((c) => c.symbol), ['Cm', 'Gm', 'Ab', 'Fm']);
  assert.deepEqual(piece.measures[0].treble[0].pitches, [60, 63, 67]);
  const info = keyInfo(piece.key, piece.chords.map((c) => c.symbol), piece.mode);
  assert.equal(info.name, 'C minor');
  assert.equal(info.scale, 'C D E♭ F G A♭ B♭');
  assert.equal(info.relative, 'relative major E♭ major');
});

test('a minor piece moves to another minor key, and back to major', () => {
  const am = make([bar([57, 60, 64], 45, 'Am'), bar([55, 59, 62], 43, 'G'), bar([53, 57, 60], 41, 'F'), bar([57, 60, 64], 45, 'Am')]);
  assert.deepEqual(homeKey(am), { tonic: 'A', tonicPc: 9, mode: 'minor', label: 'A minor' });
  const em = transposePiece(am, 'Em').piece;
  assert.equal(em.key, 'G');
  assert.deepEqual(em.chords.map((c) => c.symbol), ['Em', 'D', 'C', 'Em']);
  const aMajor = transposePiece(am, 'A').piece;
  // G, C and F (the lowered 7th, 3rd and 6th of A minor) are raised: G -> G#dim, F -> F#m
  assert.deepEqual(aMajor.chords.map((c) => c.symbol), ['A', 'G#dim', 'F#m', 'A']);
  assert.equal(aMajor.key, 'A');
});

test('scale names use one letter per note, and the staff writes E# in F# major', () => {
  assert.deepEqual(scaleNames('F#'), ['F#', 'G#', 'A#', 'B', 'C#', 'D#', 'E#']);
  assert.deepEqual(scaleNames('Db'), ['Db', 'Eb', 'F', 'Gb', 'Ab', 'Bb', 'C']);
  assert.deepEqual([spell(65, 'F#').letter, spell(65, 'F#').acc], ['E', '#']);
  assert.equal(spell(65, 'F#').step, spell(64, 'C').step, 'E#4 sits on the E4 line');
  assert.deepEqual([spell(66, 'G').letter, spell(66, 'G').acc], ['F', '#']);
});

test('API: transpose saves a new piece and explains a bad key', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const p = await app.call('POST', '/pieces', popC);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const tr = await app.call('POST', `/pieces/${p.body.id}/transpose?save=true`, { to: 'Em' });
  assert.equal(tr.status, 201, JSON.stringify(tr.body));
  assert.equal(tr.body.to, 'E minor');
  assert.equal(tr.body.piece.mode, 'minor');
  assert.ok(tr.body.piece.id && tr.body.piece.id !== p.body.id);
  const bad = await app.call('POST', `/pieces/${p.body.id}/transpose`, { to: 'H' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.some((d) => d.field === 'to'));
  const badMode = await app.call('POST', '/pieces', { ...popC, mode: 'dorian' });
  assert.equal(badMode.status, 400);
});
