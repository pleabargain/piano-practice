import test from 'node:test';
import assert from 'node:assert/strict';
import { listChallenges, getChallenge, checkChallenge, CHALLENGES } from '../server/challenges.js';
import { PROGRESSIONS } from '../server/theory.js';
import { startApp } from './helpers.js';

test('every challenge is a known progression, with chords in the chosen key', () => {
  for (const c of CHALLENGES) assert.ok(PROGRESSIONS[c.id], c.id);
  const g = listChallenges('G');
  assert.deepEqual(g.find((c) => c.id === 'pop').chords, ['G', 'D', 'Em', 'C']);
  assert.deepEqual(listChallenges('C').find((c) => c.id === 'rock').chords, ['C', 'Bb', 'F', 'C'], 'bVII is spelled with a flat');
  assert.deepEqual(listChallenges('C').find((c) => c.id === 'andalusian').chords, ['Am', 'G', 'F', 'E']);
  assert.throws(() => listChallenges('H'), (e) => e.details.some((d) => d.field === 'key'));
  assert.throws(() => getChallenge('nope'), (e) => e.details.some((d) => d.field === 'challenge.id'));
});

test('checkChallenge: passes when one full time through is right, names the first wrong bar otherwise', () => {
  const pop = getChallenge('pop', 'C');
  assert.equal(checkChallenge(['C', 'G', 'Am', 'F'], pop).passed, true);
  const twice = checkChallenge(['C', 'G', 'C', 'F', 'C', 'G', 'Am', 'F'], pop);
  assert.equal(twice.passed, true, 'the second time through was right');
  assert.equal(twice.matched, 7);
  const miss = checkChallenge(['C', 'G', 'C', 'F'], pop);
  assert.equal(miss.passed, false);
  assert.match(miss.message, /Bar 3 should be Am, I heard C/);
  const short = checkChallenge(['C', 'G'], pop);
  assert.equal(short.passed, false);
  assert.match(short.message, /covered 2 bars/);
  assert.equal(checkChallenge(['Dm', 'G', 'C', 'C'], getChallenge('ii-V-I', 'C')).passed, true, 'triads count for 7th chords');
});

test('API: challenges list, and a riff checked against one', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const list = await app.call('GET', '/challenges?key=D');
  assert.equal(list.status, 200);
  assert.ok(list.body.items.every((c) => c.key === 'D' && c.chords.length && c.level >= 1));
  // C G Am F, whole-note chords with a bass root, 120 BPM
  const BARS = [[48, [60, 64, 67]], [43, [59, 62, 67]], [45, [60, 64, 69]], [41, [60, 65, 69]]];
  const events = BARS.flatMap(([b, tri], i) => [b, ...tri].map((note) => ({ note, velocity: 80, onMs: i * 2000, offMs: i * 2000 + 1900 })));
  const r = await app.call('POST', '/recordings', { title: 'Riff', tempo: 120, events });
  const ok = await app.call('POST', `/recordings/${r.body.id}/riff`, { challenge: { id: 'pop', key: 'C' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.challenge.passed, true, JSON.stringify(ok.body.challenge));
  const no = await app.call('POST', `/recordings/${r.body.id}/riff`, { challenge: { id: 'fifties', key: 'C' } });
  assert.equal(no.body.challenge.passed, false);
  assert.ok(no.body.challenge.bars.some((b) => !b.ok));
});

test('API: challenge bars carry the voicing of each bar', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const events = [[48, [60, 64, 67]], [43, [59, 62, 67]], [45, [64, 69, 72]], [41, [60, 65, 69]]]
    .flatMap(([b, tri], i) => [b, ...tri].map((note) => ({ note, velocity: 80, onMs: i * 2000, offMs: i * 2000 + 1900 })));
  const r = await app.call('POST', '/recordings', { title: 'Riff', tempo: 120, events });
  const res = await app.call('POST', `/recordings/${r.body.id}/riff`, { challenge: { id: 'pop', key: 'A' } });
  assert.equal(res.body.challenge.key, 'A');
  assert.equal(res.body.challenge.passed, false);
  const ok = await app.call('POST', `/recordings/${r.body.id}/riff`, { challenge: { id: 'pop', key: 'C' } });
  const v = ok.body.challenge.bars[2].voicing;
  assert.deepEqual([v.trebleNames, v.inversion, v.bassNames], [['E4', 'A4', 'C5'], '2nd inversion', ['A2']]);
  const bad = await app.call('POST', `/recordings/${r.body.id}/riff`, { mode: 'lesson', voicing: 'sideways' });
  assert.equal(bad.status, 400);
});
