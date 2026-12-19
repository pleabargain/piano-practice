import { ApiError, errorBody } from './errors.js';

const MAX_BODY = 5 * 1024 * 1024;

function compile(pattern) {
  const names = [];
  const re = pattern.replace(/:([a-zA-Z]+)/g, (_, n) => { names.push(n); return '([^/]+)'; });
  return { regex: new RegExp(`^${re}/?$`), names };
}

export function send(res, status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body, null, 2);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

async function readBody(req) {
  const len = Number(req.headers['content-length'] || 0);
  if (len > MAX_BODY) {
    req.resume();
    throw new ApiError(413, 'body_too_large', `Request body is ${len} bytes; the limit is ${MAX_BODY}.`, { hint: 'Send fewer events per recording.' });
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new ApiError(413, 'body_too_large', `Request body exceeds ${MAX_BODY} bytes.`, { hint: 'Send fewer events per recording.' });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class Router {
  constructor() { this.routes = []; }

  add(method, pattern, handler) {
    this.routes.push({ method, ...compile(pattern), handler });
  }

  async handle(req, res, url) {
    const pathname = url.pathname;
    const matches = [];
    for (const r of this.routes) {
      const m = r.regex.exec(pathname);
      if (m) matches.push({ r, m });
    }
    if (!matches.length) {
      throw new ApiError(404, 'route_not_found', `There is no endpoint ${req.method} ${pathname}.`, { hint: 'GET /api/v1 lists every endpoint.' });
    }
    const hit = matches.find((x) => x.r.method === req.method);
    if (!hit) {
      const allowed = [...new Set(matches.map((x) => x.r.method))].join(', ');
      throw Object.assign(new ApiError(405, 'method_not_allowed', `${req.method} is not allowed on ${pathname}. Allowed: ${allowed}.`, { hint: `Use one of: ${allowed}.` }), { headers: { Allow: allowed } });
    }
    const params = {};
    hit.r.names.forEach((n, i) => { params[n] = decodeURIComponent(hit.m[i + 1]); });
    const query = Object.fromEntries(url.searchParams);

    let rawBody;
    const ctx = {
      req, params, query,
      body: async ({ required = true } = {}) => {
        if (rawBody === undefined) rawBody = await readBody(req);
        if (!rawBody.trim()) {
          if (required) throw new ApiError(400, 'body_required', 'This request needs a JSON body but the body was empty.', { hint: 'Send a JSON object with Content-Type: application/json.' });
          return {};
        }
        const ct = req.headers['content-type'] || '';
        if (!ct.includes('application/json')) {
          throw new ApiError(415, 'unsupported_media_type', `Content-Type "${ct || 'missing'}" is not supported.`, { hint: 'Send the body as JSON with the header Content-Type: application/json.' });
        }
        try { return JSON.parse(rawBody); } catch (e) {
          throw new ApiError(400, 'invalid_json', `The request body is not valid JSON: ${e.message}`, { hint: 'Check for missing commas, quotes or brackets near the position mentioned.' });
        }
      },
    };
    const result = await hit.r.handler(ctx);
    if (result === undefined) return send(res, 204);
    return send(res, result.status || 200, result.body);
  }
}

export function sendError(res, err) {
  if (err instanceof ApiError) return send(res, err.status, errorBody(err), err.headers || {});
  console.error(err);
  return send(res, 500, errorBody(new ApiError(500, 'internal_error', 'The server hit an unexpected problem handling this request.', { hint: 'Try again; if it keeps happening check the server console and report the bug.' })));
}
