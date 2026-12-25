import { ApiError } from './errors.js';

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// acc > 0: number of sharps, acc < 0: number of flats
export const KEYS = {
  C: { pc: 0, acc: 0 }, G: { pc: 7, acc: 1 }, D: { pc: 2, acc: 2 }, A: { pc: 9, acc: 3 }, E: { pc: 4, acc: 4 }, B: { pc: 11, acc: 5 }, 'F#': { pc: 6, acc: 6 },
  F: { pc: 5, acc: -1 }, Bb: { pc: 10, acc: -2 }, Eb: { pc: 3, acc: -3 }, Ab: { pc: 8, acc: -4 }, Db: { pc: 1, acc: -5 },
};

export const QUALITIES = {
  '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6],
  7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
};

const ROMAN = {
  I: [0, ''], ii: [2, 'm'], iii: [4, 'm'], IV: [5, ''], V: [7, ''], vi: [9, 'm'], 'vii°': [11, 'dim'],
  III: [4, ''], bVII: [10, ''], bVI: [8, ''],
  I7: [0, '7'], IV7: [5, '7'], V7: [7, '7'], ii7: [2, 'm7'], iii7: [4, 'm7'], vi7: [9, 'm7'],
  Imaj7: [0, 'maj7'], IVmaj7: [5, 'maj7'],
};

export const PROGRESSIONS = {
  pop: { name: 'Pop: I–V–vi–IV', numerals: ['I', 'V', 'vi', 'IV'] },
  fifties: { name: "'50s: I–vi–IV–V", numerals: ['I', 'vi', 'IV', 'V'] },
  classic: { name: 'Classic: I–IV–V–I', numerals: ['I', 'IV', 'V', 'I'] },
  'sad-pop': { name: 'Minor-feel pop: vi–IV–I–V', numerals: ['vi', 'IV', 'I', 'V'] },
  'ii-V-I': { name: 'Jazz: ii7–V7–Imaj7–Imaj7', numerals: ['ii7', 'V7', 'Imaj7', 'Imaj7'] },
  blues: { name: '12-bar blues', numerals: ['I7', 'I7', 'I7', 'I7', 'IV7', 'IV7', 'I7', 'I7', 'V7', 'IV7', 'I7', 'V7'] },
  andalusian: { name: 'Andalusian: vi–V–IV–III', numerals: ['vi', 'V', 'IV', 'III'] },
  'royal-road': { name: 'Royal road: IV–V–iii–vi', numerals: ['IV', 'V', 'iii', 'vi'] },
  rock: { name: 'Rock: I–♭VII–IV–I', numerals: ['I', 'bVII', 'IV', 'I'] },
  pachelbel: { name: 'Pachelbel: I–V–vi–iii–IV–I–IV–V', numerals: ['I', 'V', 'vi', 'iii', 'IV', 'I', 'IV', 'V'] },
};

export const isSharpKey = (key) => KEYS[key].acc >= 0;
export const pcName = (pc, key) => (isSharpKey(key) ? SHARP_NAMES : FLAT_NAMES)[((pc % 12) + 12) % 12];

export function parseChord(symbol) {
  const m = /^([A-G])([#b]?)(maj7|m7|dim|m|7|)$/.exec(String(symbol));
  if (!m) {
    throw new ApiError(400, 'invalid_chord', `"${symbol}" is not a chord this app understands.`, {
      hint: 'Use roman numerals (I, ii, iii, IV, V, vi, vii°, I7, IV7, V7, ii7, Imaj7 …) or symbols like C, F#, Bbm, G7, Dm7, Cmaj7, Bdim.',
    });
  }
  const base = SHARP_NAMES.indexOf(m[1]);
  const rootPc = (base + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return { rootPc, quality: m[3], intervals: QUALITIES[m[3]], symbol };
}

// Accepts a roman numeral (relative to key) or a plain chord symbol.
export function resolveChord(token, key) {
  if (ROMAN[token]) {
    const [semi, q] = ROMAN[token];
    const pc = KEYS[key].pc + semi;
    // a lowered degree (bVII, bVI) is spelled with a flat in any key: Bb in C, not A#
    const name = token.startsWith('b') && KEYS[key].acc >= 0 ? FLAT_NAMES[((pc % 12) + 12) % 12] : pcName(pc, key);
    return name + q;
  }
  parseChord(token);
  return token;
}

// Close-position voicing for the right hand, kept near `center` (pass the previous voicing's mean for smooth voice leading).
export function trebleVoicing(symbol, center = 66) {
  const { rootPc, intervals } = parseChord(symbol);
  const pcs = intervals.map((i) => rootPc + i);
  let best = null;
  for (let inv = 0; inv < pcs.length; inv++) {
    const rotated = [...pcs.slice(inv), ...pcs.slice(0, inv).map((p) => p + 12)];
    for (const octave of [48, 60, 72]) {
      const voiced = rotated.map((p) => p + octave);
      if (voiced[0] < 55 || voiced[voiced.length - 1] > 79) continue;
      const mean = voiced.reduce((x, y) => x + y, 0) / voiced.length;
      const dist = Math.abs(mean - center);
      if (!best || dist < best.dist) best = { dist, voiced, mean };
    }
  }
  return best ? { pitches: best.voiced, mean: best.mean } : { pitches: pcs.map((p) => 60 + (p % 12)), mean: center };
}

// Every inversion of a chord in close position, each placed as near `center` as fits the right hand:
// [{ inversion: 0 (root position) | 1 | 2 | 3, pitches }]
export function chordShapes(symbol, center = 66) {
  const { rootPc, intervals } = parseChord(symbol);
  const pcs = intervals.map((i) => rootPc + i);
  const out = [];
  for (let inv = 0; inv < pcs.length; inv++) {
    const rotated = [...pcs.slice(inv), ...pcs.slice(0, inv).map((p) => p + 12)];
    let best = null;
    for (const octave of [36, 48, 60, 72]) {
      const voiced = rotated.map((p) => p + octave);
      if (voiced[0] < 53 || voiced[voiced.length - 1] > 81) continue;
      const mean = voiced.reduce((x, y) => x + y, 0) / voiced.length;
      if (!best || Math.abs(mean - center) < best.dist) best = { dist: Math.abs(mean - center), voiced };
    }
    if (best) out.push({ inversion: inv, pitches: best.voiced });
  }
  return out;
}

export function bassNotes(symbol) {
  const { rootPc } = parseChord(symbol);
  const root = 40 + ((((rootPc - 40) % 12) + 12) % 12); // E2..Eb3 range
  return { root, fifth: root + 7 };
}
