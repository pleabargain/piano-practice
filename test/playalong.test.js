import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSteps, evaluate, describeStep, describeFeedback, pcName } from '../public/js/playalong.js';
import { generatePiece, validateGenerateParams } from '../server/generate.js';

const C = 60;
// bar 1 of a C-major exercise: right hand C E G (quarter x4), left hand C2 whole note
const piece = {
  title: 't', key: 'C', timeSignature: [4, 4], tempo: 80,
  chords: [{ bar: 1, beat: 0, symbol: 'C' }, { bar: 2, beat: 0, symbol: 'G' }],
  measures: [
    { treble: [1, 1, 1, 1].map((d, i) => ({ beat: i, duration: d, pitches: [64, 67, 72] })), bass: [{ beat: 0, duration: 4, pitches: [48] }] },
    { treble: [{ beat: 0, duration: 4, pitches: [62, 67, 71] }], bass: [{ beat: 0, duration: 2, pitches: [43] }, { beat: 2, duration: 2, pitches: [50] }] },
  ],
};

test('steps group everything that starts together; sustained notes are not asked again', () => {
  const steps = buildSteps(piece);
  assert.equal(steps.length, 4 + 1 + 1, 'bar1: 4 treble onsets, bar2: beat 0 (both hands) and beat 2 (bass only)');
  assert.equal(steps[0].bassPc, 0);
  assert.deepEqual(steps[0].treblePcs, [0, 4, 7]);
  assert.equal(steps[1].bassPc, null, 'bass whole note is still sounding');
  assert.equal(steps[4].chord.symbol, 'G');
  assert.deepEqual(steps[5].treblePcs, [], 'bass-only step');
  assert.equal(steps[5].bassPc, 2);
});

test('ANY inversion, spacing and octave of the chord is correct (with the bass note lowest)', () => {
  const step = buildSteps(piece)[0]; // C chord + bass C
  const ok = [
    [48, 64, 67, 72], // as written
    [48, 60, 64, 67], // root position
    [48, 64, 67, 72 + 12], // wide
    [48, 67, 72, 76], // 2nd inversion (G C E)
    [48, 64, 67, 60], // 1st inversion order differs
    [36, 64, 67, 72], // bass an octave lower
    [60, 76, 79, 84], // everything an octave higher: lowest is still C
    [48, 52, 55, 67], // close left-hand chord plus doubled notes
  ];
  for (const notes of ok) assert.equal(evaluate(step, notes).done, true, `should accept ${notes}`);
});

test('wrong, missing and badly-placed notes are rejected with a reason', () => {
  const step = buildSteps(piece)[0];
  const wrong = evaluate(step, [48, 64, 67, 72, 66]);
  assert.equal(wrong.done, false);
  assert.deepEqual(wrong.wrong, [66], 'F# is not in C major chord');
  assert.equal(evaluate(step, [48, 64, 67]).done, true, 'left-hand C + right-hand E G sounds the whole C chord');
  assert.deepEqual(evaluate(step, [48, 64]).missing, [{ hand: 'treble', pc: 7 }], 'G is still missing');
  assert.deepEqual(evaluate(step, [48, 60, 72]).missing.map((m) => m.pc), [4, 7], 'octave Cs alone are not the chord');
  assert.equal(evaluate(step, [64, 67, 72]).missing[0].hand, 'bass', 'no left-hand note: lowest note must be the bass C');
  assert.equal(evaluate(step, [52, 55, 60]).missing[0].hand, 'bass', 'an inversion alone has no bass note');
  assert.equal(evaluate(step, []).done, false);
  assert.equal(evaluate(step, [48]).done, false);
});

test('bass-only steps accept the bass note in any octave and reject strangers', () => {
  const step = buildSteps(piece)[5]; // D2/D3 bass only
  assert.equal(evaluate(step, [38]).done, true);
  assert.equal(evaluate(step, [50]).done, true);
  assert.equal(evaluate(step, [38, 41]).wrong.length, 1);
  assert.equal(evaluate(step, [40]).done, false);
});

test('feedback and instructions are plain English and spell notes for the key', () => {
  const steps = buildSteps(piece);
  assert.match(describeStep(steps[0], 'C'), /Chord C: right hand: C E G \(any order or inversion\).*left hand \(lowest note\): C/);
  assert.match(describeFeedback(evaluate(steps[0], [48, 64, 67, 72, 66]), steps[0], 'C'), /F# is not part of this chord/);
  assert.match(describeFeedback(evaluate(steps[0], [48, 64]), steps[0], 'C'), /Still need: G \(right hand\)$/);
  assert.match(describeFeedback(evaluate(steps[0], [64, 67, 72]), steps[0], 'C'), /C \(left hand, lowest note\)/);
  assert.equal(describeFeedback({ done: true, wrong: [], missing: [] }), 'Correct!');
  assert.equal(pcName(10, 'F'), 'Bb', 'flat keys use flat names');
  assert.equal(pcName(10, 'G'), 'A#');
});

test('every generated exercise can be completed by playing its own chords in any inversion', () => {
  for (const difficulty of [1, 2, 3, 4]) for (const key of ['C', 'F', 'Eb', 'E']) for (const progression of ['pop', 'blues', 'ii-V-I']) {
    const { piece: p } = generatePiece(validateGenerateParams({ difficulty, key, progression, seed: 11 }));
    for (const [i, step] of buildSteps(p).entries()) {
      // rotate the right-hand chord to the next inversion and put the bass an octave lower
      const treble = [...step.pitches].filter(([, h]) => h === 'treble').map(([n]) => n).sort((a, b) => a - b);
      const bass = [...step.pitches].filter(([, h]) => h === 'bass').map(([n]) => n);
      const inverted = treble.length ? [...treble.slice(1), treble[0] + 12] : [];
      const notes = [...bass.map((n) => n - 12), ...inverted.map((n) => n + 12)];
      const res = evaluate(step, notes);
      assert.equal(res.done, true, `${key} level ${difficulty} ${progression} step ${i} (${describeStep(step, key)}) played ${notes} -> ${JSON.stringify(res)}`);
    }
  }
});
