// Plain-English facts about a key, shared by the browser and the server: its name, key signature,
// scale, relative minor, whether the piece's chords belong to it, and whether the music is heard in
// the major key or its relative minor.

// The key signatures the app supports: tonic pitch class and number of sharps (+) or flats (-).
export const KEY_TABLE = {
  C: { pc: 0, acc: 0 }, G: { pc: 7, acc: 1 }, D: { pc: 2, acc: 2 }, A: { pc: 9, acc: 3 }, E: { pc: 4, acc: 4 }, B: { pc: 11, acc: 5 }, 'F#': { pc: 6, acc: 6 },
  F: { pc: 5, acc: -1 }, Bb: { pc: 10, acc: -2 }, Eb: { pc: 3, acc: -3 }, Ab: { pc: 8, acc: -4 }, Db: { pc: 1, acc: -5 },
};
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SCALE = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

const pretty = (name) => name.replace('#', '♯').replace(/(?<=[A-G])b/, '♭');
export const pcName = (pc, key) => ((KEY_TABLE[key] && KEY_TABLE[key].acc < 0) ? FLAT : SHARP)[((pc % 12) + 12) % 12];

// The seven note names of a major key, one per letter (F# major: F# G# A# B C# D# E#).
export function scaleNames(key) {
  const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const { pc } = KEY_TABLE[key];
  const start = LETTERS.indexOf(key[0]);
  return SCALE.map((iv, i) => {
    const letter = LETTERS[(start + i) % 7];
    const diff = ((pc + iv - NAT[letter]) % 12 + 18) % 12 - 6; // -6..5
    return letter + (diff > 0 ? '#'.repeat(diff) : 'b'.repeat(-diff));
  });
}

// "C", "Am", "F#m7" -> "0", "9m", "6m" (root pitch class + triad quality), or null
export function chordId(symbol) {
  const m = /^([A-G])([#b]?)(.*)$/.exec(symbol || '');
  if (!m) return null;
  const pc = (SHARP.indexOf(m[1]) + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return pc + (m[3] === 'm' || m[3] === 'm7' ? 'm' : m[3] === 'dim' ? 'dim' : '');
}

// The triads built on the key's scale (C: C Dm Em F G Am Bdim), as chordIds.
export function diatonicChords(key) {
  const pc = KEY_TABLE[key].pc;
  return new Set(['', 'm', 'm', '', '', 'm', 'dim'].map((q, i) => (pc + SCALE[i]) % 12 + q));
}
// Dominant 7ths and major 7ths built on a scale chord also belong (G7 in C, Cmaj7 in C).
const fits = (key, symbol) => {
  const id = chordId(symbol);
  if (id === null) return true;
  return diatonicChords(key).has(id);
};

// Major, or its relative minor: music that starts or ends on the vi chord (Am in C) and dwells on
// it at least as long as on the I chord is heard in the minor key.
export function keyMode(key, chords = []) {
  const pc = KEY_TABLE[key].pc;
  const minorPc = (pc + 9) % 12;
  const ids = chords.filter(Boolean).map(chordId);
  const minorId = minorPc + 'm';
  const count = (id) => ids.filter((x) => x === id).length;
  const minor = ids.length > 0 && (ids[0] === minorId || ids[ids.length - 1] === minorId) && count(minorId) >= count(String(pc));
  const tonic = minor ? pcName(minorPc, key) : key;
  return { tonic, mode: minor ? 'minor' : 'major', name: `${pretty(tonic)} ${minor ? 'minor' : 'major'}` };
}

/**
 * Everything to tell a player about a piece's key.
 * key: the key signature (a KEY_TABLE key); chords: chord symbols in order (may repeat).
 */
export function keyInfo(key, chords = [], explicitMode) {
  const k = KEY_TABLE[key] ? key : 'C';
  const { pc, acc } = KEY_TABLE[k];
  const n = Math.abs(acc);
  const accNames = (acc > 0 ? SHARP_ORDER : FLAT_ORDER).slice(0, n).map((l) => `${l}${acc > 0 ? '♯' : '♭'}`);
  const signature = n === 0 ? 'no sharps or flats' : `${n} ${acc > 0 ? 'sharp' : 'flat'}${n > 1 ? 's' : ''} (${accNames.join(' ')})`;
  const names = scaleNames(k).map(pretty);
  // a minor key's scale starts on its 6th note (A minor: A B C D E F G)
  const scale = (explicitMode === 'minor' ? [...names.slice(5), ...names.slice(0, 5)] : names).join(' ');
  const relativeMinor = `${pretty(pcName(pc + 9, k))} minor`;
  const guessed = keyMode(k, chords);
  const mode = explicitMode === 'minor' ? { tonic: pcName(pc + 9, k), mode: 'minor', name: `${pretty(pcName(pc + 9, k))} minor` }
    : explicitMode === 'major' ? { tonic: k, mode: 'major', name: `${pretty(k)} major` } : guessed;
  const unique = [...new Set(chords.filter(Boolean))];
  // in a minor key the V chord is usually major (E or E7 in A minor): that belongs too
  const minorV = mode.mode === 'minor' ? String((pc + 9 + 7) % 12) : null;
  const outside = unique.filter((c) => !fits(k, c) && chordId(c) !== minorV);
  // another supported key that every chord belongs to, when the written one does not fit
  let suggestion = null;
  if (outside.length) {
    const candidates = Object.keys(KEY_TABLE).filter((x) => unique.every((c) => fits(x, c)));
    if (candidates.length) {
      const s = candidates[0];
      suggestion = { key: s, name: keyMode(s, chords).name, also: `${pretty(s)} major / ${pretty(pcName(KEY_TABLE[s].pc + 9, s))} minor` };
    }
  }
  return {
    key: k, name: explicitMode === 'minor' ? mode.name : `${pretty(k)} major`, heardAs: !explicitMode && mode.mode === 'minor' ? mode.name : null, mode,
    signatureOf: explicitMode === 'minor' ? `${pretty(k)} major` : null,
    relative: explicitMode === 'minor' ? `relative major ${pretty(k)} major` : `relative minor ${relativeMinor}`,
    signature, scale, relativeMinor, outside: outside.map(pretty), suggestion,
  };
}
