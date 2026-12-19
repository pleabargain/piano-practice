import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { origin: 'http://localhost:3000' };
const { api, ApiClientError } = await import('../public/js/api.js');

const reply = (status, body, headers = {}) => async () => ({
  ok: status >= 200 && status < 300, status, statusText: 'X',
  headers: { get: (h) => headers[h.toLowerCase()] ?? headers[h] ?? null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

test('server errors keep code, hint, details, request id and request line', async () => {
  globalThis.fetch = reply(400, { error: { code: 'validation_failed', message: 'tempo: bad', hint: 'fix it', details: [{ field: 'tempo', problem: 'bad' }], requestId: 'abcd1234', request: 'POST /api/v1/pieces' } }, { 'x-request-id': 'abcd1234' });
  await assert.rejects(api.post('/pieces', {}), (e) => {
    assert.ok(e instanceof ApiClientError);
    assert.deepEqual([e.status, e.code, e.hint, e.requestId, e.request], [400, 'validation_failed', 'fix it', 'abcd1234', 'POST /api/v1/pieces']);
    assert.equal(e.details[0].field, 'tempo');
    return true;
  });
});

test('network failure names the URL and the underlying reason', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(api.get('/pieces'), (e) => /localhost:3000\/api\/v1\/pieces.*fetch failed/.test(e.message) && e.code === 'network' && /npm start/.test(e.hint) && e.request === 'GET /api/v1/pieces');
});

test('a non-JSON error (proxy, wrong server) shows status, request and the start of the reply', async () => {
  globalThis.fetch = reply(502, '<html><body>Bad Gateway from nginx</body></html>', { 'x-request-id': 'zz' });
  await assert.rejects(api.get('/pieces'), (e) => e.status === 502 && e.code === 'unrecognised_error' && /GET \/api\/v1\/pieces answered 502/.test(e.message) && /Bad Gateway/.test(e.message) && /proxy|another program/.test(e.hint) && e.requestId === 'zz');
});

test('a 200 that is not JSON is reported, not swallowed', async () => {
  globalThis.fetch = reply(200, 'oops not json');
  await assert.rejects(api.get('/health'), (e) => e.code === 'bad_reply' && /not valid JSON.*oops/.test(e.message));
});

test('204 returns null and success returns the data', async () => {
  globalThis.fetch = async () => ({ ok: true, status: 204, headers: { get: () => null }, text: async () => '' });
  assert.equal(await api.del('/pieces/x'), null);
  globalThis.fetch = reply(200, { ok: 1 });
  assert.deepEqual(await api.get('/health'), { ok: 1 });
});
