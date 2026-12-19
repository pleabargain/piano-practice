import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

// The contract: any error the API returns must contain enough to chase the root cause.
//   code      machine-readable, snake_case
//   message   specific (names the thing that was wrong), not "error"/"failed"
//   hint      what to do about it
//   requestId same id as the X-Request-Id header, so it can be found in the server log
//   request   "METHOD /path" that failed
function assertMeaningful(res, label) {
  const where = `${label}: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;
  const e = res.body && res.body.error;
  assert.ok(e, `no error object. ${where}`);
  assert.match(e.code, /^[a-z][a-z0-9_]+$/, `bad code. ${where}`);
  assert.ok(typeof e.message === 'string' && e.message.length >= 20, `message too short to be useful. ${where}`);
  assert.doesNotMatch(e.message, /^(error|failed|bad request|invalid|undefined|\[object Object\])\.?$/i, `generic message. ${where}`);
  assert.doesNotMatch(e.message, /undefined|\[object Object\]|NaN/, `message leaks a bug (undefined/NaN/[object Object]). ${where}`);
  assert.ok(typeof e.hint === 'string' && e.hint.length >= 10, `missing hint. ${where}`);
  assert.match(e.requestId, /^[0-9a-f]{8}$/, `missing requestId. ${where}`);
  assert.equal(res.headers.get('x-request-id'), e.requestId, `X-Request-Id header differs. ${where}`);
  assert.match(e.request, /^[A-Z]+ \//, `missing request. ${where}`);
  if (e.details) for (const d of e.details) assert.ok(d.field && d.problem && !/undefined/.test(d.problem), `bad detail ${JSON.stringify(d)}. ${where}`);
  if (e.code === 'validation_failed' || e.code === 'unprocessable') assert.ok(e.details && e.details.length, `validation error without details. ${where}`);
  assert.ok(res.status < 500 || ['internal_error', 'storage_failed'].includes(e.code), where);
}

let server, base, dir, origin;
test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-err-'));
  server = createApp({ dataDir: dir });
  await new Promise((r) => server.listen(0, r));
  origin = `http://localhost:${server.address().port}`;
  base = `${origin}/api/v1`;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function call(method, url, body, headers = { 'Content-Type': 'application/json' }, absolute = false) {
  const res = await fetch(absolute ? origin + url : base + url, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { notJson: text.slice(0, 200) }; }
  return { status: res.status, body: parsed, headers: res.headers };
}

test('each known failure names the exact problem', async () => {
  const piece = (await call('GET', '/pieces')).body.items[0];
  const cases = [
    ['GET', '/nope', undefined, 404, 'route_not_found', /GET \/api\/v1\/nope/],
    ['GET', '/pieces/p_missing', undefined, 404, 'piece_not_found', /p_missing/],
    ['GET', '/recordings/r_missing', undefined, 404, 'recording_not_found', /r_missing/],
    ['GET', `/pieces/${piece.id}/measures/99`, undefined, 404, 'bar_not_found', /has \d+ bars; bar 99 does not exist/],
    ['GET', `/pieces/${piece.id}/measures/0`, undefined, 400, 'invalid_bar', /"0"/],
    ['DELETE', '/health', undefined, 405, 'method_not_allowed', /DELETE.*\/health.*GET/],
    ['POST', '/pieces', '{"title":', 400, 'invalid_json', /not valid JSON/],
    ['POST', '/pieces', 'null', 400, 'invalid_body', /null was sent/],
    ['POST', '/pieces', '[1]', 400, 'invalid_body', /an array was sent/],
    ['POST', '/pieces', '42', 400, 'invalid_body', /a number was sent/],
    ['POST', '/pieces', { title: '', tempo: 'fast', key: 'H', measures: [] }, 400, 'validation_failed', /problems? found/],
    ['GET', '/pieces?limit=zero', undefined, 400, 'invalid_query', /"limit".*"zero"/],
    ['GET', '/pieces/%E0%A4%A', undefined, 400, 'bad_path', /%E0%A4%A/],
    ['POST', '/generate', { progression: ['I', 'Zm9'] }, 400, 'invalid_generate_params', /Zm9/],
    ['POST', '/generate', { key: 'H' }, 400, 'invalid_generate_params', /"H"/],
    ['POST', '/generate', { difficulty: 9 }, 400, 'invalid_generate_params', /difficulty/],
    ['GET', '/repertoire', undefined, 400, 'missing_rhythm', /family/],
    ['GET', '/repertoire?family=polka', undefined, 400, 'unknown_family', /"polka"/],
    ['POST', '/recordings', { tempo: 80, events: [{ note: 200, onMs: 'x', offMs: 1 }] }, 400, 'validation_failed', /events\[0\]/],
    ['POST', '/recordings', { tempo: 80, events: [], pieceId: 'p_gone' }, 422, 'unknown_piece', /p_gone/],
    ['POST', '/recordings/r_missing/analyze', {}, 404, 'recording_not_found', /r_missing/],
    ['GET', '/recordings/r_missing/analysis', undefined, 404, 'recording_not_found', /r_missing/],
  ];
  for (const [method, url, body, status, code, msg] of cases) {
    const res = await call(method, url, body);
    assert.equal(res.status, status, `${method} ${url} -> ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code, `${method} ${url}`);
    assert.match(res.body.error.message, msg, `${method} ${url} message`);
    assertMeaningful(res, `${method} ${url}`);
  }
  assertMeaningful(await call('POST', '/pieces', '{}', { 'Content-Type': 'text/plain' }), 'wrong content type');
  assertMeaningful(await call('POST', '/pieces', undefined), 'empty body');
  assertMeaningful(await call('POST', '/pieces', JSON.stringify({ title: 'x'.repeat(6 * 1024 * 1024) })), 'too large');
  assertMeaningful(await call('GET', '/missing.html', undefined, {}, true), 'missing static file');
  assertMeaningful(await call('POST', '/index.html', '{}', undefined, true), 'POST to static');
  assertMeaningful(await call('GET', '/api/v2/pieces', undefined, {}, true), 'unknown api version');
});

test('invalid_json points at the offending text', async () => {
  const res = await call('POST', '/pieces', '{"title": "x",, }');
  assert.match(res.body.error.message, /position|line|column/i);
  assert.match(res.body.error.details[0].problem, /\{"title": "x",, \}/);
});

test('fuzz: no input can produce an anonymous error or a 500', async () => {
  const piece = (await call('GET', '/pieces')).body.items[0];
  const rec = (await call('POST', '/recordings', { pieceId: piece.id, tempo: 80, events: [{ note: 60, onMs: 0, offMs: 100 }] })).body;
  const bodies = [
    '', '{', 'null', '[]', '[1,2]', '"text"', '123', 'true', '{}', '{"a":1}', '{"__proto__":{"x":1}}',
    { title: null }, { title: 5 }, { title: 'x', measures: 'x' }, { title: 'x', measures: [null] }, { title: 'x', measures: [{}] },
    { title: 'x', measures: [{ treble: null, bass: [] }] }, { title: 'x', measures: [{ treble: [null], bass: [1] }] },
    { title: 'x', measures: [{ treble: [{ beat: 'a', duration: {}, pitches: 'c' }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }] },
    { title: 'x', measures: [{ treble: [{ beat: 0, duration: 4, pitches: [64] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }], chords: [null, 5, { bar: 'x' }] },
    { title: 'x', measures: [{ treble: [{ beat: 0, duration: 4, pitches: [64] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }], tags: [{}], timeSignature: null, key: [] },
    { title: 'x'.repeat(500), tempo: 1e308 }, { tempo: -1, events: [] }, { tempo: 80, events: 'x' }, { tempo: 80, events: [null] },
    { tempo: 80, events: [{ note: 60, onMs: 5, offMs: 1 }] }, { tempo: 80, events: [{ note: 1.5, onMs: NaN }] }, { tempo: 80, pieceId: {} , events: [] }, { tempo: 80, startedAt: 'yesterday', events: [] },
    { pieceId: 5 }, { pieceId: null }, { pieceId: piece.id }, { progression: {} }, { progression: [null] }, { progression: [] }, { progression: 'pop', bars: 'x' },
    { timeSignature: 5 }, { timeSignature: 'x' }, { timeSignature: [4] }, { timeSignature: [[4, 4]] }, { bars: 1e9 }, { seed: 1.5 }, { seed: 'a' }, { key: {} }, { tempo: [] },
    { basedOnRecordingId: 5 }, { basedOnRecordingId: {} }, { basedOnRecordingId: 'r_none' }, { basedOnRecordingId: rec.id },
    { title: '\u0000\ud800', tags: ['\u0000'] }, { keys: 'x' }, { timeSignature: [3, 4], key: 'F', title: 'ok' },
  ];
  const targets = [
    ['POST', '/pieces'], ['PUT', `/pieces/${piece.id}`], ['PATCH', `/pieces/${piece.id}`], ['PUT', '/pieces/p_none'], ['PATCH', '/pieces/p_none'],
    ['POST', '/recordings'], ['PUT', `/recordings/${rec.id}`], ['PATCH', `/recordings/${rec.id}`],
    ['POST', `/recordings/${rec.id}/analyze`], ['POST', '/recordings/r_none/analyze'], ['POST', `/recordings/${rec.id}/to-piece`], ['POST', `/recordings/${rec.id}/to-piece?save=true`],
    ['POST', '/generate'], ['POST', '/generate?save=true'],
  ];
  let errors = 0, ok = 0;
  for (const [method, url] of targets) {
    for (const b of bodies) {
      const res = await call(method, url, b);
      if (res.status >= 400) { assertMeaningful(res, `${method} ${url} body=${JSON.stringify(b).slice(0, 120)}`); errors++; } else ok++;
    }
  }
  const urls = [
    '/pieces?limit=-1', '/pieces?limit=1e9', '/pieces?offset=abc', '/pieces?q[]=x&tag[]=y', '/pieces/%00', '/pieces/%', '//pieces', '/pieces/', `/pieces/${piece.id}/measures/1e3`, `/pieces/${piece.id}/measures/-2`,
    `/pieces/${piece.id}/measures/%20`, '/recordings?pieceId=%E0', '/repertoire?family=', '/repertoire?family=syncopation&timeSignature=zz', '/repertoire?figure=%00', '/progressions/x',
  ];
  for (const u of urls) {
    const res = await call('GET', u);
    if (res.status >= 400) { assertMeaningful(res, `GET ${u}`); errors++; } else ok++;
  }
  assert.ok(errors > 100 && ok > 5, `fuzz exercised too little: ${errors} errors / ${ok} ok`);
});

test('unexpected server bugs return the cause and a log reference', async () => {
  const logged = [];
  const spy = mock.method(console, 'error', (...a) => { logged.push(a); });
  const original = server.app.pieces.save;
  server.app.pieces.save = () => { throw new TypeError('boom from test'); };
  try {
    const gen = (await call('POST', '/generate', { seed: 1 })).body.piece;
    const res = await call('POST', '/pieces', gen);
    assert.equal(res.status, 500);
    assertMeaningful(res, 'forced bug');
    const e = res.body.error;
    assert.equal(e.code, 'internal_error');
    assert.match(e.message, /TypeError.*POST \/api\/v1\/pieces.*boom from test/);
    assert.ok(e.details.some((d) => d.field === 'cause' && d.problem === 'TypeError: boom from test'));
    assert.ok(e.details.some((d) => d.field === 'location' && /\.js/.test(d.problem)), 'should point at the failing source line');
    assert.match(e.hint, new RegExp(`\\[${e.requestId}\\]`));
    const line = logged.find((a) => String(a[0]).includes(`[${e.requestId}]`));
    assert.ok(line, 'server log must be findable by request id');
    assert.ok(line[1] instanceof Error && line[1].stack, 'server log must include the stack');
  } finally {
    server.app.pieces.save = original;
    spy.mock.restore();
  }
});

test('disk failures say which file and why', async () => {
  const col = server.app.recordings;
  const original = col.file;
  col.file = path.join(dir, 'no-such-folder', 'recordings.json');
  try {
    const res = await call('POST', '/recordings', { tempo: 80, events: [] });
    assert.equal(res.status, 500);
    assertMeaningful(res, 'disk failure');
    assert.equal(res.body.error.code, 'storage_failed');
    assert.match(res.body.error.message, /no-such-folder/);
    assert.match(res.body.error.message, /ENOENT/);
    assert.ok(res.body.error.details.some((d) => d.field === 'file'));
  } finally { col.file = original; col.items.clear(); }
});

test('a corrupt data file stops startup with the file name and reason', () => {
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-bad-'));
  fs.writeFileSync(path.join(bad, 'pieces.json'), '{not json');
  try { assert.throws(() => createApp({ dataDir: bad }), (e) => /pieces\.json/.test(e.message) && /delete it to start fresh/.test(e.message) && e.message.length > 40); }
  finally { fs.rmSync(bad, { recursive: true, force: true }); }
});
