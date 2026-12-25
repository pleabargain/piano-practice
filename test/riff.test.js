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

// block chords on every beat, like a riff played to the click: LH root, RH triad
const BLOCK = { C: [48, [60, 64, 67]], G: [43, [59, 62, 67]], Am: [45, [60, 64, 69]], F: [41, [60, 65, 69]] };
function blockEvents(chords, { lhOctave = 0 } = {}) {
  const ev = [];
  chords.forEach((sym, b) => {
    const [lh, rh] = BLOCK[sym];
    for (let beat = 0; beat < 4; beat++) {
      const t = b * 2000 + beat * 500;
      for (const note of [lh + lhOctave, ...rh]) ev.push({ note, velocity: 80, onMs: t, offMs: t + 400 });
    }
  });
  return ev;
}

test('each bar reports the right-hand shape with its inversion and octave, and the left-hand key', () => {
  const r = readRiff(rec(blockEvents(['C', 'G', 'Am', 'F'])), { key: 'C' });
  const v = r.voicings.map((x) => `${x.chord}: ${x.trebleNames.join('-')} ${x.inversion} | ${x.bassNames.join('-')} ${x.bassRole}`);
  assert.deepEqual(v, [
    'C: C4-E4-G4 root position | C3 root',
    'G: B3-D4-G4 1st inversion | G2 root',
    'Am: C4-E4-A4 1st inversion | A2 root',
    'F: C4-F4-A4 2nd inversion | F2 root',
  ]);
  assert.deepEqual(r.shapes.map((s) => s.symbol), ['C', 'G', 'Am', 'F']);
  assert.deepEqual(r.shapes[0].bars, [1]);
});

test('a chord changed a beat early, doubled in octaves, does not take over the bar', () => {
  // bar 3: Am on beats 1-3, then F3 + F4 (doubled) on beat 4, and bar 4's F struck a 16th early
  const ev = blockEvents(['C', 'G', 'Am', 'F']).filter((e) => !(e.onMs === 5500));
  for (const note of [53, 60, 65, 69]) ev.push({ note, velocity: 80, onMs: 5450, offMs: 5900 });
  for (const e of ev) if (e.onMs === 6000) { e.onMs = 5900; }
  const r = readRiff(rec(ev), { key: 'C' });
  assert.deepEqual(r.chords, ['C', 'G', 'Am', 'F']);
});

test('lessons from a riff use your shapes and left-hand keys, or the other inversions', () => {
  const r = readRiff(rec(blockEvents(['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F'], { lhOctave: -12 })), { key: 'C' });
  const first = (m, hand) => m[hand].find((e) => e.pitches.length).pitches;
  const easy = riffLesson(r, { difficulty: 1, seed: 4, bars: 8 });
  const want = { C: [[60, 64, 67], 36], G: [[59, 62, 67], 31], Am: [[60, 64, 69], 33], F: [[60, 65, 69], 29] };
  easy.piece.measures.forEach((m, i) => {
    const sym = easy.piece.chords.filter((c) => c.bar <= i + 1).pop().symbol;
    assert.deepEqual(first(m, 'treble'), want[sym][0], `bar ${i + 1} ${sym} right hand`);
    assert.equal(first(m, 'bass')[0], want[sym][1], `bar ${i + 1} ${sym} left hand where you played it`);
  });
  assert.deepEqual(easy.meta.voicing.bass, { C: 'C2', G: 'G1', Am: 'A1', F: 'F1' });
  const hard = riffLesson(r, { difficulty: 2, seed: 4, bars: 8, voicing: 'other-inversions' });
  assert.ok(hard.meta.voicing.shapes.C.every((x) => !x.startsWith('root position')));
  assert.ok(hard.meta.voicing.shapes.G.every((x) => !x.startsWith('1st inversion')));
  validatePiece(easy.piece); validatePiece(hard.piece);
});

test('generated lessons keep the left hand below the right hand (no shared keys)', async () => {
  const { generatePiece, validateGenerateParams } = await import('../server/generate.js');
  const cases = [
    { shapes: { G: [[59, 62, 67]], D: [[57, 62, 66]], Em: [[55, 59, 64]], C: [[55, 60, 64]] }, bassRoots: { G: 55, D: 50, Em: 52, C: 48 } }, // LH G3: its 5th D4 is in the RH
    { shapes: { G: [[55, 59, 62]], D: [[54, 57, 62]], Em: [[52, 55, 59]], C: [[52, 55, 60]] } }, // low RH shapes, default bass
    {},
  ];
  for (const opts of cases) for (const difficulty of [1, 2, 3, 4]) {
    const { piece } = generatePiece(validateGenerateParams({ progression: ['G', 'D', 'Em', 'C'], key: 'G', bars: 8, difficulty, seed: difficulty }), [], opts);
    piece.measures.forEach((m, i) => {
      const rhLow = Math.min(...m.treble.flatMap((e) => e.pitches));
      const lhHigh = Math.max(...m.bass.flatMap((e) => e.pitches));
      assert.ok(lhHigh < rhLow, `bar ${i + 1} level ${difficulty}: left hand ${lhHigh} reaches the right hand ${rhLow}`);
    });
  }
});
