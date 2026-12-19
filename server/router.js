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
    hit.r.names.forEach((n, i) => {
      try { params[n] = decodeURIComponent(hit.m[i + 1]); } catch {
        throw new ApiError(400, 'bad_path', `The URL segment "${hit.m[i + 1]}" has invalid percent-encoding.`, { hint: 'Encode special characters properly, for example a space is %20.' });
      }
    });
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
        let parsed;
        try { parsed = JSON.parse(rawBody); } catch (e) {
          throw new ApiError(400, 'invalid_json', `The request body is not valid JSON: ${e.message}`, { hint: 'Check for missing commas, quotes or brackets near the position mentioned.', details: [{ field: '(body)', problem: `starts with: ${rawBody.slice(0, 60).replace(/\s+/g, ' ')}` }] });
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const kind = parsed === null ? 'null' : Array.isArray(parsed) ? 'an array' : `a ${typeof parsed}`;
          throw new ApiError(400, 'invalid_body', `The request body must be a JSON object like {"field": value}, but ${kind} was sent.`, { hint: 'Wrap the fields in a JSON object.', details: [{ field: '(body)', problem: `received ${kind}` }] });
        }
        return parsed;
      },
    };
    const result = await hit.r.handler(ctx);
    if (result === undefined) return send(res, 204);
    if (result.raw) { res.writeHead(200, { 'Cache-Control': 'no-store', ...result.raw.headers }); return res.end(result.raw.buffer); }
    return send(res, result.status || 200, result.body);
  }
}

export function sendError(res, err, req) {
  if (err instanceof ApiError) return send(res, err.status, errorBody(err, req), err.headers || {});
  // A bug on our side: log everything under the request id and return enough to find it.
  const id = req ? req.id : 'unknown';
  console.error(`[${id}] ${req ? `${req.method} ${req.url}` : ''} failed with an unexpected error:`, err);
  const name = (err && err.name) || 'Error';
  const msg = (err && err.message) || String(err);
  const frame = String((err && err.stack) || '').split('\n').find((l) => l.trim().startsWith('at ')) || '';
  return send(res, 500, errorBody(new ApiError(500, 'internal_error', `The server hit an unexpected ${name} while handling ${req ? `${req.method} ${String(req.url).split('?')[0]}` : 'the request'}: ${msg}`, {
    hint: `This is a bug in the server, not in your input. Search the server console for [${id}] to see the full stack trace and include it in a bug report.`,
    details: [{ field: 'cause', problem: `${name}: ${msg}` }, ...(frame ? [{ field: 'location', problem: frame.trim() }] : [])],
  }), req));
}
