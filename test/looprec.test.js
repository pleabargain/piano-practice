import test from 'node:test';
import assert from 'node:assert/strict';
import { loopPosition, splitPasses, passCoverage } from '../public/js/looprec.js';

test('loopPosition wraps the beat back to bar 1 each time through', () => {
  assert.deepEqual(loopPosition(0, 16), { pass: 0, beat: 0 });
  assert.deepEqual(loopPosition(15.5, 16), { pass: 0, beat: 15.5 });
  assert.deepEqual(loopPosition(16, 16), { pass: 1, beat: 0 });
  assert.deepEqual(loopPosition(37, 16), { pass: 2, beat: 5 });
  assert.deepEqual(loopPosition(-2, 16), { pass: 0, beat: -2 }, 'count-in stays negative');
});

test('splitPasses cuts a long take into takes that each start at 0 ms', () => {
  // 4 beats per pass at 120 BPM: beat = 500 ms, pass = 2000 ms
  const ev = (onMs, offMs, note = 60) => ({ note, velocity: 80, onMs, offMs });
  const out = splitPasses([ev(0, 400), ev(1000, 1400), ev(2000, 2400, 64), ev(4500, 4900, 67)], { passMs: 2000, beatMs: 500 });
  assert.deepEqual(out.map((p) => p.pass), [0, 1, 2]);
  assert.deepEqual(out[1].events, [ev(0, 400, 64)]);
  assert.deepEqual(out[2].events, [ev(500, 900, 67)]);
});

test('a note played just before bar 1 belongs to the next time through', () => {
  const out = splitPasses([{ note: 60, velocity: 80, onMs: 1950, offMs: 2300 }], { passMs: 2000, beatMs: 500 });
  assert.equal(out[0].pass, 1);
  assert.equal(out[0].events[0].onMs, -50);
  assert.equal(out[0].events[0].offMs, 300);
});

test('passes with no notes are left out; notes early in the count-in stay in pass 0', () => {
  const out = splitPasses([{ note: 60, velocity: 80, onMs: -300, offMs: 100 }, { note: 62, velocity: 80, onMs: 6100, offMs: 6200 }], { passMs: 2000, beatMs: 500 });
  assert.deepEqual(out.map((p) => p.pass), [0, 3]);
  assert.throws(() => splitPasses([], { passMs: 0, beatMs: 500 }));
});

test('passCoverage tells how much of a time through was played before Stop', () => {
  assert.equal(passCoverage(0, 5000, 2000), 1);
  assert.equal(passCoverage(2, 5000, 2000), 0.5);
  assert.equal(passCoverage(3, 5000, 2000), 0);
});
