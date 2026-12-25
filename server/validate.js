import { Problems, show } from './errors.js';
import { KEYS, parseChord } from './theory.js';
import { ALLOWED_DURATIONS, TIME_SIGNATURES, barLength } from './rhythm.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const EPS = 1e-6;

function checkTitle(p, title, field = 'title') {
  if (typeof title !== 'string' || !title.trim()) p.bad(field, 'is required and must be a non-empty string.');
  else if (title.length > 100) p.bad(field, `must be 100 characters or fewer (got ${title.length}).`);
}

export function validatePiece(input) {
  const p = new Problems();
  if (!isObj(input)) {
    p.bad('(body)', 'must be a JSON object describing a piece.');
    p.throwIfAny('piece');
  }
  const out = {};
  checkTitle(p, input.title);
  out.title = typeof input.title === 'string' ? input.title.trim() : '';

  out.key = input.key ?? 'C';
  if (!KEYS[out.key]) p.bad('key', `${show(out.key)} is not supported. Use one of: ${Object.keys(KEYS).join(', ')}.`);
  // key is the key signature (a major key); mode says whether the music is in that major key or its relative minor
  if (input.mode !== undefined && input.mode !== null) {
    if (input.mode !== 'major' && input.mode !== 'minor') p.bad('mode', `must be "major" or "minor" (got ${show(input.mode)}). key is the key signature; mode "minor" means its relative minor (key "C", mode "minor" = A minor).`);
    else out.mode = input.mode;
  }

  out.timeSignature = input.timeSignature ?? [4, 4];
  const tsOk = Array.isArray(out.timeSignature) && TIME_SIGNATURES.some((t) => t[0] === out.timeSignature[0] && t[1] === out.timeSignature[1]);
  if (!tsOk) p.bad('timeSignature', `must be one of ${TIME_SIGNATURES.map((t) => `[${t}]`).join(', ')} (got ${show(out.timeSignature)}).`);

  out.tempo = input.tempo ?? 80;
  if (!isNum(out.tempo) || out.tempo < 20 || out.tempo > 300) p.bad('tempo', `must be a number from 20 to 300 BPM (got ${show(out.tempo)}).`);

  out.tags = input.tags ?? [];
  if (!Array.isArray(out.tags) || out.tags.length > 10 || out.tags.some((t) => typeof t !== 'string' || !t.trim() || t.length > 30)) {
    p.bad('tags', 'must be an array of at most 10 non-empty strings of 30 characters or fewer.');
  }

  const len = tsOk ? barLength(out.timeSignature) : 4;

  const measures = input.measures;
  if (!Array.isArray(measures) || measures.length < 1 || measures.length > 64) {
    p.bad('measures', 'is required: an array of 1 to 64 bars, each shaped {"treble":[events],"bass":[events]}.');
    out.measures = [];
  } else {
    out.measures = measures.map((m, bi) => {
      const bar = bi + 1;
      if (!isObj(m)) {
        p.bad(`measures[${bi}]`, 'must be an object with "treble" and "bass" arrays.');
        return { treble: [], bass: [] };
      }
      const clean = {};
      for (const hand of ['treble', 'bass']) {
        const evs = m[hand];
        if (!Array.isArray(evs) || !evs.length) {
          p.bad(`measures[${bi}].${hand}`, `bar ${bar}: "${hand}" must be a non-empty array of events (use rests, {"pitches":[]}, to fill silence).`);
          clean[hand] = [];
          continue;
        }
        let cursor = 0;
        clean[hand] = evs.map((e, ei) => {
          const f = `measures[${bi}].${hand}[${ei}]`;
          if (!isObj(e)) { p.bad(f, 'must be an object {beat, duration, pitches}.'); return e; }
          let ok = true;
          if (!isNum(e.beat) || e.beat < 0 || (e.beat * 4) % 1 !== 0) { p.bad(`${f}.beat`, `must be a number >= 0 on a sixteenth grid (multiple of 0.25), got ${show(e.beat)}.`); ok = false; }
          if (!ALLOWED_DURATIONS.includes(e.duration)) { p.bad(`${f}.duration`, `must be one of ${ALLOWED_DURATIONS.join(', ')} beats, got ${show(e.duration)}.`); ok = false; }
          if (!Array.isArray(e.pitches) || e.pitches.length > 6 || e.pitches.some((n) => !Number.isInteger(n) || n < 21 || n > 108)) {
            p.bad(`${f}.pitches`, 'must be an array of up to 6 MIDI note numbers between 21 and 108 (empty array = rest).'); ok = false;
          }
          if (ok) {
            const where = `bar ${bar} ${hand}, event ${ei + 1}`;
            if (Math.abs(e.beat - cursor) > EPS) {
              p.semanticBad(f, `${where} starts at beat ${e.beat} but the previous event ended at beat ${cursor}. Events must be contiguous and in order; fill gaps with rests.`);
            }
            cursor = e.beat + e.duration;
          }
          return ok ? { beat: e.beat, duration: e.duration, pitches: [...e.pitches].sort((a, b) => a - b) } : e;
        });
        if (Math.abs(cursor - len) > EPS && clean[hand].every((e) => isObj(e) && isNum(e.beat))) {
          p.semanticBad(`measures[${bi}].${hand}`, `bar ${bar} ${hand} adds up to ${cursor} beats but a ${out.timeSignature.join('/')} bar needs exactly ${len}.`);
        }
      }
      return clean;
    });
  }

  out.chords = input.chords ?? [];
  if (!Array.isArray(out.chords) || out.chords.length > 256) {
    p.bad('chords', 'must be an array of {bar, beat, symbol} (at most 256).');
    out.chords = [];
  } else {
    out.chords = out.chords.map((c, i) => {
      const f = `chords[${i}]`;
      if (!isObj(c)) { p.bad(f, 'must be an object {bar, beat, symbol}.'); return c; }
      if (!Number.isInteger(c.bar) || c.bar < 1 || c.bar > out.measures.length) p.bad(`${f}.bar`, `must be a bar number from 1 to ${out.measures.length} (got ${show(c.bar)}).`);
      if (!isNum(c.beat) || c.beat < 0 || c.beat >= len) p.bad(`${f}.beat`, `must be >= 0 and < ${len} (got ${show(c.beat)}).`);
      try { parseChord(c.symbol); } catch (e) { p.bad(`${f}.symbol`, e.message); }
      return { bar: c.bar, beat: c.beat, symbol: c.symbol };
    });
    out.chords.sort((a, b) => a.bar - b.bar || a.beat - b.beat);
  }

  p.throwIfAny('piece');
  return out;
}

export function validateRecording(input) {
  const p = new Problems();
  if (!isObj(input)) {
    p.bad('(body)', 'must be a JSON object describing a recording.');
    p.throwIfAny('recording');
  }
  const out = {};
  out.title = input.title ?? 'Untitled take';
  if (typeof out.title !== 'string' || out.title.length > 100) p.bad('title', 'must be a string of 100 characters or fewer.');
  out.pieceId = input.pieceId ?? null;
  if (out.pieceId !== null && typeof out.pieceId !== 'string') p.bad('pieceId', 'must be a piece id string or null.');
  out.tempo = input.tempo;
  if (!isNum(out.tempo) || out.tempo < 20 || out.tempo > 300) p.bad('tempo', `is required: the BPM you played at, from 20 to 300 (got ${show(out.tempo)}).`);
  out.startedAt = input.startedAt ?? new Date().toISOString();
  if (typeof out.startedAt !== 'string' || Number.isNaN(Date.parse(out.startedAt))) p.bad('startedAt', 'must be an ISO 8601 date string.');
  out.notes = input.notes ?? '';
  if (typeof out.notes !== 'string' || out.notes.length > 1000) p.bad('notes', 'must be a string of 1000 characters or fewer.');
  // a take of a few bars: events are measured from the first beat of fromBar
  if (input.section !== undefined && input.section !== null) {
    const s = input.section;
    if (!isObj(s)) p.bad('section', `must be an object {fromBar, toBar} or null (got ${show(s)}).`);
    else {
      if (!Number.isInteger(s.fromBar) || s.fromBar < 1) p.bad('section.fromBar', `must be a whole bar number from 1 (got ${show(s.fromBar)}).`);
      if (!Number.isInteger(s.toBar) || s.toBar < 1) p.bad('section.toBar', `must be a whole bar number from 1 (got ${show(s.toBar)}).`);
      else if (Number.isInteger(s.fromBar) && s.toBar < s.fromBar) p.bad('section.toBar', `must be at or after fromBar ${s.fromBar} (got ${s.toBar}).`);
      out.section = { fromBar: s.fromBar, toBar: s.toBar };
    }
  }

  const evs = input.events;
  if (!Array.isArray(evs)) { p.bad('events', 'is required: an array of {note, velocity, onMs, offMs}. onMs is measured from the first beat of bar 1.'); out.events = []; }
  else if (evs.length > 20000) { p.bad('events', `has ${evs.length} events; the maximum is 20000.`); out.events = []; }
  else {
    out.events = evs.map((e, i) => {
      const f = `events[${i}]`;
      if (!isObj(e)) { p.bad(f, 'must be an object {note, velocity, onMs, offMs}.'); return e; }
      if (!Number.isInteger(e.note) || e.note < 0 || e.note > 127) p.bad(`${f}.note`, `must be a MIDI note number 0-127 (got ${show(e.note)}).`);
      const velocity = e.velocity ?? 80;
      if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) p.bad(`${f}.velocity`, `must be an integer 1-127 (got ${show(e.velocity)}).`);
      if (!isNum(e.onMs)) p.bad(`${f}.onMs`, `must be a number of milliseconds (got ${show(e.onMs)}).`);
      if (!isNum(e.offMs) || (isNum(e.onMs) && e.offMs < e.onMs)) p.bad(`${f}.offMs`, `must be a number >= onMs (got ${show(e.offMs)}).`);
      return { note: e.note, velocity, onMs: e.onMs, offMs: e.offMs };
    });
  }
  p.throwIfAny('recording');
  out.events.sort((a, b) => a.onMs - b.onMs);
  return out;
}
