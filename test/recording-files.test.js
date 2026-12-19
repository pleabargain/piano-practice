import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, takeOf } from './helpers.js';

let app, piece;
test.before(async () => { app = await startApp(); piece = (await app.call('GET', '/pieces')).body.items[0]; });
test.after(() => app.close());

const NAME = /^[a-z0-9-]+-recording-\d+-notes-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.mid$/;
const make = (extra = {}) => app.call('POST', '/recordings', { pieceId: piece.id, tempo: piece.tempo, startedAt: '2026-12-19T16:47:12.404Z', events: takeOf(piece).slice(0, 18), ...extra });

test('saving a take writes a .mid and reports name, folder, piece and size', async () => {
  const res = await make();
  assert.equal(res.status, 201);
  const f = res.body.file;
  assert.match(f.name, NAME);
  assert.ok(f.name.startsWith(piece.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)));
  assert.equal(f.notes, 18);
  assert.ok(f.name.includes('-recording-18-notes-2026-12-19T16-47-12-404Z'));
  assert.deepEqual(f.piece, { id: piece.id, title: piece.title });
  assert.equal(f.path, path.join(f.folder, f.name));
  assert.ok(path.isAbsolute(f.path));
  assert.equal(f.folder, path.join(app.dir, 'recordings'));
  const onDisk = fs.readFileSync(f.path);
  assert.equal(onDisk.length, f.bytes);
  assert.equal(onDisk.subarray(0, 4).toString(), 'MThd');
});

test('GET /midi downloads the same bytes with the file name', async () => {
  const rec = (await make({ startedAt: '2026-12-19T17:00:00.000Z' })).body;
  const res = await app.call('GET', `/recordings/${rec.id}/midi`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/midi');
  assert.match(res.headers.get('content-disposition'), new RegExp(`attachment; filename="${rec.file.name}"`));
  assert.deepEqual(res.raw, fs.readFileSync(rec.file.path));
});

test('the file is recreated if it was deleted from disk', async () => {
  const rec = (await make({ startedAt: '2026-12-19T17:01:00.000Z' })).body;
  fs.unlinkSync(rec.file.path);
  const res = await app.call('GET', `/recordings/${rec.id}/midi`);
  assert.equal(res.status, 200);
  assert.ok(fs.existsSync(rec.file.path));
  assert.equal(res.raw.subarray(0, 4).toString(), 'MThd');
});

test('same start time twice never overwrites an earlier take', async () => {
  const a = (await make({ startedAt: '2026-12-19T18:00:00.000Z' })).body.file;
  const b = (await make({ startedAt: '2026-12-19T18:00:00.000Z' })).body.file;
  assert.notEqual(a.name, b.name);
  assert.ok(fs.existsSync(a.path) && fs.existsSync(b.path));
  assert.match(b.name, /-2\.mid$/);
});

test('editing a take renames its file (note count changes) and removes the old one', async () => {
  const rec = (await make({ startedAt: '2026-12-19T19:00:00.000Z' })).body;
  const patched = await app.call('PATCH', `/recordings/${rec.id}`, { events: takeOf(piece).slice(0, 5) });
  assert.equal(patched.status, 200);
  assert.match(patched.body.file.name, /-recording-5-notes-/);
  assert.ok(!fs.existsSync(rec.file.path), 'old file removed');
  assert.ok(fs.existsSync(patched.body.file.path));
});

test('deleting a take deletes its file', async () => {
  const rec = (await make({ startedAt: '2026-12-19T20:00:00.000Z' })).body;
  assert.equal((await app.call('DELETE', `/recordings/${rec.id}`)).status, 204);
  assert.ok(!fs.existsSync(rec.file.path));
});

test('a take with no piece still gets a sensible name; health reports the folder', async () => {
  const res = await app.call('POST', '/recordings', { title: 'My jam', tempo: 100, startedAt: '2026-12-19T21:00:00.000Z', events: [{ note: 60, onMs: 0, offMs: 200 }] });
  assert.match(res.body.file.name, /^my-jam-recording-1-notes-/);
  assert.equal(res.body.file.piece, null);
  assert.equal((await app.call('GET', '/health')).body.recordingsDir, path.join(app.dir, 'recordings'));
});

test('unknown recording id gives a clear 404 for the download', async () => {
  const res = await app.call('GET', '/recordings/r_nope/midi');
  assert.equal(res.status, 404);
  assert.match(res.body.error.message, /r_nope/);
});
