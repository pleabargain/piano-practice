// Transpose a piece to any of the 12 major or 12 minor keys. Shared by the browser and the server.
//
// A piece's key is stored as its key signature (a major key) plus an optional mode. Its home key is
// that mode when given, otherwise worked out from the chords (keyMode). Moving to a key of the same
// mode shifts every note by the same interval. Moving between major and minor also changes the 3rd,
// 6th and 7th notes of the scale (C major -> C minor turns E, A, B into Eb, Ab, Bb), so chords
// follow: C -> Cm, F -> Fm, G -> Gm, Am -> Ab.
import { KEY_TABLE, keyMode, pcName } from './keyinfo.js';

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const QUALITIES = { '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] };
// the key signature each minor key borrows (its relative major)
const MINOR_SIGNATURE = { A: 'C', E: 'G', B: 'D', 'F#': 'A', 'C#': 'E', 'G#': 'B', 'D#': 'F#', D: 'F', G: 'Bb', C: 'Eb', F: 'Ab', Bb: 'Db' };
const pretty = (n) => n.replace('#', '♯').replace(/(?<=[A-G])b/, '♭');
const tonicPc = (name) => (SHARP.indexOf(name[0]) + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0) + 12) % 12;

// Every key a piece can be moved to: { id: 'Em', label: 'E minor', signature: 'G', tonic: 'E', mode: 'minor' }
export const TARGET_KEYS = [
  ...['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'].map((t) => ({ id: t, label: `${pretty(t)} major`, signature: t, tonic: t, mode: 'major' })),
  ...['A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'Bb', 'F', 'C', 'G', 'D'].map((t) => ({ id: `${t}m`, label: `${pretty(t)} minor`, signature: MINOR_SIGNATURE[t], tonic: t, mode: 'minor' })),
];
export const targetKey = (id) => TARGET_KEYS.find((k) => k.id === id) || null;

// Where a piece lives now: { tonic, tonicPc, mode, label }
export function homeKey(piece) {
  const chords = (piece.chords || []).map((c) => c.symbol);
  const sigPc = KEY_TABLE[piece.key].pc;
  const minor = piece.mode ? piece.mode === 'minor' : keyMode(piece.key, chords).mode === 'minor';
  const pc = minor ? (sigPc + 9) % 12 : sigPc;
  const tonic = minor ? pcName(pc, piece.key) : piece.key;
  return { tonic, tonicPc: pc, mode: minor ? 'minor' : 'major', label: `${pretty(tonic)} ${minor ? 'minor' : 'major'}` };
}

// The degree change between modes, by semitones above the tonic.
const MODE_SHIFT = { 'major>minor': { 4: -1, 9: -1, 11: -1 }, 'minor>major': { 3: 1, 8: 1, 10: 1 } };

/** A function that moves one MIDI note (or pitch class) from the piece's home key to the target. */
export function noteMover(from, to) {
  // the smallest move: up to a tritone up, otherwise down
  let semis = ((tonicPc(to.tonic) - from.tonicPc) % 12 + 12) % 12;
  if (semis > 6) semis -= 12;
  const shift = from.mode === to.mode ? {} : MODE_SHIFT[`${from.mode}>${to.mode}`];
  return (p) => p + semis + (shift[((p - from.tonicPc) % 12 + 12) % 12] || 0);
}

function moveChord(symbol, move, signature) {
  const m = /^([A-G])([#b]?)(maj7|m7|dim|m|7|)$/.exec(symbol);
  if (!m) return symbol;
  const root = tonicPc(m[1] + m[2]);
  const tones = QUALITIES[m[3]].map((i) => move(root + i));
  const newRoot = ((tones[0] % 12) + 12) % 12;
  const ivs = tones.map((t) => ((t - tones[0]) % 12 + 12) % 12);
  const quality = Object.keys(QUALITIES).find((q) => QUALITIES[q].length === ivs.length && QUALITIES[q].every((x, i) => x === ivs[i]));
  return pcName(newRoot, signature) + (quality ?? m[3]);
}

/**
 * The piece in another key. targetId: 'C' ... 'F' (major) or 'Am' ... 'Dm' (minor).
 * Returns { piece (new, no id; key = the target's key signature, mode = major | minor), from, to }.
 */
export function transposePiece(piece, targetId) {
  const to = targetKey(targetId);
  if (!to) throw new Error(`Unknown key "${targetId}". Use one of: ${TARGET_KEYS.map((k) => k.id).join(', ')}.`);
  const from = homeKey(piece);
  const move = noteMover(from, to);
  const measures = piece.measures.map((m) => ({
    treble: m.treble.map((e) => ({ ...e, pitches: e.pitches.map(move).filter((p) => p >= 21 && p <= 108) })),
    bass: m.bass.map((e) => ({ ...e, pitches: e.pitches.map(move).filter((p) => p >= 21 && p <= 108) })),
  }));
  const chords = (piece.chords || []).map((c) => ({ ...c, symbol: moveChord(c.symbol, move, to.signature) }));
  const base = String(piece.title || 'Piece').replace(/\s*\(in [^)]*\)$/, '');
  const { id, createdAt, updatedAt, ...rest } = piece; void id; void createdAt; void updatedAt;
  return { piece: { ...rest, title: `${base} (in ${to.label})`.slice(0, 100), key: to.signature, mode: to.mode, chords, measures }, from: from.label, to: to.label };
}
