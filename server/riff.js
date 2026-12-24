// Freeplay: make sense of a free riff (no piece behind it) and build a lesson from it.
// Finds the key, one chord per bar and the rhythms used, then either notates the riff with those
// chords or generates a practice piece on the same chords that leans on the riff's rhythms.
import { ApiError } from './errors.js';
import { KEYS, SHARP_NAMES, FLAT_NAMES } from './theory.js';
import { barLength, figureOf } from './rhythm.js';
import { recordingToPiece } from './convert.js';
import { generatePiece, validateGenerateParams } from './generate.js';
import { inversionOf, noteLabel, chordTones, shapePlan } from './voicing.js';
import { keyMode, diatonicChords, chordId } from '../public/js/keyinfo.js';
export { keyMode };

// Krumhansl-Kessler major key profile (index 0 = tonic)
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const CANDIDATES = [['', [0, 4, 7]], ['m', [0, 3, 7]]];

const nameFor = (pc, key) => ((KEYS[key] && KEYS[key].acc < 0) ? FLAT_NAMES : SHARP_NAMES)[((pc % 12) + 12) % 12];

// Move the riff so it starts in the first bar. align 'bar': keep the position inside the bar (the
// riff was played to the metronome); 'first-note': the first note becomes beat 1 of bar 1.
export function alignRiff(events, beatMs, len, align = 'bar') {
  if (!events.length) return [];
  const first = Math.min(...events.map((e) => e.onMs));
  const barMs = beatMs * len;
  // a note a hair before a barline belongs to that bar
  const shift = align === 'first-note' ? first : Math.floor((first + beatMs * 0.25) / barMs) * barMs;
  return events.map((e) => ({ ...e, onMs: e.onMs - shift, offMs: e.offMs - shift }));
}

// Weight of each note name: how long it sounds, so held chord tones outweigh passing notes.
function pcWeights(events, fromMs, toMs) {
  const w = new Array(12).fill(0);
  for (const e of events) {
    const a = Math.max(fromMs, e.onMs);
    const b = Math.min(toMs, Math.max(e.offMs, e.onMs + 1));
    if (b > a) w[e.note % 12] += b - a;
  }
  return w;
}

const SCALE = [0, 2, 4, 5, 7, 9, 11];
const pearson = (a, b) => {
  const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : 0;
};

// The key signature that fits the notes best. A key loses points for every note outside its scale
// (an F natural rules out G major, however many G, B and D there are), and, when the chords are
// known, gains points for every bar whose chord belongs to it.
export function detectKey(events, chords = []) {
  const w = pcWeights(events, -Infinity, Infinity);
  const total = w.reduce((a, b) => a + b, 0);
  if (!total) return 'C';
  const ids = chords.filter(Boolean).map(chordId);
  let best = 'C';
  let bestScore = -Infinity;
  for (const [key, { pc }] of Object.entries(KEYS)) {
    const rotated = w.map((_, i) => w[(pc + i) % 12]);
    const outside = SCALE.reduce((acc, i) => acc - rotated[i], total) / total;
    const fit = ids.length ? ids.filter((id) => diatonicChords(key).has(id)).length / ids.length : 0;
    const score = pearson(rotated, MAJOR) - 3 * outside + 0.6 * fit;
    if (score > bestScore) { bestScore = score; best = key; }
  }
  return best;
}



// How long each note name sounds in a bar, counting a name once however many octaves double it
// (F3 + F4 together must not outweigh A + C + E).
function pcTime(events, fromMs, toMs) {
  const spans = Array.from({ length: 12 }, () => []);
  for (const e of events) {
    const a = Math.max(fromMs, e.onMs), b = Math.min(toMs, Math.max(e.offMs, e.onMs + 1));
    if (b > a) spans[e.note % 12].push([a, b]);
  }
  return spans.map((list) => {
    list.sort((x, y) => x[0] - y[0]);
    let sum = 0, end = -Infinity;
    for (const [a, b] of list) { if (b > end) { sum += b - Math.max(a, end); end = b; } }
    return sum;
  });
}

// Notes struck together (within 120 ms) form one chord. Each: { onMs, pitches (low to high), lh, rh }.
// The left hand is the lowest key when it stands apart: in a chord of 4 or more keys, or when the
// next key up is at least a 4th higher. A second bass key an octave above it joins the left hand in
// a chord of 5 or more keys.
export function strikes(events, fromMs, toMs) {
  const evs = events.filter((e) => e.onMs >= fromMs && e.onMs < toMs).sort((a, b) => a.onMs - b.onMs);
  const out = [];
  for (const e of evs) {
    const last = out[out.length - 1];
    if (last && e.onMs - last.onMs <= 120) { if (!last.pitches.includes(e.note)) last.pitches.push(e.note); last.offMs = Math.max(last.offMs, e.offMs); } else out.push({ onMs: e.onMs, offMs: e.offMs, pitches: [e.note] });
  }
  for (const c of out) {
    const ps = c.pitches.sort((a, b) => a - b);
    let lhCount = 0;
    if (ps.length >= 4 || (ps.length >= 2 && ps[1] - ps[0] >= 5)) lhCount = ps.length >= 5 && ps[1] - ps[0] === 12 ? 2 : 1;
    else if (ps[ps.length - 1] < 60) lhCount = ps.length;
    c.lh = ps.slice(0, lhCount);
    c.rh = ps.slice(lhCount);
  }
  return out;
}

// The chord that best explains a bar: its notes should sound long, other notes little, and the
// left hand's main note is a strong hint for the root. Chords that belong to the key win ties.
// earlyMs: a chord struck this much before the bar line belongs to the bar (players anticipate).
export function detectChord(events, fromMs, toMs, key, earlyMs = 0) {
  const inBar = events.filter((e) => e.onMs < toMs - earlyMs && e.offMs > fromMs - earlyMs);
  if (!inBar.length) return null;
  const w = pcTime(inBar, fromMs - earlyMs, toMs - earlyMs);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  // the bass: the left-hand note name that sounds longest (not just the lowest key in the bar)
  const lhTime = new Array(12).fill(0);
  for (const c of strikes(events, fromMs - earlyMs, toMs - earlyMs)) for (const p of (c.lh.length ? c.lh : [c.pitches[0]])) lhTime[p % 12] += c.offMs - c.onMs;
  const bassPc = lhTime.indexOf(Math.max(...lhTime));
  const keyPc = KEYS[key].pc;
  const diatonic = new Set([0, 2, 4, 5, 7, 9, 11].map((i) => (keyPc + i) % 12));
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const [q, ivs] of CANDIDATES) {
      const tones = ivs.map((i) => (root + i) % 12);
      const inside = tones.reduce((s, pc) => s + w[pc], 0) / total;
      const covered = tones.filter((pc) => w[pc] > 0).length / tones.length;
      let score = inside + 0.25 * covered + (root === bassPc ? 0.2 : 0) + (tones.every((pc) => diatonic.has(pc)) ? 0.08 : 0) + (w[root] > 0 ? 0.05 : 0);
      if (!best || score > best.score) best = { score, symbol: nameFor(root, key) + q };
    }
  }
  return best.symbol;
}

// The rhythm level (1-4) a notated riff needs, from the note lengths and where notes start.
export function riffLevel(piece) {
  const evs = piece.measures.flatMap((m) => [...m.treble, ...m.bass]).filter((e) => e.pitches.length);
  const has = (f) => evs.some(f);
  if (has((e) => [0.25, 0.75].includes(e.duration) || (e.beat * 4) % 2 === 1)) return 4;
  if (has((e) => [1.5, 3].includes(e.duration) || ((e.beat * 2) % 2 === 1 && e.duration >= 1))) return 3;
  if (has((e) => e.duration === 0.5 || (e.beat * 2) % 2 === 1)) return 2;
  return 1;
}

const ROLES = ['root', '3rd', '5th', '7th'];
const shapeKey = (v) => `${v.treble.join(',')}|${v.bass.join(',')}`;

// How a bar's chord was voiced: the shape struck most often. Returns
// { bar, chord, treble: [pitches], trebleNames, bass, bassNames, inversion (of the right hand),
//   bassRole ('root' | '3rd' | ... of the lowest key), other: [non-chord keys], strikes, sameShape }
export function barVoicing(events, fromMs, toMs, symbol, key, bar, earlyMs = 0) {
  const tones = chordTones(symbol) || [];
  const tally = new Map();
  const list = strikes(events, fromMs - earlyMs, toMs - earlyMs);
  const other = new Set();
  for (const c of list) {
    const treble = c.rh.filter((p) => tones.includes(p % 12));
    const bass = c.lh.filter((p) => tones.includes(p % 12));
    for (const p of c.pitches) if (!tones.includes(p % 12)) other.add(p);
    if (!treble.length && !bass.length) continue;
    const v = { treble, bass };
    const k = shapeKey(v);
    const t = tally.get(k) || { ...v, count: 0, time: 0 };
    t.count++; t.time += c.offMs - c.onMs;
    tally.set(k, t);
  }
  const best = [...tally.values()].sort((a, b) => b.count - a.count || b.time - a.time || b.treble.length - a.treble.length)[0];
  if (!best) return { bar, chord: symbol, treble: [], trebleNames: [], bass: [], bassNames: [], inversion: null, bassRole: null, other: [...other].sort((a, b) => a - b).map((p) => noteLabel(p, key)), strikes: list.length, sameShape: 0 };
  const lowest = best.bass[0] ?? best.treble[0];
  return {
    bar, chord: symbol,
    treble: best.treble, trebleNames: best.treble.map((p) => noteLabel(p, key)),
    bass: best.bass, bassNames: best.bass.map((p) => noteLabel(p, key)),
    inversion: best.treble.length >= 2 ? inversionOf(best.treble, symbol) : null,
    bassRole: lowest === undefined ? null : ROLES[tones.indexOf(lowest % 12)] || null,
    other: [...other].sort((a, b) => a - b).map((p) => noteLabel(p, key)),
    strikes: list.length, sameShape: best.count,
  };
}

// The different shapes used for each chord across the riff, most used first:
// [{ symbol, inversion, treble, trebleNames, bass, bassNames, bassRole, bars: [bar numbers] }]
export function riffShapes(voicings) {
  const map = new Map();
  for (const v of voicings) {
    if (!v.treble.length && !v.bass.length) continue;
    const k = `${v.chord}|${shapeKey(v)}`;
    if (!map.has(k)) map.set(k, { symbol: v.chord, inversion: v.inversion, treble: v.treble, trebleNames: v.trebleNames, bass: v.bass, bassNames: v.bassNames, bassRole: v.bassRole, bars: [] });
    map.get(k).bars.push(v.bar);
  }
  const order = [...new Set(voicings.map((v) => v.chord))];
  return [...map.values()].sort((a, b) => order.indexOf(a.symbol) - order.indexOf(b.symbol) || b.bars.length - a.bars.length);
}

/**
 * What is in a riff. rec: { tempo, events }. Returns
 * { key, timeSignature, bars, chords: [one symbol per bar], level, figures: [{figure, count}], notes, piece }
 * where piece is the riff notated with those chords.
 */
export function readRiff(rec, { timeSignature = [4, 4], key, align = 'bar', title } = {}) {
  if (!rec.events || !rec.events.length) {
    throw new ApiError(422, 'recording_empty', 'This riff has no notes, so there is nothing to build a lesson from.', { hint: 'Record a riff with at least a few notes first.' });
  }
  if (key !== undefined && !KEYS[key]) {
    throw new ApiError(400, 'validation_failed', `"${key}" is not a key this app supports.`, { hint: `Use one of: ${Object.keys(KEYS).join(', ')}, or leave key out to detect it.`, details: [{ field: 'key', problem: `got ${JSON.stringify(key)}` }] });
  }
  const len = barLength(timeSignature);
  const beatMs = 60000 / rec.tempo;
  const events = alignRiff(rec.events, beatMs, len, align);
  const barMs = beatMs * len;
  const lastOn = Math.max(...events.map((e) => e.onMs));
  const barCount = Math.max(1, Math.ceil((lastOn / beatMs + 0.5) / len));
  const early = beatMs * 0.25; // a chord a 16th early still belongs to the next bar
  const chordsIn = (k) => {
    const out = [];
    for (let b = 0; b < barCount; b++) out.push(detectChord(events, b * barMs, (b + 1) * barMs, k, early) || out[out.length - 1] || null);
    return out;
  };
  // the notes suggest a key, the chords then confirm or correct it
  let k = key || detectKey(events);
  let chords = chordsIn(k);
  if (!key) {
    const better = detectKey(events, chords);
    if (better !== k) { k = better; chords = chordsIn(k); }
  }
  const piece = recordingToPiece({ ...rec, events }, { timeSignature, key: k, title: title || `${rec.title || 'Riff'} (as played)` });
  while (chords.length < piece.measures.length) chords.push(chords[chords.length - 1] || null);
  chords.length = piece.measures.length;
  const first = chords.find(Boolean) || k;
  const perBar = chords.map((c) => c || first);
  // chord symbols on the sheet music only where the chord changes
  piece.chords = perBar.map((symbol, i) => ({ bar: i + 1, beat: 0, symbol })).filter((c, i) => i === 0 || c.symbol !== perBar[i - 1]);
  piece.tags = ['from-riff'];
  const figMap = new Map();
  for (const m of piece.measures) for (const hand of ['treble', 'bass']) for (const e of m[hand]) {
    if (!e.pitches.length) continue;
    const f = figureOf(e.beat, e.duration);
    figMap.set(f, (figMap.get(f) || 0) + 1);
  }
  const figures = [...figMap].map(([figure, count]) => ({ figure, count })).sort((a, b) => b.count - a.count);
  const voicings = perBar.map((sym, i) => barVoicing(events, i * barMs, (i + 1) * barMs, sym, k, i + 1, early));
  return { key: k, mode: keyMode(k, perBar), timeSignature, bars: piece.measures.length, chords: perBar, voicings, shapes: riffShapes(voicings), level: riffLevel(piece), figures, notes: rec.events.length, piece };
}

/**
 * A new practice piece on the riff's chords, at a rhythm level, that favours the riff's rhythms.
 * bars: length of the lesson (default: the riff's length, at least 4, at most 16).
 */
// voicing: 'as-played' (default: each chord in the shape and octaves you used most), 'other-inversions'
// (the same chords in the inversions you did not use) or 'auto'.
export function riffLesson(riff, { difficulty, bars, tempo, seed, title, voicing = 'as-played' } = {}) {
  const level = difficulty ?? riff.level;
  const params = validateGenerateParams({
    progression: riff.chords.slice(0, 32), key: riff.key, timeSignature: riff.timeSignature, tempo,
    bars: bars ?? Math.min(16, Math.max(4, riff.bars)), difficulty: level, ...(seed !== undefined ? { seed } : {}),
  });
  // the generator picks "weak" rhythms more often: present the riff's own rhythms that way
  const most = riff.figures.length ? riff.figures[0].count : 1;
  const favour = riff.figures.map((f) => ({ figure: f.figure, score: Math.round(100 - 90 * (f.count / most)) }));
  const plan = shapePlan(voicing, params.chords, playedFromRiff(riff));
  const { piece, meta } = generatePiece(params, favour, plan.opts);
  meta.voicing = plan.describe(params.chords, params.key);
  piece.title = (title || `Lesson from riff: ${riff.chords.filter((c, i, a) => i === 0 || c !== a[i - 1]).slice(0, 6).join(' ')} in ${riff.mode ? riff.mode.name : riff.key}, level ${level}`).slice(0, 100);
  piece.tags = ['generated', `level-${level}`, 'from-riff'];
  return { piece, meta: { ...meta, riffRhythms: meta.weakFiguresTargeted, weakFiguresTargeted: [] } };
}

// The shape and left-hand note used most for each chord of a riff, for shapePlan.
export function playedFromRiff(riff) {
  const shapes = {}, bass = {};
  for (const sh of riff.shapes || []) {
    if (!shapes[sh.symbol] && sh.treble.length >= 2) shapes[sh.symbol] = sh.treble;
    if (bass[sh.symbol] === undefined && sh.bass.length && sh.bassRole === 'root') bass[sh.symbol] = sh.bass[0];
  }
  return { shapes, bass, bassShift: 0 };
}
