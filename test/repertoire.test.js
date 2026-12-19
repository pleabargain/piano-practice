import test from 'node:test';
import assert from 'node:assert/strict';
import { findRepertoire, familyOf, REPERTOIRE, FAMILIES } from '../server/repertoire.js';
import { startApp } from './helpers.js';

test('rhythm figures map to families', () => {
  assert.equal(familyOf('eighth off-beat'), 'syncopation');
  assert.equal(familyOf('quarter off-beat'), 'syncopation');
  assert.equal(familyOf('dotted quarter on-beat'), 'dotted');
  assert.equal(familyOf('sixteenth sub-beat'), 'sixteenths');
  assert.equal(familyOf('eighth on-beat'), 'eighths');
  assert.equal(familyOf('half on-beat'), 'steady');
  assert.equal(familyOf(''), null);
});

test('every entry names a source page and uses only known families', () => {
  assert.ok(REPERTOIRE.length >= 10);
  for (const p of REPERTOIRE) {
    assert.ok(p.title && p.composer && p.why, p.title);
    assert.ok(p.sources.length >= 1, `${p.title} needs a source`);
    for (const s of p.sources) assert.match(s.url, /^https:\/\//, `${p.title}: ${s.url}`);
    for (const f of p.families) assert.ok(FAMILIES[f], `${p.title}: unknown family ${f}`);
  }
});

test('lookup by family, figure and time signature', () => {
  assert.ok(findRepertoire({ figure: 'eighth off-beat' }).items.some((p) => p.title === 'The Entertainer'));
  assert.ok(findRepertoire({ family: 'dotted' }).items.some((p) => p.title === 'Ode to Joy'));
  const waltz = findRepertoire({ family: 'waltz', timeSignature: '3/4' });
  assert.ok(waltz.total >= 3 && waltz.items.every((p) => p.timeSignature === '3/4'));
  assert.equal(findRepertoire({ family: 'waltz', timeSignature: '4/4' }).total, 0);
});

test('rhythms without curated pieces still offer a web search made of generic words only', () => {
  const r = findRepertoire({ family: 'sixteenths' });
  assert.equal(r.total, 0);
  assert.match(r.note, /web search/);
  const q = decodeURIComponent(r.searchUrl.split('q=')[1]);
  assert.match(q, /piano/);
  assert.match(r.searchUrl, /^https:\/\/www\.google\.com\/search\?q=/);
  assert.doesNotMatch(q, /@|dennis|piano-practice|p_[0-9a-f]{8}/i, 'nothing about the user or their data in the query');
});

test('API returns the same data and meaningful errors', async () => {
  const app = await startApp();
  try {
    const ok = await app.call('GET', '/repertoire?figure=eighth%20off-beat');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.family, 'syncopation');
    assert.ok(ok.body.families.syncopation);
    const none = await app.call('GET', '/repertoire');
    assert.equal(none.status, 400);
    assert.match(none.body.error.hint, /syncopation/);
    const bad = await app.call('GET', '/repertoire?family=polka');
    assert.match(bad.body.error.message, /"polka"/);
  } finally { app.close(); }
});
