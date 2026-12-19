import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

// Start the real server on a random port with a throw-away data folder.
export async function startApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-t-'));
  const server = createApp({ dataDir: dir });
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/api/v1`;
  const call = async (method, url, body, headers = { 'Content-Type': 'application/json' }) => {
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const buf = Buffer.from(await res.arrayBuffer());
    let parsed = null;
    try { parsed = buf.length ? JSON.parse(buf.toString('utf8')) : null; } catch { parsed = null; }
    return { status: res.status, body: parsed, raw: buf, headers: res.headers };
  };
  return { dir, server, call, close: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// A take that plays the piece perfectly (optionally transformed per note).
export function takeOf(piece, { shiftMs = 0, map = (n) => n, skipBar } = {}) {
  const beatMs = 60000 / piece.tempo;
  const len = (piece.timeSignature[0] * 4) / piece.timeSignature[1];
  const events = [];
  piece.measures.forEach((m, bi) => {
    if (bi + 1 === skipBar) return;
    for (const hand of ['treble', 'bass']) {
      m[hand].forEach((e, index) => e.pitches.forEach((p, k) => {
        const note = map(p, { hand, index, k, bar: bi + 1, pitches: e.pitches });
        if (note === null) return;
        events.push({ note, velocity: 80, onMs: (bi * len + e.beat) * beatMs + shiftMs, offMs: (bi * len + e.beat + e.duration) * beatMs + shiftMs });
      }));
    }
  });
  return events;
}
