import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ApiError, notFound, show } from './errors.js';
import { Router, send, sendError } from './router.js';
import { Collection } from './store.js';
import { validatePiece, validateRecording } from './validate.js';
import { analyze } from './analyze.js';
import { generatePiece, validateGenerateParams, chordShapes } from './generate.js';
import { playedShapes, inversionOf, noteLabel } from './voicing.js';
import { recordingToPiece } from './convert.js';
import { readRiff, riffLesson } from './riff.js';
import { listChallenges, getChallenge, checkChallenge } from './challenges.js';
import { transposePiece, targetKey, TARGET_KEYS } from '../public/js/transpose.js';
import { PROGRESSIONS, KEYS } from './theory.js';
import { barLength } from './rhythm.js';
import { findRepertoire, FAMILIES } from './repertoire.js';
import { encodeMidi, recordingFilename } from './midifile.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC = path.join(ROOT, 'public');
const API = '/api/v1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png' };

function paging(query) {
  const num = (name, def, min, max) => {
    if (query[name] === undefined) return def;
    const v = Number(query[name]);
    if (!Number.isInteger(v) || v < min || v > max) throw new ApiError(400, 'invalid_query', `Query parameter "${name}" must be a whole number from ${min} to ${max} (got "${query[name]}").`, { hint: `Use for example ?${name}=${Math.max(min, Math.min(max, name === 'limit' ? 20 : 0))}, or leave it out for the default (${def}).`, details: [{ field: name, problem: `got "${query[name]}"` }] });
    return v;
  };
  return { limit: num('limit', 50, 1, 200), offset: num('offset', 0, 0, 1e9) };
}

const flag = (query, name) => query[name] === 'true' || query[name] === '1';

export function createApp({ dataDir = path.join(ROOT, 'data'), seed = true } = {}) {
  const pieces = new Collection(dataDir, 'pieces');
  const recordings = new Collection(dataDir, 'recordings');
  const analyses = new Collection(dataDir, 'analyses', 'analysis');

  if (seed && !pieces.existed) {
    const presets = [
      { progression: 'pop', key: 'C', difficulty: 1, tempo: 70, seed: 1 },
      { progression: 'fifties', key: 'G', difficulty: 2, tempo: 80, seed: 2 },
      { progression: 'ii-V-I', key: 'F', difficulty: 3, tempo: 80, seed: 3, bars: 8 },
      { progression: 'blues', key: 'C', difficulty: 3, tempo: 90, seed: 4 },
    ];
    for (const p of presets) {
      const { piece } = generatePiece(validateGenerateParams(p));
      pieces.create({ ...validatePiece(piece), tags: [...piece.tags, 'starter'] });
    }
  }

  const recordingsDir = path.resolve(dataDir, 'recordings');
  fs.mkdirSync(recordingsDir, { recursive: true });
  const needId = (v, field, what) => {
    if (typeof v !== 'string' || !v) throw new ApiError(400, 'invalid_id', `${field} must be the id of a ${what} (a non-empty string) but ${show(v)} was sent.`, { hint: `Use an id returned by GET /api/v1/${what}s.`, details: [{ field, problem: `got ${show(v)}` }] });
    return v;
  };
  // Write the take as a standard .mid file and describe it: name, folder, piece, size.
  const writeMidi = (rec, keepName) => {
    const piece = rec.pieceId ? pieces.find(rec.pieceId) : null;
    let name = recordingFilename({ pieceTitle: piece && piece.title, title: rec.title, noteCount: rec.events.length, when: rec.startedAt });
    for (let n = 2; fs.existsSync(path.join(recordingsDir, name)) && name !== keepName; n++) name = name.replace(/(-\d+)?\.mid$/, `-${n}.mid`);
    const full = path.join(recordingsDir, name);
    const buffer = encodeMidi({ events: rec.events, tempo: rec.tempo, timeSignature: piece ? piece.timeSignature : [4, 4], title: `${piece ? piece.title : rec.title} (${rec.events.length} notes)` });
    try { fs.writeFileSync(full, buffer); } catch (e) {
      throw new ApiError(500, 'storage_failed', `Could not save the recording file ${full} (${e.code || e.message}).`, { hint: 'Check that the data folder is writable and the disk is not full.', details: [{ field: 'file', problem: `${full}: ${e.code || ''} ${e.message}` }] });
    }
    return { name, path: full, folder: recordingsDir, bytes: buffer.length, notes: rec.events.length, piece: piece ? { id: piece.id, title: piece.title } : null };
  };
  const dropFile = (rec) => { if (rec && rec.file) try { fs.unlinkSync(rec.file.path); } catch { /* already gone */ } };
  const getPiece = (id) => pieces.get(id);
  const getAnalysis = (rec, piece) => {
    const a = analyze(rec, piece);
    analyses.items.delete(rec.id);
    const saved = { ...a, id: rec.id, createdAt: a.analyzedAt, updatedAt: a.analyzedAt };
    analyses.items.set(rec.id, saved);
    analyses.save();
    return saved;
  };
  const strip = ({ id, createdAt, updatedAt, ...rest }) => rest;

  const r = new Router();

  r.add('GET', API, () => ({
    body: {
      name: 'Piano Practice API', version: 1,
      endpoints: [
        'GET/POST /api/v1/pieces', 'GET/PUT/PATCH/DELETE /api/v1/pieces/:id', 'GET /api/v1/pieces/:id/measures/:bar', 'GET /api/v1/pieces/:id/chords',
        'GET/POST /api/v1/recordings', 'GET/PUT/PATCH/DELETE /api/v1/recordings/:id',
        'POST /api/v1/recordings/:id/analyze', 'POST /api/v1/recordings/:id/riff', 'POST /api/v1/pieces/:id/transpose', 'GET /api/v1/recordings/:id/midi', 'GET /api/v1/recordings/:id/analysis', 'POST /api/v1/recordings/:id/to-piece',
        'POST /api/v1/generate', 'GET /api/v1/repertoire?family=|figure=&timeSignature=', 'GET /api/v1/progressions', 'GET /api/v1/challenges?key=', 'GET /api/v1/health',
      ],
    },
  }));
  r.add('GET', `${API}/health`, () => ({ body: { status: 'ok', pieces: pieces.items.size, recordings: recordings.items.size, dataDir: path.resolve(dataDir), recordingsDir } }));
  r.add('GET', `${API}/challenges`, ({ query }) => ({ body: { items: listChallenges(query.key || 'C') } }));
  r.add('GET', `${API}/progressions`, () => ({
    body: { keys: Object.keys(KEYS), progressions: Object.entries(PROGRESSIONS).map(([id, p]) => ({ id, name: p.name, numerals: p.numerals })) },
  }));

  r.add('GET', `${API}/repertoire`, ({ query }) => ({ body: { ...findRepertoire(query), families: FAMILIES } }));

  // ---- pieces
  r.add('GET', `${API}/pieces`, ({ query }) => {
    const q = (query.q || '').toLowerCase();
    const tag = query.tag;
    return { body: pieces.list({ ...paging(query), filter: (p) => (!q || p.title.toLowerCase().includes(q)) && (!tag || p.tags.includes(tag)) }) };
  });
  r.add('POST', `${API}/pieces`, async ({ body }) => ({ status: 201, body: pieces.create(validatePiece(await body())) }));
  r.add('GET', `${API}/pieces/:id`, ({ params }) => ({ body: getPiece(params.id) }));
  r.add('PUT', `${API}/pieces/:id`, async ({ params, body }) => {
    getPiece(params.id);
    return { body: pieces.replace(params.id, validatePiece(await body())) };
  });
  r.add('PATCH', `${API}/pieces/:id`, async ({ params, body }) => {
    const cur = getPiece(params.id);
    const patch = await body();
    return { body: pieces.replace(params.id, validatePiece({ ...strip(cur), ...patch })) };
  });
  r.add('DELETE', `${API}/pieces/:id`, ({ params, query }) => {
    getPiece(params.id);
    const users = [...recordings.items.values()].filter((x) => x.pieceId === params.id);
    if (users.length && !flag(query, 'force')) {
      throw new ApiError(409, 'piece_in_use', `Piece "${params.id}" cannot be deleted: ${users.length} recording(s) refer to it.`, {
        hint: 'Delete those recordings first, or add ?force=true to detach them (their analyses are discarded).',
        details: users.slice(0, 10).map((x) => ({ field: 'recordings', problem: `${x.id} ("${x.title}")` })),
      });
    }
    for (const x of users) { recordings.replace(x.id, { ...strip(x), pieceId: null }); analyses.items.delete(x.id); }
    if (users.length) analyses.save();
    pieces.delete(params.id);
  });
  r.add('GET', `${API}/pieces/:id/measures/:bar`, ({ params }) => {
    const piece = getPiece(params.id);
    const n = Number(params.bar);
    if (!Number.isInteger(n) || n < 1) throw new ApiError(400, 'invalid_bar', `Bar "${params.bar}" is not a valid bar number.`, { hint: 'Bars are numbered from 1.' });
    if (n > piece.measures.length) throw new ApiError(404, 'bar_not_found', `Piece "${piece.title}" has ${piece.measures.length} bars; bar ${n} does not exist.`, { hint: `Ask for a bar from 1 to ${piece.measures.length}.` });
    return { body: { pieceId: piece.id, bar: n, key: piece.key, timeSignature: piece.timeSignature, tempo: piece.tempo, chords: piece.chords.filter((c) => c.bar === n), measure: piece.measures[n - 1] } };
  });
  r.add('GET', `${API}/pieces/:id/chords`, ({ params }) => {
    const piece = getPiece(params.id);
    return { body: { pieceId: piece.id, key: piece.key, chords: piece.chords } };
  });

  // ---- recordings
  const checkPieceRef = (data) => {
    if (data.pieceId && !pieces.find(data.pieceId)) {
      throw new ApiError(422, 'unknown_piece', `pieceId "${data.pieceId}" does not match any piece.`, { hint: 'Use an id from GET /api/v1/pieces, or null for a free take.', details: [{ field: 'pieceId', problem: 'piece not found' }] });
    }
    return data;
  };
  r.add('GET', `${API}/recordings`, ({ query }) => ({
    body: recordings.list({ ...paging(query), filter: (x) => !query.pieceId || x.pieceId === query.pieceId }),
  }));
  r.add('POST', `${API}/recordings`, async ({ body }) => {
    const data = checkPieceRef(validateRecording(await body()));
    return { status: 201, body: recordings.create({ ...data, file: writeMidi(data) }) };
  });
  r.add('GET', `${API}/recordings/:id`, ({ params }) => ({ body: recordings.get(params.id) }));
  r.add('PUT', `${API}/recordings/:id`, async ({ params, body }) => {
    const old = recordings.get(params.id);
    const data = checkPieceRef(validateRecording(await body()));
    analyses.items.delete(params.id); analyses.save();
    dropFile(old);
    return { body: recordings.replace(params.id, { ...data, file: writeMidi(data) }) };
  });
  r.add('PATCH', `${API}/recordings/:id`, async ({ params, body }) => {
    const cur = recordings.get(params.id);
    const patch = await body();
    const { file: _old, ...rest } = strip(cur);
    const data = checkPieceRef(validateRecording({ ...rest, ...patch }));
    analyses.items.delete(params.id); analyses.save();
    dropFile(cur);
    return { body: recordings.replace(params.id, { ...data, file: writeMidi(data) }) };
  });
  r.add('DELETE', `${API}/recordings/:id`, ({ params }) => {
    dropFile(recordings.get(params.id));
    recordings.delete(params.id);
    if (analyses.find(params.id)) analyses.delete(params.id);
  });
  r.add('POST', `${API}/recordings/:id/analyze`, async ({ params, body }) => {
    const rec = recordings.get(params.id);
    const b = await body({ required: false });
    const pieceId = b.pieceId === undefined ? rec.pieceId : needId(b.pieceId, 'pieceId', 'piece');
    if (!pieceId) {
      throw new ApiError(422, 'no_piece_to_compare', 'This recording is not linked to a piece, so there is nothing to compare it with.', { hint: 'Send {"pieceId":"<id>"} in the body, or set pieceId on the recording.' });
    }
    return { body: getAnalysis(rec, getPiece(pieceId)) };
  });
  r.add('GET', `${API}/recordings/:id/analysis`, ({ params }) => {
    recordings.get(params.id);
    const a = analyses.find(params.id);
    if (!a) throw new ApiError(404, 'analysis_not_found', `Recording "${params.id}" has not been analyzed yet.`, { hint: `Run POST /api/v1/recordings/${params.id}/analyze first.` });
    return { body: a };
  });
  // download the take as a standard MIDI file (re-created on disk if it was never written or was deleted)
  r.add('GET', `${API}/recordings/:id/midi`, ({ params }) => {
    let rec = recordings.get(params.id);
    if (!rec.file || !fs.existsSync(rec.file.path)) {
      rec = recordings.replace(rec.id, { ...strip(rec), file: writeMidi(rec, rec.file && rec.file.name) });
    }
    return { raw: { headers: { 'Content-Type': 'audio/midi', 'Content-Disposition': `attachment; filename="${rec.file.name}"` }, buffer: fs.readFileSync(rec.file.path) } };
  });
  r.add('POST', `${API}/recordings/:id/to-piece`, async ({ params, body, query }) => {
    const rec = recordings.get(params.id);
    const b = await body({ required: false });
    const piece = validatePiece(recordingToPiece(rec, { timeSignature: b.timeSignature, key: b.key, title: b.title }));
    return flag(query, 'save') ? { status: 201, body: pieces.create(piece) } : { body: piece };
  });

  // ---- transpose a piece to any major or minor key (a new piece; the original is kept)
  r.add('POST', `${API}/pieces/:id/transpose`, async ({ params, body, query }) => {
    const piece = getPiece(params.id);
    const b = await body();
    if (!targetKey(b.to)) throw new ApiError(400, 'validation_failed', `"to" must be a major key (${TARGET_KEYS.filter((k) => k.mode === 'major').map((k) => k.id).join(', ')}) or a minor key (${TARGET_KEYS.filter((k) => k.mode === 'minor').map((k) => k.id).join(', ')}) (got ${show(b.to)}).`, { hint: 'For example {"to": "G"} for G major or {"to": "Em"} for E minor.', details: [{ field: 'to', problem: `got ${show(b.to)}` }] });
    const { piece: moved, from, to } = transposePiece(piece, b.to);
    const valid = validatePiece(moved);
    return flag(query, 'save') ? { status: 201, body: { piece: pieces.create(valid), from, to, saved: true } } : { body: { piece: valid, from, to, saved: false } };
  });

  // ---- freeplay: read a free riff, notate it with its chords, or build a lesson on its chords
  r.add('POST', `${API}/recordings/:id/riff`, async ({ params, body, query }) => {
    const rec = recordings.get(params.id);
    const b = await body({ required: false });
    const mode = b.mode ?? 'read';
    if (!['read', 'notate', 'lesson'].includes(mode)) throw new ApiError(400, 'validation_failed', `mode must be "read", "notate" or "lesson" (got ${show(b.mode)}).`, { hint: 'read = key, chords and rhythms; notate = the riff as sheet music with chords; lesson = a new practice piece on the riff\'s chords.', details: [{ field: 'mode', problem: `got ${show(b.mode)}` }] });
    if (b.align !== undefined && !['bar', 'first-note'].includes(b.align)) throw new ApiError(400, 'validation_failed', `align must be "bar" or "first-note" (got ${show(b.align)}).`, { hint: 'bar: the riff was played to the metronome; first-note: the first note becomes beat 1.', details: [{ field: 'align', problem: `got ${show(b.align)}` }] });
    const ts = b.timeSignature ?? [4, 4];
    validateGenerateParams({ timeSignature: ts }); // same rules as Generate: a clear error for an unsupported time signature
    // a challenge fixes the key (the chords are expected in it) and is checked bar by bar
    const challenge = b.challenge !== undefined && b.challenge !== null ? getChallenge(b.challenge.id, b.challenge.key || b.key || 'C') : null;
    const riff = readRiff(rec, { timeSignature: ts, key: challenge ? challenge.key : b.key, align: b.align, title: b.title });
    const { piece: notated, ...about } = riff;
    if (challenge) about.challenge = checkChallenge(riff.chords, challenge);
    if (mode === 'read') return { body: about };
    if (mode === 'notate') {
      const piece = validatePiece(notated);
      return flag(query, 'save') ? { status: 201, body: { piece: pieces.create(piece), riff: about, saved: true } } : { body: { piece, riff: about, saved: false } };
    }
    const { piece, meta } = riffLesson(riff, { difficulty: b.difficulty, bars: b.bars, tempo: b.tempo ?? rec.tempo, seed: b.seed });
    const valid = validatePiece(piece);
    return flag(query, 'save') ? { status: 201, body: { piece: pieces.create(valid), meta, riff: about, saved: true } } : { body: { piece: valid, meta, riff: about, saved: false } };
  });

  // ---- generate
  r.add('POST', `${API}/generate`, async ({ body, query }) => {
    const b = await body({ required: false });
    const params = validateGenerateParams(b);
    const voicing = b.voicing ?? 'auto';
    if (!['auto', 'as-played', 'other-inversions'].includes(voicing)) throw new ApiError(400, 'validation_failed', `voicing must be "auto", "as-played" or "other-inversions" (got ${show(b.voicing)}).`, { hint: 'as-played: the chord shapes from basedOnRecordingId (easier); other-inversions: the inversions not played there (harder); auto: smooth voice leading.', details: [{ field: 'voicing', problem: `got ${show(b.voicing)}` }] });
    if (voicing === 'as-played' && b.basedOnRecordingId === undefined) throw new ApiError(400, 'validation_failed', 'voicing "as-played" needs basedOnRecordingId: the take whose chord shapes to use.', { hint: 'Add "basedOnRecordingId", or use voicing "auto".', details: [{ field: 'basedOnRecordingId', problem: 'required for voicing "as-played"' }] });
    let weak = [];
    let played = { shapes: {}, bassShift: 0 };
    if (b.basedOnRecordingId !== undefined) {
      const rec = recordings.get(needId(b.basedOnRecordingId, 'basedOnRecordingId', 'recording'));
      let a = analyses.find(rec.id);
      if (!a || (voicing !== 'auto' && !a.voicing)) {
        if (!rec.pieceId) throw new ApiError(422, 'no_piece_to_compare', `Recording "${rec.id}" has no piece to analyze against, so its weak spots are unknown.`, { hint: 'Analyze it first with POST /recordings/:id/analyze and a pieceId.' });
        a = getAnalysis(rec, getPiece(rec.pieceId));
      }
      weak = a.figures;
      if (a.voicing) played = playedShapes(a.voicing.chords);
    }
    // chord shapes: the player's own (easier), or the other inversions of the same chords (harder)
    const opts = {};
    if (voicing === 'as-played') {
      opts.shapes = Object.fromEntries(Object.entries(played.shapes).map(([sym, p]) => [sym, [p]]));
      opts.bassShift = played.bassShift;
    } else if (voicing === 'other-inversions') {
      opts.shapes = {};
      for (const sym of new Set(params.chords)) {
        const mine = played.shapes[sym];
        const center = mine ? mine.reduce((x, y) => x + y, 0) / mine.length : 64;
        const skip = mine ? inversionOf(mine, sym) : null;
        const all = chordShapes(sym, center);
        const others = all.filter((sh) => ['root position', '1st inversion', '2nd inversion', '3rd inversion'][sh.inversion] !== skip);
        opts.shapes[sym] = (others.length ? others : all).map((sh) => sh.pitches);
      }
    }
    const { piece, meta } = generatePiece(params, weak, opts);
    meta.voicing = {
      mode: voicing,
      ...(opts.shapes ? { shapes: Object.fromEntries(Object.entries(opts.shapes).filter(([sym]) => params.chords.includes(sym)).map(([sym, list]) => [sym, list.map((p) => `${inversionOf(p, sym) || 'shape'} (${p.map((x) => noteLabel(x, params.key)).join('-')})`)])) } : {}),
      ...(opts.bassShift ? { bassShift: opts.bassShift } : {}),
    };
    const valid = validatePiece(piece);
    if (flag(query, 'save')) return { status: 201, body: { piece: pieces.create(valid), meta, saved: true } };
    return { body: { piece: valid, meta, saved: false } };
  });

  const server = http.createServer(async (req, res) => {
    req.id = crypto.randomUUID().slice(0, 8);
    res.setHeader('X-Request-Id', req.id);
    try {
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch {
        throw new ApiError(400, 'bad_url', `The request URL "${String(req.url).slice(0, 80)}" cannot be parsed.`, { hint: 'Check the address for stray characters.' });
      }
      if (url.pathname === API || url.pathname.startsWith(`${API}/`)) return await r.handle(req, res, url);
      if (url.pathname.startsWith('/api')) throw new ApiError(404, 'unknown_api_version', `"${url.pathname}" is not a known API path.`, { hint: 'The API lives under /api/v1.' });
      return serveStatic(req, res, url);
    } catch (e) { return sendError(res, e, req); }
  });
  server.app = { pieces, recordings, analyses };
  return server;
}

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw Object.assign(new ApiError(405, 'method_not_allowed', `${req.method} is not allowed for web pages (${url.pathname}). Use GET.`, { hint: 'Web pages are read-only; send data to the JSON API under /api/v1 instead.' }), { headers: { Allow: 'GET, HEAD' } });
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { throw new ApiError(400, 'bad_path', `The URL path "${url.pathname}" has invalid percent-encoding.`, { hint: 'Encode special characters properly, for example a space is %20.' }); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) throw new ApiError(403, 'forbidden', `The path "${url.pathname}" points outside the public folder and cannot be served.`, { hint: 'Only files under /public are available; open / for the app.' });
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new ApiError(404, 'file_not_found', `There is no page or file at ${url.pathname}.`, { hint: 'Open / for the app.' });
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  const server = createApp({ dataDir: process.env.DATA_DIR || undefined });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Start with another port: PORT=3001 npm start` : `Server error: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, () => console.log(`Piano Practice running at http://localhost:${port}`));
}
void send; void notFound; void barLength;
