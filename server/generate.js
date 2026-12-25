import { ApiError, show } from './errors.js';
import { KEYS, PROGRESSIONS, resolveChord, trebleVoicing, bassNotes } from './theory.js';
export { chordShapes } from './theory.js';
import { TIME_SIGNATURES, barLength, figureOf } from './rhythm.js';

// Rhythm patterns per time signature and difficulty level.
// Positive number = note of that many beats, negative = rest.
export const PATTERNS = {
  '4/4': {
    1: [[4], [2, 2], [1, 1, 1, 1]],
    2: [[1, 1, 2], [2, 1, 1], [1, 0.5, 0.5, 1, 1], [1, 1, 0.5, 0.5, 1], [0.5, 0.5, 1, 1, 1], [2, 0.5, 0.5, 1]],
    3: [[1.5, 0.5, 1, 1], [1, 1.5, 0.5, 1], [1.5, 1.5, 1], [0.5, 1, 0.5, 1, 1], [1, 0.5, 1, 0.5, 1], [1, 1, 1, -1], [1.5, 0.5, 2], [1, -1, 1, 1]],
    4: [[0.5, 1, 1, 1, 0.5], [0.5, 1, 0.5, 1.5, 0.5], [1, 0.5, 1, 0.5, 0.5, 0.5], [0.75, 0.25, 1, 2], [1, 0.75, 0.25, 1, 1], [1.5, 0.5, -0.5, 0.5, 1], [0.5, -0.5, 1, 1, 1], [1, -0.5, 0.5, 1, 1]],
  },
  '3/4': {
    1: [[3], [1, 1, 1], [2, 1]],
    2: [[1, 2], [1, 0.5, 0.5, 1], [0.5, 0.5, 1, 1], [1, 1, 0.5, 0.5]],
    3: [[1.5, 0.5, 1], [1, 1.5, 0.5], [0.5, 1, 0.5, 1], [2, -1]],
    4: [[0.75, 0.25, 1, 1], [1, 0.5, 1, 0.5], [0.5, -0.5, 1, 1]],
  },
  '2/4': {
    1: [[2], [1, 1]],
    2: [[1, 0.5, 0.5], [0.5, 0.5, 1]],
    3: [[1.5, 0.5], [0.5, 1, 0.5]],
    4: [[0.75, 0.25, 1], [1, 0.5, -0.5]],
  },
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(items, weights, rand) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r <= 0) return items[i]; }
  return items[items.length - 1];
}

function patternFigures(pattern) {
  let beat = 0;
  const figs = [];
  for (const d of pattern) {
    if (d > 0) figs.push(figureOf(beat, d));
    beat += Math.abs(d);
  }
  return figs;
}

export function validateGenerateParams(input) {
  const o = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const bad = (field, problem) => { throw new ApiError(400, 'invalid_generate_params', `${field}: ${problem}`, { hint: 'See docs/API.md, POST /api/v1/generate.', details: [{ field, problem }] }); };
  const key = o.key ?? 'C';
  if (!KEYS[key]) bad('key', `${show(key)} is not supported. Use one of: ${Object.keys(KEYS).join(', ')}.`);
  const timeSignature = o.timeSignature ?? [4, 4];
  if (!TIME_SIGNATURES.some((t) => t[0] === timeSignature[0] && t[1] === timeSignature[1])) bad('timeSignature', `must be one of ${TIME_SIGNATURES.map((t) => `[${t}]`).join(', ')}.`);
  const tempo = o.tempo ?? 80;
  if (typeof tempo !== 'number' || tempo < 20 || tempo > 300) bad('tempo', 'must be a number from 20 to 300.');
  const difficulty = o.difficulty ?? 2;
  if (![1, 2, 3, 4].includes(difficulty)) bad('difficulty', 'must be 1, 2, 3 or 4 (1 = steady quarters, 4 = syncopation, dotted rhythms, rests).');
  let progression = o.progression ?? 'pop';
  let numerals;
  if (typeof progression === 'string') {
    if (!PROGRESSIONS[progression]) bad('progression', `unknown preset "${progression}". Presets: ${Object.keys(PROGRESSIONS).join(', ')}; or send an array of chords.`);
    numerals = PROGRESSIONS[progression].numerals;
  } else if (Array.isArray(progression) && progression.length >= 1 && progression.length <= 32) {
    numerals = progression;
  } else bad('progression', 'must be a preset name or an array of 1 to 32 roman numerals / chord symbols.');
  const chords = numerals.map((n) => { try { return resolveChord(n, key); } catch (e) { return bad('progression', e.message); } });
  const bars = o.bars ?? Math.max(chords.length, 4);
  if (!Number.isInteger(bars) || bars < 1 || bars > 32) bad('bars', 'must be a whole number from 1 to 32.');
  const seed = o.seed ?? Math.floor(Math.random() * 2 ** 31);
  if (!Number.isInteger(seed)) bad('seed', 'must be an integer.');
  return { key, timeSignature, tempo, difficulty, chords, bars, seed, progressionName: typeof progression === 'string' ? PROGRESSIONS[progression].name : 'Custom progression' };
}

// weakFigures: [{figure, score}] from an analysis; weak figures are picked more often.
// opts.shapes: { C: [[60, 64, 67], ...], ... } right-hand shapes per chord, used in turn each time
//   the chord comes round (instead of the automatic voicing); opts.bassShift: move the left hand by
//   this many semitones (e.g. 12 = an octave up, where the player put it).
export function generatePiece(params, weakFigures = [], opts = {}) {
  const shapes = opts.shapes || {};
  const used = new Map();
  const bassShift = opts.bassShift || 0;
  const { key, timeSignature, tempo, difficulty, chords, bars, seed, progressionName } = params;
  const rand = rng(seed);
  const tsKey = timeSignature.join('/');
  const len = barLength(timeSignature);
  const weak = new Map(weakFigures.map((f) => [f.figure, 1 - f.score / 100]));

  const trebleBank = [];
  for (let lvl = 1; lvl <= difficulty; lvl++) for (const pat of PATTERNS[tsKey][lvl]) trebleBank.push({ pat, lvl });
  const bassBank = [];
  for (let lvl = 1; lvl <= Math.max(1, difficulty - 1); lvl++) for (const pat of PATTERNS[tsKey][lvl]) if (pat.every((d) => d > 0)) bassBank.push({ pat, lvl });
  const trebleWeights = trebleBank.map(({ pat, lvl }) => {
    const figs = patternFigures(pat);
    const w = figs.reduce((s, f) => s + (weak.get(f) || 0), 0) / Math.max(1, figs.length);
    return 1 + (lvl === difficulty ? 1 : 0) + 6 * w;
  });

  const measures = [];
  const chordList = [];
  const targeted = new Set();
  let center = 66;
  let lastPat = null;
  for (let b = 0; b < bars; b++) {
    const symbol = chords[b % chords.length];
    chordList.push({ bar: b + 1, beat: 0, symbol });
    let voicing;
    if (shapes[symbol] && shapes[symbol].length) {
      const n = used.get(symbol) || 0;
      used.set(symbol, n + 1);
      const pitches = shapes[symbol][n % shapes[symbol].length];
      voicing = { pitches, mean: pitches.reduce((x, y) => x + y, 0) / pitches.length };
    } else voicing = trebleVoicing(symbol, center);
    center = voicing.mean;
    const base = bassNotes(symbol);
    const shift = (p) => { const q = p + bassShift; return q < 28 || q > 64 ? p : q; };
    let root = shift(base.root), fifth = shift(base.fifth);
    // opts.bassRoots: the left-hand key to use for a chord's root (where the player put it)
    if (opts.bassRoots && opts.bassRoots[symbol] !== undefined) {
      root = opts.bassRoots[symbol];
      fifth = root + 7;
    }
    // the left hand must stay below the right hand: never share a key with it (or sit within a
    // whole step under it). Otherwise play the fifth below the root, or drop the root an octave.
    const rhLow = Math.min(...voicing.pitches);
    if (fifth > rhLow - 3) fifth = root - 5;
    if (root > rhLow - 3 && root - 12 >= 28) { root -= 12; fifth = root + 7 > rhLow - 3 ? root - 5 : root + 7; }

    // avoid repeating the exact same pattern twice in a row when there is a choice
    let entry = pick(trebleBank, trebleWeights, rand);
    for (let tries = 0; tries < 4 && entry.pat === lastPat && trebleBank.length > 1; tries++) entry = pick(trebleBank, trebleWeights, rand);
    lastPat = entry.pat;
    for (const f of patternFigures(entry.pat)) if (weak.get(f) > 0.25) targeted.add(f);

    let beat = 0;
    const treble = entry.pat.map((d) => {
      const ev = { beat, duration: Math.abs(d), pitches: d > 0 ? voicing.pitches : [] };
      beat += Math.abs(d);
      return ev;
    });

    const bpat = pick(bassBank, bassBank.map(() => 1), rand).pat;
    beat = 0;
    const bass = bpat.map((d, i) => {
      const ev = { beat, duration: d, pitches: [difficulty === 1 || i % 2 === 0 ? root : fifth] };
      beat += d;
      return ev;
    });
    measures.push({ treble, bass });
  }
  void len;
  return {
    piece: {
      title: `${progressionName} in ${key}, level ${difficulty}`,
      key, timeSignature, tempo, chords: chordList, measures,
      tags: ['generated', `level-${difficulty}`],
    },
    meta: { seed, difficulty, weakFiguresTargeted: [...targeted] },
  };
}
