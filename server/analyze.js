import { barLength, figureOf, round } from './rhythm.js';
import { parseChord } from './theory.js';
import { ApiError } from './errors.js';
import { chordReport } from './voicing.js';
import { sliceSection, sectionLabel } from '../public/js/section.js';

const SCORE = { good: 1, ok: 0.7, off: 0.35, wrong: 0, missed: 0 };

export function flattenPiece(piece) {
  const len = barLength(piece.timeSignature);
  const notes = [];
  piece.measures.forEach((m, bi) => {
    for (const hand of ['treble', 'bass']) {
      m[hand].forEach((ev, index) => {
        for (const pitch of ev.pitches) {
          notes.push({ bar: bi + 1, hand, index, pitch, beat: bi * len + ev.beat, beatInBar: ev.beat, duration: ev.duration, figure: figureOf(ev.beat, ev.duration) });
        }
      });
    }
  });
  return notes.sort((a, b) => a.beat - b.beat || a.pitch - b.pitch);
}

function chordAt(piece, bar, beat) {
  let cur = null;
  for (const c of piece.chords) if (c.bar < bar || (c.bar === bar && c.beat <= beat)) cur = c;
  return cur;
}

function chordPcsAt(piece, bar, beat) {
  const c = chordAt(piece, bar, beat);
  if (!c) return new Set();
  try { const { rootPc, intervals } = parseChord(c.symbol); return new Set(intervals.map((i) => (rootPc + i) % 12)); } catch { return new Set(); }
}

export function analyze(recording, fullPiece) {
  // a take of a few bars is compared with just those bars; bar numbers are reported for the full piece
  const section = recording.section || null;
  if (section && section.toBar > fullPiece.measures.length) {
    throw new ApiError(422, 'section_outside_piece', `This take covers ${sectionLabel(section).toLowerCase()}, but the piece has only ${fullPiece.measures.length} bar${fullPiece.measures.length === 1 ? '' : 's'}.`, { hint: 'Analyze it against the piece it was recorded with, or record it again.' });
  }
  const piece = sliceSection(fullPiece, section);
  const off = section ? section.fromBar - 1 : 0;
  const tempo = recording.tempo || piece.tempo;
  const beatMs = 60000 / tempo;
  const len = barLength(piece.timeSignature);
  const expected = flattenPiece(piece);
  for (const x of expected) x.chordTone = chordPcsAt(piece, x.bar, x.beatInBar).has(x.pitch % 12);
  const played = recording.events.map((e, i) => ({ i, note: e.note, beat: e.onMs / beatMs, claimed: false }));

  const results = expected.map((x) => {
    return { ...x, status: 'missed', deviationBeats: null };
  });
  // Pass 1 matches the exact key. Pass 2 lets chord tones match by note name, so ANY inversion,
  // spacing or octave of the written chord counts as correct.
  const claim = (r, p) => {
    p.claimed = true;
    r.deviationBeats = p.beat - r.beat;
    const d = Math.abs(r.deviationBeats);
    r.status = d <= 0.1 ? 'good' : d <= 0.25 ? 'ok' : 'off';
    if (p.note !== r.pitch) r.playedNote = p.note;
  };
  for (const loose of [false, true]) {
    for (const r of results) {
      if (r.status !== 'missed' || (loose && !r.chordTone)) continue;
      let best = null;
      for (const p of played) {
        if (p.claimed) continue;
        if (loose ? p.note % 12 !== r.pitch % 12 : p.note !== r.pitch) continue;
        const d = Math.abs(p.beat - r.beat);
        if (d <= 0.5 && (!best || d < Math.abs(best.beat - r.beat))) best = p;
      }
      if (best) claim(r, best);
    }
  }
  // unmatched expected notes where something else was played at about the right time = wrong note
  for (const r of results) {
    if (r.status !== 'missed') continue;
    const near = played.find((p) => !p.claimed && Math.abs(p.beat - r.beat) <= 0.25);
    if (near) { near.claimed = true; r.status = 'wrong'; r.playedNote = near.note; }
  }
  const extras = played.filter((p) => !p.claimed);

  const voicing = chordReport(piece, results, extras, (bar, beat) => chordAt(piece, bar, beat), off);

  const notes = results.map((r) => ({
    bar: r.bar + off, hand: r.hand, index: r.index, pitch: r.pitch, beat: r.beatInBar, figure: r.figure, status: r.status,
    deviationBeats: r.deviationBeats === null ? null : round(r.deviationBeats),
    deviationMs: r.deviationBeats === null ? null : Math.round(r.deviationBeats * beatMs),
    ...(r.playedNote !== undefined ? { playedNote: r.playedNote } : {}),
  }));

  const score = (r) => SCORE[r.status];
  const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

  const bars = piece.measures.map((_, bi) => {
    const rs = results.filter((r) => r.bar === bi + 1);
    return { bar: bi + 1 + off, accuracy: rs.length ? Math.round(mean(rs.map(score)) * 100) : null };
  });

  const chords = piece.chords.map((c) => {
    const rs = results.filter((r) => chordAt(piece, r.bar, r.beatInBar) === c);
    return { bar: c.bar + off, beat: c.beat, symbol: c.symbol, score: rs.length ? Math.round(mean(rs.map(score)) * 100) : null };
  });

  const figMap = new Map();
  for (const r of results) {
    if (!figMap.has(r.figure)) figMap.set(r.figure, []);
    figMap.get(r.figure).push(score(r));
  }
  const figures = [...figMap].map(([figure, s]) => ({ figure, count: s.length, score: Math.round(mean(s) * 100) })).sort((a, b) => a.score - b.score || b.count - a.count);

  const matched = results.filter((r) => r.deviationBeats !== null);
  const meanDev = mean(matched.map((r) => r.deviationBeats));
  const count = (s) => results.filter((r) => r.status === s).length;
  const n = results.length;
  let overall = n ? mean(results.map(score)) * n / (n + 0.5 * extras.length) : 0;
  overall = Math.round(overall * 100);

  const tendency = !matched.length ? 'unknown' : meanDev > 0.04 ? 'dragging' : meanDev < -0.04 ? 'rushing' : 'steady';
  const summary = {
    overall, notesExpected: n, good: count('good'), ok: count('ok'), off: count('off'), missed: count('missed'), wrong: count('wrong'), extra: extras.length,
    timingAvgMs: Math.round(mean(matched.map((r) => Math.abs(r.deviationBeats))) * beatMs),
    tendency,
  };

  const feedback = [];
  if (!n) feedback.push('This piece has no notes to compare against.');
  else if (!recording.events.length) feedback.push('The recording is empty: no notes were captured. Check your MIDI device or use the on-screen keyboard fallback, then record again.');
  else {
    feedback.push(`Overall ${overall}%: ${summary.good} notes on time, ${summary.ok} slightly off, ${summary.off} well off the beat, ${summary.wrong} wrong, ${summary.missed} missed, ${summary.extra} extra.`);
    if (tendency === 'rushing') feedback.push(`You tend to rush (about ${Math.round(Math.abs(meanDev) * beatMs)} ms early on average). Try the metronome at a slower tempo and listen for the click landing with your note.`);
    else if (tendency === 'dragging') feedback.push(`You tend to drag (about ${Math.round(meanDev * beatMs)} ms late on average). Think the next beat before you play it, and keep the metronome audible.`);
    else if (tendency === 'steady') feedback.push('Your pulse is steady: early and late notes balance out around the click.');
    feedback.push(...voicing.feedback);
    const weakBars = bars.filter((b) => b.accuracy !== null && b.accuracy < 70).map((b) => b.bar);
    if (weakBars.length) feedback.push(`Practice bar${weakBars.length > 1 ? 's' : ''} ${weakBars.join(', ')} hands-separate and slowly first.`);
    const weakFigs = figures.filter((f) => f.score < 70).slice(0, 3);
    if (weakFigs.length) feedback.push(`Trickiest rhythms: ${weakFigs.map((f) => `${f.figure} (${f.score}%)`).join(', ')}. Use Generate to make a piece that drills them.`);
    const weakChords = chords.filter((c) => c.score !== null && c.score < 60).map((c) => c.symbol);
    if (weakChords.length) feedback.push(`Chords that need work: ${[...new Set(weakChords)].join(', ')}.`);
    if (summary.wrong > summary.missed && summary.wrong > 2) feedback.push('Several wrong notes: check the key signature and voicing before speeding up.');
    if (overall >= 90) feedback.push('Excellent! Raise the tempo by 5-10 BPM or ask Generate for a harder level.');
  }

  return {
    recordingId: recording.id, pieceId: piece.id, analyzedAt: new Date().toISOString(), tempo, barLength: len,
    section, summary, notes, bars, chords, figures, feedback,
    voicing: { summary: voicing.summary, chords: voicing.chords },
  };
}
