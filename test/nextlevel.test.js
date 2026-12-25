import test from 'node:test';
import assert from 'node:assert/strict';
import { pieceLevel, barChords, practiceChoices, generateBody, choiceTitle } from '../public/js/nextlevel.js';
import { validateGenerateParams, generatePiece } from '../server/generate.js';

const bars = (n) => Array.from({ length: n }, () => ({ treble: [], bass: [] }));
const pop = (level) => ({
  title: `Pop: I–V–vi–IV in C, level ${level}`, key: 'C', timeSignature: [4, 4], tempo: 80, tags: ['generated', `level-${level}`],
  chords: [{ bar: 1, beat: 0, symbol: 'C' }, { bar: 2, beat: 0, symbol: 'G' }, { bar: 3, beat: 0, symbol: 'Am' }, { bar: 4, beat: 0, symbol: 'F' }],
  measures: bars(4),
});

test('pieceLevel reads the level tag, then the title, else 2', () => {
  assert.equal(pieceLevel(pop(3)), 3);
  assert.equal(pieceLevel({ title: 'Something, level 4' }), 4);
  assert.equal(pieceLevel({ title: 'My tune' }), 2);
});

test('barChords gives one chord per bar, carrying a chord across bars without one', () => {
  const p = { chords: [{ bar: 1, beat: 0, symbol: 'C' }, { bar: 1, beat: 2, symbol: 'F' }, { bar: 3, beat: 2, symbol: 'G' }], measures: bars(4) };
  assert.deepEqual(barChords(p), ['C', 'F', 'F', 'G']);
  assert.deepEqual(barChords({ chords: [{ bar: 2, beat: 1, symbol: 'Am' }], measures: bars(3) }), ['Am', 'Am', 'Am']);
  assert.deepEqual(barChords({ chords: [], measures: bars(2) }), []);
});

test('easier lowers the level, harder raises it, same keeps it', () => {
  const [e, s, h] = practiceChoices(pop(2), 80);
  assert.deepEqual([e.difficulty, s.difficulty, h.difficulty], [1, 2, 3]);
  assert.deepEqual([e.tempo, s.tempo, h.tempo], [80, 80, 80]);
});

test('at the lowest/highest level the tempo changes instead', () => {
  assert.deepEqual(practiceChoices(pop(1), 80)[0], { id: 'easier', label: 'Easier', difficulty: 1, tempo: 68, change: 'slower, 68 BPM', voicing: 'as-played', shapes: 'your chord shapes' });
  const h = practiceChoices(pop(4), 100)[2];
  assert.equal(h.difficulty, 4); assert.equal(h.tempo, 110);
  assert.equal(practiceChoices(pop(1), 22)[0].tempo, 20, 'never below 20 BPM');
});

test('the generate body is accepted by the server and keeps chords, key and length', () => {
  const p = pop(2);
  for (const c of practiceChoices(p, 80)) {
    const body = generateBody(p, c, 'r_1');
    assert.equal(body.basedOnRecordingId, 'r_1');
    assert.equal(body.voicing, c.voicing);
    const { basedOnRecordingId, voicing, ...params } = body; void basedOnRecordingId; void voicing;
    const { piece, meta } = generatePiece(validateGenerateParams(params));
    assert.equal(meta.difficulty, c.difficulty);
    assert.deepEqual(piece.chords.map((x) => x.symbol), ['C', 'G', 'Am', 'F']);
    assert.equal(piece.measures.length, 4);
    assert.equal(piece.tempo, c.tempo);
  }
});

test('choiceTitle replaces the level and stays under the 100-character limit', () => {
  const c = practiceChoices(pop(2), 80)[0];
  assert.equal(choiceTitle(pop(2), c), 'Pop: I–V–vi–IV in C, level 1 (easier, 80 BPM)');
  assert.ok(choiceTitle({ title: 'x'.repeat(200) }, c).length <= 100);
});
