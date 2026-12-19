import test from 'node:test';
import assert from 'node:assert/strict';
import { Mastery } from '../public/js/mastery.js';

test('mastered only after N clean runs IN A ROW', () => {
  const m = new Mastery();
  m.finish({ clean: true }); m.finish({ clean: true });
  assert.equal(m.isMastered(3), false);
  m.finish({ clean: false, label: '2 slips' });
  assert.equal(m.streak, 0, 'a miss resets the streak');
  m.finish({ clean: true }); m.finish({ clean: true }); m.finish({ clean: true });
  assert.equal(m.isMastered(3), true);
  assert.equal(m.runs, 6);
  assert.equal(m.history.length, 6);
  assert.equal(m.history[2].label, '2 slips');
});

test('loop decision: repeat until mastered, stop when loop is off', () => {
  const m = new Mastery();
  const cfg = { loop: true, target: 2 };
  m.finish({ clean: true });
  assert.equal(m.next(cfg), 'repeat', 'loop on and not yet mastered keeps going');
  assert.equal(m.next({ loop: false, target: 2 }), 'stop', 'loop off stops after one run');
  m.finish({ clean: true });
  assert.equal(m.next(cfg), 'mastered');
  assert.equal(m.next({ loop: false, target: 2 }), 'mastered', 'mastery wins even with loop off');
});

test('a failing exercise keeps looping and never reports mastery', () => {
  const m = new Mastery();
  for (let i = 0; i < 20; i++) { m.finish({ clean: false }); assert.equal(m.next({ loop: true, target: 3 }), 'repeat'); }
});

test('dots show progress and reset clears everything', () => {
  const m = new Mastery();
  m.finish({ clean: true });
  assert.equal(m.dots(3), '● ○ ○');
  m.finish({ clean: true }); m.finish({ clean: true }); m.finish({ clean: true });
  assert.equal(m.dots(3), '● ● ●', 'never more dots than the goal');
  m.reset();
  assert.deepEqual([m.runs, m.streak, m.history.length], [0, 0, 0]);
});
