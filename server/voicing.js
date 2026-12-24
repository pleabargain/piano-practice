// "Chords you played": for every moment where the music starts a chord (or a note), compare the
// keys that were written with the keys that were played. Names the inversion of each, and flags
// wrong keys (a different note name), wrong octaves (right note name, different key) and misses.
import { parseChord, chordShapes } from './theory.js';
import { pcName } from '../public/js/playalong.js';

const INVERSIONS = ['root position', '1st inversion', '2nd inversion', '3rd inversion'];

export const noteLabel = (p, key) => `${pcName(p % 12, key)}${Math.floor(p / 12) - 1}`;

export function chordTones(symbol) {
  try { const { rootPc, intervals } = parseChord(symbol); return intervals.map((i) => (rootPc + i) % 12); } catch { return null; }
}

// Inversion of a set of keys for a chord: decided by which chord tone is lowest.
// null when there are fewer than 2 keys, or the keys are not all notes of the chord.
export function inversionOf(pitches, symbol) {
  const tones = chordTones(symbol);
  const ps = [...new Set(pitches)].sort((a, b) => a - b);
  if (!tones || ps.length < 2 || !ps.every((p) => tones.includes(p % 12))) return null;
  return INVERSIONS[tones.indexOf(ps[0] % 12)] || null;
}

function octaveWords(written, played) {
  const n = Math.round((played - written) / 12);
  const size = Math.abs(n) === 1 ? 'an octave' : `${Math.abs(n)} octaves`;
  return `${size} ${n > 0 ? 'higher' : 'lower'}`;
}

/**
 * piece: the piece (or section) analysed, bars numbered from 1.
 * results: the analysis' expected notes [{bar, hand, pitch, beat (absolute), beatInBar, status, playedNote?}]
 * extras: played keys no written note claimed [{note, beat (absolute)}]
 * chordAt(bar, beatInBar): the chord in effect
 * off: bars before the section (reported bar numbers are for the full piece)
 * Returns { chords: [...rows], summary, feedback: [strings] }
 */
// The right-hand shape and left-hand octave a player used for each chord, from chordReport rows:
// { shapes: { C: [60, 64, 67], ... } (most-played complete shape per chord), bassShift: semitones (multiple of 12) }
export function playedShapes(rows) {
  const tally = new Map();
  const bassMoves = [];
  for (const r of rows) {
    for (const n of r.notes) if (n.hand === 'bass' && n.played !== null && n.result !== 'wrong') bassMoves.push(n.played - n.written);
    if (!r.symbol || !r.played.inversion) continue;
    const pitches = r.notes.filter((n) => n.hand === 'treble' && n.played !== null).map((n) => n.played).sort((a, b) => a - b);
    const k = `${r.symbol}|${pitches.join(',')}`;
    const t = tally.get(k) || { symbol: r.symbol, pitches, count: 0 };
    t.count++; tally.set(k, t);
  }
  const shapes = {};
  for (const t of [...tally.values()].sort((a, b) => b.count - a.count)) if (!shapes[t.symbol]) shapes[t.symbol] = t.pitches;
  const sorted = bassMoves.sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  return { shapes, bassShift: Math.round(median / 12) * 12 };
}

export function chordReport(piece, results, extras, chordAt, off = 0) {
  const key = piece.key;
  const groups = new Map();
  for (const r of results) {
    const k = `${r.bar}:${r.beatInBar}`;
    if (!groups.has(k)) groups.set(k, { bar: r.bar, beat: r.beatInBar, abs: r.beat, notes: [] });
    groups.get(k).notes.push(r);
  }
  const rows = [];
  for (const g of [...groups.values()].sort((a, b) => a.abs - b.abs)) {
    const c = chordAt(g.bar, g.beat);
    const symbol = c ? c.symbol : null;
    const notes = g.notes.map((r) => {
      const played = r.status === 'missed' ? null : (r.playedNote ?? r.pitch);
      const result = played === null ? 'missed' : played === r.pitch ? 'exact' : played % 12 === r.pitch % 12 ? 'octave' : 'wrong';
      return {
        hand: r.hand, written: r.pitch, writtenName: noteLabel(r.pitch, key), played, playedName: played === null ? null : noteLabel(played, key), result,
        ...(result === 'octave' ? { octave: octaveWords(r.pitch, played) } : {}),
      };
    }).sort((a, b) => a.written - b.written);
    const near = extras.filter((e) => Math.abs(e.beat - g.abs) <= 0.25);
    const tones = symbol ? chordTones(symbol) : null;
    const extra = near.map((e) => ({ played: e.note, playedName: noteLabel(e.note, key), inChord: !!tones && tones.includes(e.note % 12) }));
    const hand = (h, field) => notes.filter((n) => n.hand === h && n[field] !== null).map((n) => n[field]).sort((a, b) => a - b);
    const writtenTreble = hand('treble', 'written');
    const playedTreble = hand('treble', 'played');
    const row = {
      bar: g.bar + off, beat: g.beat, symbol,
      written: { treble: writtenTreble.map((p) => noteLabel(p, key)), bass: hand('bass', 'written').map((p) => noteLabel(p, key)), inversion: symbol ? inversionOf(writtenTreble, symbol) : null },
      played: { treble: playedTreble.map((p) => noteLabel(p, key)), bass: hand('bass', 'played').map((p) => noteLabel(p, key)), inversion: symbol ? inversionOf(playedTreble, symbol) : null },
      notes, extra,
    };
    const wrong = notes.filter((n) => n.result === 'wrong').length + extra.filter((e) => !e.inChord).length;
    const missed = notes.filter((n) => n.result === 'missed').length;
    const octave = notes.filter((n) => n.result === 'octave').length;
    const otherInversion = !!(row.written.inversion && row.played.inversion && row.written.inversion !== row.played.inversion);
    row.status = wrong ? 'wrong keys' : missed ? 'missed' : otherInversion ? 'other inversion' : octave ? 'wrong octave' : extra.length ? 'extra keys' : 'as written';
    // rows where only a held left-hand note repeats are listed only when something went wrong
    if (writtenTreble.length || row.status !== 'as written') rows.push(row);
  }

  const allNotes = rows.flatMap((r) => r.notes);
  const summary = {
    chords: rows.length,
    asWritten: rows.filter((r) => r.status === 'as written').length,
    otherInversion: rows.filter((r) => r.status === 'other inversion').length,
    wrongKeys: allNotes.filter((n) => n.result === 'wrong').length + rows.flatMap((r) => r.extra).filter((e) => !e.inChord).length,
    wrongOctave: allNotes.filter((n) => n.result === 'octave').length,
    // octave slips that are not just part of playing a different inversion (e.g. the left hand an octave up)
    wrongOctaveOutsideInversion: rows.flatMap((r) => r.notes.filter((n) => n.result === 'octave' && !(r.status === 'other inversion' && n.hand === 'treble'))).length,
    missed: allNotes.filter((n) => n.result === 'missed').length,
    extra: rows.flatMap((r) => r.extra).length,
  };

  // per chord: the inversion you played most, against the written one
  const bySymbol = new Map();
  for (const r of rows) {
    if (!r.symbol || !r.played.inversion) continue;
    if (!bySymbol.has(r.symbol)) bySymbol.set(r.symbol, { symbol: r.symbol, written: r.written.inversion, counts: new Map(), keys: new Map() });
    const e = bySymbol.get(r.symbol);
    e.counts.set(r.played.inversion, (e.counts.get(r.played.inversion) || 0) + 1);
    e.keys.set(r.played.inversion, r.played.treble);
  }
  summary.inversions = [...bySymbol.values()].map((e) => {
    const [played, count] = [...e.counts].sort((a, b) => b[1] - a[1])[0];
    return { symbol: e.symbol, played, keys: e.keys.get(played), count, written: e.written, matches: played === e.written };
  });

  const where = (list) => {
    const bars = [...new Set(list.map((r) => r.bar))];
    return `${bars.length > 1 ? 'bars' : 'bar'} ${bars.length > 1 ? `${bars.slice(0, -1).join(', ')} and ${bars[bars.length - 1]}` : bars[0]}`;
  };
  const feedback = [];
  if (rows.length) {
    if (summary.wrongKeys === 0 && summary.missed === 0) feedback.push('Right keys: every note you played belongs to the written chord.');
    if (summary.inversions.length) feedback.push(`Inversions you played: ${summary.inversions.map((i) => `${i.symbol} ${i.played} (${i.keys.join('-')})${i.matches ? ', as written' : ''}`).join('; ')}.`);
    const wrongRows = rows.filter((r) => r.notes.some((n) => n.result === 'wrong') || r.extra.some((e) => !e.inChord));
    if (wrongRows.length) {
      const r = wrongRows[0];
      const n = r.notes.find((x) => x.result === 'wrong');
      const e = r.extra.find((x) => !x.inChord);
      const example = n ? `${n.playedName} instead of ${n.writtenName}` : `${e.playedName}, which is not in ${r.symbol}`;
      feedback.push(`Wrong keys in ${where(wrongRows)} (bar ${r.bar}: ${example}). Find the chord's notes slowly before playing in time.`);
    }
    const missRows = rows.filter((r) => r.notes.some((n) => n.result === 'missed'));
    if (missRows.length) feedback.push(`Missed notes in ${where(missRows)}.`);
    const invRows = rows.filter((r) => r.written.inversion && r.played.inversion && r.written.inversion !== r.played.inversion);
    if (invRows.length) {
      const r = invRows[0];
      feedback.push(`Different inversion in ${where(invRows)}: e.g. ${r.symbol} as ${r.played.inversion} (${r.played.treble.join('-')}) instead of the written ${r.written.inversion} (${r.written.treble.join('-')}). The right notes; Record scores the written keys, Play along accepts any inversion.`);
    }
    for (const h of ['bass', 'treble']) {
      const oct = rows.filter((r) => r.notes.some((n) => n.hand === h && n.result === 'octave') && !(h === 'treble' && invRows.includes(r)));
      if (!oct.length) continue;
      const n = oct[0].notes.find((x) => x.hand === h && x.result === 'octave');
      feedback.push(`${h === 'bass' ? 'Left' : 'Right'} hand in the wrong octave in ${where(oct)}: e.g. ${n.writtenName} played as ${n.playedName} (${n.octave}).`);
    }
  }
  return { chords: rows, summary, feedback };
}

/**
 * The chord shapes a generated piece should use. played: { shapes: {C: [60, 64, 67]}, bass: {C: 48}, bassShift }.
 * mode 'as-played': your shapes and left-hand notes; 'other-inversions': the same chords in the
 * inversions you did not use, near where you played them; 'auto': the generator's own voicing.
 * Returns { opts (for generatePiece), describe(chords, key) -> meta.voicing }.
 */
export function shapePlan(mode, chords, played = { shapes: {}, bass: {}, bassShift: 0 }) {
  const opts = {};
  if (mode === 'as-played') {
    opts.shapes = Object.fromEntries(Object.entries(played.shapes).map(([sym, p]) => [sym, [p]]));
    if (played.bass && Object.keys(played.bass).length) opts.bassRoots = played.bass;
    if (played.bassShift) opts.bassShift = played.bassShift;
  } else if (mode === 'other-inversions') {
    opts.shapes = {};
    for (const sym of new Set(chords)) {
      const mine = played.shapes[sym];
      const center = mine ? mine.reduce((x, y) => x + y, 0) / mine.length : 64;
      const skip = mine ? inversionOf(mine, sym) : null;
      const all = chordShapes(sym, center);
      const others = all.filter((sh) => INVERSIONS[sh.inversion] !== skip);
      opts.shapes[sym] = (others.length ? others : all).map((sh) => sh.pitches);
    }
    if (played.bass && Object.keys(played.bass).length) opts.bassRoots = played.bass;
    if (played.bassShift) opts.bassShift = played.bassShift;
  }
  const describe = (list, key) => ({
    mode,
    ...(opts.shapes ? { shapes: Object.fromEntries(Object.entries(opts.shapes).filter(([sym]) => list.includes(sym)).map(([sym, ps]) => [sym, ps.map((p) => `${inversionOf(p, sym) || 'shape'} (${p.map((x) => noteLabel(x, key)).join('-')})`)])) } : {}),
    ...(opts.bassRoots ? { bass: Object.fromEntries(Object.entries(opts.bassRoots).filter(([sym]) => list.includes(sym)).map(([sym, p]) => [sym, noteLabel(p, key)])) } : {}),
    ...(opts.bassShift ? { bassShift: opts.bassShift } : {}),
  });
  return { opts, describe };
}
