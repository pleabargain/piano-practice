// Thin client for /api/v1 that turns every failure into a readable ApiClientError.

export class ApiClientError extends Error {
  constructor(message, { status, code, hint, details, requestId, request } = {}) {
    super(message);
    this.status = status; this.code = code; this.hint = hint; this.details = details;
    this.requestId = requestId; this.request = request; // match these to the server log
  }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw new ApiClientError(`Cannot reach the practice server at ${location.origin}/api/v1${path} (${(e && e.message) || 'network error'}).`, { code: 'network', request: `${method} /api/v1${path}`, hint: 'Make sure it is running (npm start in the project folder) and that you opened this page from http://localhost:3000.' });
  }
  const requestId = res.headers.get('X-Request-Id') || undefined;
  const request = `${method} /api/v1${path}`;
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  const snippet = text.slice(0, 160).replace(/\s+/g, ' ');
  if (!res.ok) {
    const e = data && data.error;
    throw new ApiClientError(e ? e.message : `${request} answered ${res.status} ${res.statusText} and the reply was not a recognised error (${snippet || 'empty body'}).`, { status: res.status, code: e ? e.code : 'unrecognised_error', hint: e ? e.hint : 'Something between the page and the server (a proxy or another program on this port) replied. Check that the app was started with npm start.', details: e && e.details, requestId: (e && e.requestId) || requestId, request: (e && e.request) || request });
  }
  if (data === null) throw new ApiClientError(`${request} succeeded (${res.status}) but the reply is not valid JSON (${snippet || 'empty body'}).`, { status: res.status, code: 'bad_reply', requestId, request, hint: 'Reload the page; if it persists check the server console.' });
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b) => request('PUT', p, b),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
};
