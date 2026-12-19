import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { generatePiece, validateGenerateParams, PATTERNS } from '../server/generate.js';
import { validatePiece } from '../server/validate.js';
import { barLength } from '../server/rhythm.js';

let server, base, dir;
test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-test-'));
  server = createApp({ dataDir: dir });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}/api/v1`;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const call = async (method, url, body, headers = { 'Content-Type': 'application/json' }) => {
  const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
};
const expectError = (res, status, code) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.ok(res.body.error.message.length > 15, 'message should be meaningful');
};

test('seed pieces exist and are valid', async () => {
  const res = await call('GET', '/pieces');
  assert.equal(res.status, 200);
  assert.ok(res.body.total >= 4);
});

test('every pattern fills its bar exactly', () => {
  for (const [ts, levels] of Object.entries(PATTERNS)) {
    const len = barLength(ts.split('/').map(Number));
    for (const pats of Object.values(levels)) for (const p of pats) assert.equal(p.reduce((s, d) => s + Math.abs(d), 0), len, `${ts} ${p}`);
  }
});

test('generator output validates for all time signatures, levels and keys', () => {
  for (const timeSignature of [[4, 4], [3, 4], [2, 4]]) for (const difficulty of [1, 2, 3, 4]) for (const key of ['C', 'Bb', 'E', 'Ab']) {
    for (const progression of ['pop', 'blues', 'ii-V-I']) {
      const { piece } = generatePiece(validateGenerateParams({ key, timeSignature, difficulty, progression, seed: 5 }));
      validatePiece(piece);
    }
  }
});

test('generator is reproducible with a seed and leans on weak figures', () => {
  const p = validateGenerateParams({ difficulty: 3, seed: 9, bars: 16 });
  assert.deepEqual(generatePiece(p).piece, generatePiece(p).piece);
  const { meta } = generatePiece(p, [{ figure: 'dotted quarter on-beat', score: 0 }]);
  assert.ok(meta.weakFiguresTargeted.includes('dotted quarter on-beat'));
});

test('piece CRUD round trip', async () => {
  const gen = await call('POST', '/generate', { difficulty: 2, seed: 3 });
  assert.equal(gen.status, 200);
  assert.equal(gen.body.saved, false);
  const created = await call('POST', '/pieces', gen.body.piece);
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.equal((await call('GET', `/pieces/${id}`)).body.title, gen.body.piece.title);
  const patched = await call('PATCH', `/pieces/${id}`, { title: 'Renamed', tempo: 60 });
  assert.equal(patched.body.title, 'Renamed');
  assert.equal(patched.body.tempo, 60);
  const bar = await call('GET', `/pieces/${id}/measures/2`);
  assert.equal(bar.body.bar, 2);
  expectError(await call('GET', `/pieces/${id}/measures/99`), 404, 'bar_not_found');
  expectError(await call('GET', `/pieces/${id}/measures/abc`), 400, 'invalid_bar');
  assert.equal((await call('GET', `/pieces/${id}/chords`)).body.chords.length, 4);
  assert.equal((await call('DELETE', `/pieces/${id}`)).status, 204);
  expectError(await call('GET', `/pieces/${id}`), 404, 'piece_not_found');
});

test('error messages are meaningful', async () => {
  expectError(await call('GET', '/nothing'), 404, 'route_not_found');
  const m = await call('DELETE', '/health');
  expectError(m, 405, 'method_not_allowed');
  assert.match(m.headers.get('allow'), /GET/);
  expectError(await call('POST', '/pieces', '{bad json'), 400, 'invalid_json');
  expectError(await call('POST', '/pieces', '{}', { 'Content-Type': 'text/plain' }), 415, 'unsupported_media_type');
  expectError(await call('POST', '/pieces', undefined), 400, 'body_required');
  const v = await call('POST', '/pieces', { title: '', tempo: 999, key: 'H', measures: [] });
  expectError(v, 400, 'validation_failed');
  assert.ok(v.body.error.details.length >= 4);
  assert.ok(v.body.error.details.every((d) => d.field && d.problem));
  expectError(await call('GET', '/pieces?limit=abc'), 400, 'invalid_query');
  expectError(await call('POST', '/generate', { progression: 'nope' }), 400, 'invalid_generate_params');
  expectError(await call('POST', '/generate', { progression: ['I', 'Hm'] }), 400, 'invalid_generate_params');
});

test('a bar that does not add up is rejected with 422', async () => {
  const gen = (await call('POST', '/generate', { seed: 1 })).body.piece;
  gen.measures[1].treble[0].duration = 0.25; // bar no longer filled
  const res = await call('POST', '/pieces', gen);
  expectError(res, 422, 'unprocessable');
  assert.match(res.body.error.message, /bar 2 treble/i);
});

test('413 for oversized bodies', async () => {
  const big = JSON.stringify({ title: 'x'.repeat(6 * 1024 * 1024) });
  expectError(await call('POST', '/pieces', big), 413, 'body_too_large');
});

test('recording -> analyze -> generate from weak spots', async () => {
  const pieces = (await call('GET', '/pieces')).body.items;
  const piece = pieces[0];
  const beatMs = 60000 / piece.tempo;
  const len = barLength(piece.timeSignature);
  const events = (shift, skipBar) => piece.measures.flatMap((m, bi) => ['treble', 'bass'].flatMap((h) => m[h].flatMap((e) => (bi + 1 === skipBar ? [] : e.pitches.map((n) => ({ note: n, velocity: 80, onMs: (bi * len + e.beat) * beatMs + shift, offMs: (bi * len + e.beat + e.duration) * beatMs + shift }))))));

  const perfect = await call('POST', '/recordings', { pieceId: piece.id, tempo: piece.tempo, events: events(0) });
  assert.equal(perfect.status, 201);
  let a = await call('POST', `/recordings/${perfect.body.id}/analyze`, {});
  assert.equal(a.body.summary.overall, 100);
  assert.equal(a.body.summary.tendency, 'steady');

  const late = await call('POST', '/recordings', { pieceId: piece.id, tempo: piece.tempo, events: events(beatMs * 0.2, 2) });
  a = await call('POST', `/recordings/${late.body.id}/analyze`);
  assert.equal(a.body.summary.tendency, 'dragging');
  assert.ok(a.body.summary.missed > 0);
  assert.equal(a.body.bars[1].accuracy, 0);
  assert.ok(a.body.feedback.some((f) => /bar/i.test(f)));
  assert.equal((await call('GET', `/recordings/${late.body.id}/analysis`)).status, 200);

  const g = await call('POST', '/generate?save=true', { difficulty: 3, basedOnRecordingId: late.body.id, seed: 2 });
  assert.equal(g.status, 201);
  assert.ok(g.body.piece.id);

  const wrong = await call('POST', '/recordings', { pieceId: piece.id, tempo: piece.tempo, events: events(0).map((e, i) => (i === 0 ? { ...e, note: e.note + 1 } : e)) });
  a = await call('POST', `/recordings/${wrong.body.id}/analyze`);
  assert.equal(a.body.summary.wrong, 1);

  const conv = await call('POST', `/recordings/${perfect.body.id}/to-piece`);
  assert.equal(conv.status, 200);
  assert.equal(conv.body.measures.length, piece.measures.length);

  expectError(await call('DELETE', `/pieces/${piece.id}`), 409, 'piece_in_use');
  assert.equal((await call('DELETE', `/pieces/${piece.id}?force=true`)).status, 204);
  assert.equal((await call('GET', `/recordings/${perfect.body.id}`)).body.pieceId, null);
  expectError(await call('POST', `/recordings/${perfect.body.id}/analyze`, {}), 422, 'no_piece_to_compare');
  expectError(await call('GET', `/recordings/${perfect.body.id}/analysis`), 404, 'analysis_not_found');
});

test('recording validation', async () => {
  const res = await call('POST', '/recordings', { tempo: 5, events: [{ note: 200, onMs: 'x', offMs: 1 }], pieceId: 'p_missing' });
  expectError(res, 400, 'validation_failed');
  expectError(await call('POST', '/recordings', { pieceId: 'p_missing', tempo: 80, events: [] }), 422, 'unknown_piece');
  expectError(await call('GET', '/recordings/r_nope'), 404, 'recording_not_found');
  expectError(await call('POST', '/recordings/r_nope/analyze', {}), 404, 'recording_not_found');
});
