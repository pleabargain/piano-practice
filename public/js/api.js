// Thin client for /api/v1 that turns every failure into a readable ApiClientError.

export class ApiClientError extends Error {
  constructor(message, { status, code, hint, details } = {}) {
    super(message);
    this.status = status; this.code = code; this.hint = hint; this.details = details;
  }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiClientError('Cannot reach the practice server.', { code: 'network', hint: 'Make sure it is running (npm start in the project folder) and that you opened this page from http://localhost:3000.' });
  }
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* handled below */ }
  if (!res.ok) {
    const e = data && data.error;
    throw new ApiClientError(e ? e.message : `The server answered ${res.status} ${res.statusText} without details.`, { status: res.status, code: e && e.code, hint: e && e.hint, details: e && e.details });
  }
  if (data === null) throw new ApiClientError('The server sent a reply that is not valid JSON.', { status: res.status, hint: 'Reload the page; if it persists check the server console.' });
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b) => request('PUT', p, b),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
};
