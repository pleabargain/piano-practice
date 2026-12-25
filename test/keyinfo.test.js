import test from 'node:test';
import assert from 'node:assert/strict';
import { keyInfo, keyMode, KEY_TABLE } from '../public/js/keyinfo.js';
import { KEYS } from '../server/theory.js';

test('the browser key table matches the server', () => {
  assert.deepEqual(KEY_TABLE, KEYS);
});

test('keyInfo names the key, signature, scale and relative minor', () => {
  const g = keyInfo('G', ['G', 'C', 'D', 'G']);
  assert.equal(g.name, 'G major');
  assert.equal(g.signature, '1 sharp (F♯)');
  assert.equal(g.scale, 'G A B C D E F♯');
  assert.equal(g.relativeMinor, 'E minor');
  assert.deepEqual(g.outside, []);
  assert.equal(g.heardAs, null);
  assert.equal(keyInfo('Bb').signature, '2 flats (B♭ E♭)');
  assert.equal(keyInfo('C').signature, 'no sharps or flats');
});

test('chords outside the key are flagged, with a key they all fit', () => {
  const k = keyInfo('G', ['Am', 'G', 'F', 'G']);
  assert.deepEqual(k.outside, ['F']);
  assert.equal(k.suggestion.key, 'C');
  assert.equal(k.suggestion.also, 'C major / A minor');
  assert.equal(k.suggestion.name, 'A minor', 'starts on Am, so heard as A minor');
});

test('keyMode: relative minor when the music starts or ends on vi and dwells on it', () => {
  assert.equal(keyMode('C', ['Am', 'G', 'F', 'G']).name, 'A minor');
  assert.equal(keyMode('C', ['C', 'G', 'Am', 'F']).name, 'C major');
  assert.equal(keyMode('C', ['Am', 'C', 'C', 'C']).name, 'C major', 'more time on C than Am');
  assert.equal(keyMode('G', []).name, 'G major');
});
