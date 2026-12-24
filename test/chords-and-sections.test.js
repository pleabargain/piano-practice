import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../server/analyze.js';
import { inversionOf } from '../server/voicing.js';
import { validateRecording } from '../server/validate.js';
import { normalizeSection, sliceSection, sectionLabel, shiftId } from '../public/js/section.js';
import { recordClean } from '../public/js/mastery.js';
import { startApp } from './helpers.js';

// 4 bars of C G Am F at 60 BPM (1 beat = 1000 ms): right-hand half-note chords, left-hand whole notes
const chord = (beat, pitches) => ({ beat, duration: 2, pitches });
const piece = {
  id: 'p_v', title: 'Voicing test', key: 'C', timeSignature: [4, 4], tempo: 60,
  chords: [{ bar: 1, beat: 0, symbol: 'C' }, { bar: 2, beat: 0, symbol: 'G' }, { bar: 3, beat: 0, symbol: 'Am' }, { bar: 4, beat: 0, symbol: 'F' }],
  measures: [
    { treble: [chord(0, [64, 67, 72]), chord(2, [64, 67, 72])], bass: [{ beat: 0, duration: 4, pitches: [48] }] },
    { treble: [chord(0, [62, 67, 71]), chord(2, [62, 67, 71])], bass: [{ beat: 0, duration: 4, pitches: [43] }] },
    { treble: [chord(0, [64, 69, 72]), chord(2, [64, 69, 72])], bass: [{ beat: 0, duration: 4, pitches: [45] }] },
    { treble: [chord(0, [65, 69, 72]), chord(2, [65, 69, 72])], bass: [{ beat: 0, duration: 4, pitches: [41] }] },
  ],
};
// play every written note, letting `map(pitch, hand, bar)` change the key that is pressed
function take(map = (p) => p, bars = [1, 2, 3, 4]) {
  const events = [];
  bars.forEach((bar, i) => {
    const m = piece.measures[bar - 1];
    for (const hand of ['treble', 'bass']) for (const e of m[hand]) for (const p of e.pitches) {
      const note = map(p, hand, bar);
      if (note !== null) events.push({ note, velocity: 80, onMs: (i * 4 + e.beat) * 1000, offMs: (i * 4 + e.beat + e.duration) * 1000 - 50 });
    }
  });
  return { id: 'r_v', tempo: 60, events };
}

test('inversionOf names the inversion from the lowest chord note', () => {
  assert.equal(inversionOf([60, 64, 67], 'C'), 'root position');
  assert.equal(inversionOf([64, 67, 72], 'C'), '1st inversion');
  assert.equal(inversionOf([67, 72, 76], 'C'), '2nd inversion');
  assert.equal(inversionOf([70, 72, 76, 79], 'C7'), '3rd inversion');
  assert.equal(inversionOf([61, 64, 67], 'C'), null, 'C# is not in C');
  assert.equal(inversionOf([60], 'C'), null);
});

test('playing exactly as written: every chord "as written", right keys', () => {
  const a = analyze(take(), piece);
  assert.equal(a.voicing.summary.asWritten, 8);
  assert.equal(a.voicing.summary.wrongKeys, 0);
  assert.equal(a.voicing.chords[0].written.inversion, '1st inversion');
  assert.ok(a.feedback.some((f) => f.startsWith('Right keys')));
});

test('a different inversion is named on both sides, and is not a wrong key', () => {
  // right hand C5 -> C4: C4-E4-G4 (root position) instead of E4-G4-C5 (1st inversion)
  const a = analyze(take((p, hand) => (hand === 'treble' && p === 72 ? 60 : p)), piece);
  const c = a.voicing.chords[0];
  assert.equal(c.status, 'other inversion');
  assert.equal(c.written.inversion, '1st inversion');
  assert.equal(c.played.inversion, 'root position');
  assert.deepEqual(c.played.treble, ['C4', 'E4', 'G4']);
  assert.equal(a.voicing.summary.wrongKeys, 0);
  assert.ok(a.feedback.some((f) => f.includes('Different inversion') && f.includes('root position (C4-E4-G4)')), a.feedback.join('\n'));
});

test('the left hand an octave up is flagged as the wrong octave with the keys named', () => {
  const a = analyze(take((p, hand, bar) => (hand === 'bass' && bar === 2 ? p + 12 : p)), piece);
  const c = a.voicing.chords.find((r) => r.bar === 2);
  assert.equal(c.status, 'wrong octave');
  const n = c.notes.find((x) => x.hand === 'bass');
  assert.deepEqual([n.writtenName, n.playedName, n.octave], ['G2', 'G3', 'an octave higher']);
  assert.equal(a.voicing.summary.wrongOctaveOutsideInversion, 1, 'the whole-note G2 is one key');
});

test('a wrong key is named: which key was pressed instead of which', () => {
  const a = analyze(take((p, hand, bar) => (bar === 3 && p === 69 ? 70 : p)), piece);
  const c = a.voicing.chords.find((r) => r.bar === 3);
  assert.equal(c.status, 'wrong keys');
  assert.ok(c.notes.some((n) => n.result === 'wrong' && n.writtenName === 'A4' && n.playedName === 'A#4'));
  assert.ok(a.voicing.summary.wrongKeys >= 1);
  assert.ok(a.feedback.some((f) => f.startsWith('Wrong keys in bar 3')), a.feedback.join('\n'));
});

test('sections: slicing renumbers bars and carries the chord in', () => {
  assert.equal(normalizeSection('', '', 4), null, 'empty = whole piece');
  assert.deepEqual(normalizeSection(4, 2, 4), { fromBar: 2, toBar: 4 }, 'reversed range is swapped');
  assert.deepEqual(normalizeSection(0, 9, 8), null, 'clamped to the whole piece');
  assert.deepEqual(normalizeSection(3, 99, 4), { fromBar: 3, toBar: 4 });
  const sub = sliceSection({ ...piece, chords: [{ bar: 1, beat: 0, symbol: 'C' }, { bar: 2, beat: 2, symbol: 'G' }] }, { fromBar: 3, toBar: 4 });
  assert.equal(sub.measures.length, 2);
  assert.deepEqual(sub.chords, [{ bar: 1, beat: 0, symbol: 'G', src: '2:2' }]);
  assert.equal(sectionLabel({ fromBar: 3, toBar: 4 }), 'Bars 3–4');
  assert.equal(sectionLabel({ fromBar: 2, toBar: 2 }), 'Bar 2');
  assert.equal(shiftId('1:treble:0', 2), '3:treble:0');
});

test('a take of bars 3-4 is analysed against just those bars, reported with real bar numbers', () => {
  const rec = { ...take((p) => p, [3, 4]), section: { fromBar: 3, toBar: 4 } };
  const a = analyze(rec, piece);
  assert.equal(a.summary.overall, 100);
  assert.deepEqual(a.bars.map((b) => b.bar), [3, 4]);
  assert.ok(a.notes.every((n) => n.bar === 3 || n.bar === 4));
  assert.deepEqual([...new Set(a.voicing.chords.map((c) => c.bar))], [3, 4]);
  assert.deepEqual(a.section, { fromBar: 3, toBar: 4 });
  assert.throws(() => analyze({ ...rec, section: { fromBar: 3, toBar: 9 } }, piece), /only 4 bars/);
});

test('recordings validate the section field', () => {
  const base = { tempo: 60, events: [] };
  assert.deepEqual(validateRecording({ ...base, section: { fromBar: 2, toBar: 3 } }).section, { fromBar: 2, toBar: 3 });
  assert.equal(validateRecording(base).section, undefined);
  assert.throws(() => validateRecording({ ...base, section: { fromBar: 3, toBar: 2 } }), (e) => e.details.some((d) => d.field === 'section.toBar'));
  assert.throws(() => validateRecording({ ...base, section: 'bars 1-2' }), (e) => e.details.some((d) => d.field === 'section'));
});

test('recordClean needs timing, keys, notes and (optionally) the written chord shape', () => {
  const exact = analyze(take(), piece);
  assert.deepEqual(recordClean(exact, { pass: 90 }), { clean: true, reasons: [] });
  const inv = analyze(take((p, hand) => (hand === 'treble' && p === 72 ? 60 : p)), piece);
  assert.equal(recordClean(inv, { pass: 0, shape: 'any' }).clean, true, 'any inversion is fine by default');
  const strict = recordClean(inv, { pass: 0, shape: 'written' });
  assert.equal(strict.clean, false);
  assert.ok(strict.reasons.some((r) => r.includes('another inversion')), strict.reasons.join());
  const wrong = analyze(take((p, hand, bar) => (bar === 3 && p === 69 ? 70 : p)), piece);
  assert.ok(recordClean(wrong, { pass: 0 }).reasons.some((r) => r.includes('wrong key')));
  const missed = analyze(take((p, hand, bar) => (bar === 4 && hand === 'bass' ? null : p)), piece);
  assert.ok(recordClean(missed, { pass: 0 }).reasons.some((r) => r.includes('missed')));
});

test('API: a section take is stored, analysed and reported with real bar numbers', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const { voicing, ...rest } = { ...piece }; void voicing;
  const { id: _i, ...body } = rest; void _i;
  const p = await app.call('POST', '/pieces', body);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const r = await app.call('POST', '/recordings', { ...take((x) => x, [2]), id: undefined, pieceId: p.body.id, section: { fromBar: 2, toBar: 2 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = await app.call('POST', `/recordings/${r.body.id}/analyze`, {});
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.summary.overall, 100);
  assert.deepEqual(a.body.bars.map((b) => b.bar), [2]);
  assert.equal(a.body.voicing.chords[0].symbol, 'G');
});

test('the analysis lists the inversion played for each chord', () => {
  const a = analyze(take((p, hand) => (hand === 'treble' && p === 72 ? 60 : p)), piece);
  const c = a.voicing.summary.inversions.find((i) => i.symbol === 'C');
  assert.deepEqual([c.played, c.written, c.matches], ['root position', '1st inversion', false]);
  assert.deepEqual(c.keys, ['C4', 'E4', 'G4']);
  assert.ok(a.feedback.some((f) => f.startsWith('Inversions you played: C root position (C4-E4-G4)')), a.feedback.join('\n'));
});

test('API: Easier uses the chord shapes and left-hand octave you played; Harder uses the other inversions', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const { id: _i, ...body } = piece; void _i;
  const p = await app.call('POST', '/pieces', body);
  // right hand C4-E4-G4 for C (root position instead of 1st inversion), left hand an octave up
  const played = take((x, hand) => (hand === 'treble' && x === 72 ? 60 : hand === 'bass' ? x + 12 : x));
  const r = await app.call('POST', '/recordings', { ...played, id: undefined, pieceId: p.body.id });
  await app.call('POST', `/recordings/${r.body.id}/analyze`, {});
  const gen = (voicing) => app.call('POST', '/generate', { progression: ['C', 'G', 'Am', 'F'], key: 'C', bars: 8, difficulty: 1, seed: 3, basedOnRecordingId: r.body.id, voicing });
  const easy = await gen('as-played');
  assert.equal(easy.status, 200, JSON.stringify(easy.body));
  const cBars = easy.body.piece.measures.filter((_, i) => easy.body.piece.chords[i] && easy.body.piece.chords[i].symbol === 'C');
  assert.ok(cBars.length);
  for (const m of cBars) assert.deepEqual(m.treble.find((e) => e.pitches.length).pitches, [60, 64, 67], 'your C shape');
  assert.equal(easy.body.meta.voicing.bassShift, 12, 'left hand up an octave, as played');
  assert.ok(easy.body.meta.voicing.shapes.C[0].startsWith('root position (C4-E4-G4)'));
  const hard = await gen('other-inversions');
  assert.equal(hard.status, 200, JSON.stringify(hard.body));
  const shapes = hard.body.piece.measures.filter((_, i) => hard.body.piece.chords[i].symbol === 'C').map((m) => m.treble.find((e) => e.pitches.length).pitches);
  assert.ok(shapes.every((s) => s[0] % 12 !== 0), `no root-position C in Harder: ${JSON.stringify(shapes)}`);
  assert.ok(hard.body.meta.voicing.shapes.C.every((x) => !x.startsWith('root position')));
  const bad = await app.call('POST', '/generate', { voicing: 'as-played' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.some((d) => d.field === 'basedOnRecordingId'));
});
