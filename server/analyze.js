import { barLength, figureOf, round } from './rhythm.js';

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

export function analyze(recording, piece) {
  const tempo = recording.tempo || piece.tempo;
  const beatMs = 60000 / tempo;
  const len = barLength(piece.timeSignature);
  const expected = flattenPiece(piece);
  const played = recording.events.map((e, i) => ({ i, note: e.note, beat: e.onMs / beatMs, claimed: false }));

  const results = expected.map((x) => {
    let best = null;
    for (const p of played) {
      if (p.claimed || p.note !== x.pitch) continue;
      const d = Math.abs(p.beat - x.beat);
      if (d <= 0.5 && (!best || d < Math.abs(best.beat - x.beat))) best = p;
    }
    let status;
    let dev = null;
    if (best) {
      best.claimed = true;
      dev = best.beat - x.beat;
      const a = Math.abs(dev);
      status = a <= 0.1 ? 'good' : a <= 0.25 ? 'ok' : 'off';
    } else {
      status = 'missed';
    }
    return { ...x, status, deviationBeats: dev };
  });
  // unmatched expected notes where something else was played at about the right time = wrong note
  for (const r of results) {
    if (r.status !== 'missed') continue;
    const near = played.find((p) => !p.claimed && Math.abs(p.beat - r.beat) <= 0.25);
    if (near) { near.claimed = true; r.status = 'wrong'; r.playedNote = near.note; }
  }
  const extras = played.filter((p) => !p.claimed);

  const notes = results.map((r) => ({
    bar: r.bar, hand: r.hand, index: r.index, pitch: r.pitch, beat: r.beatInBar, figure: r.figure, status: r.status,
    deviationBeats: r.deviationBeats === null ? null : round(r.deviationBeats),
    deviationMs: r.deviationBeats === null ? null : Math.round(r.deviationBeats * beatMs),
    ...(r.playedNote !== undefined ? { playedNote: r.playedNote } : {}),
  }));

  const score = (r) => SCORE[r.status];
  const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

  const bars = piece.measures.map((_, bi) => {
    const rs = results.filter((r) => r.bar === bi + 1);
    return { bar: bi + 1, accuracy: rs.length ? Math.round(mean(rs.map(score)) * 100) : null };
  });

  const chords = piece.chords.map((c) => {
    const rs = results.filter((r) => chordAt(piece, r.bar, r.beatInBar) === c);
    return { bar: c.bar, beat: c.beat, symbol: c.symbol, score: rs.length ? Math.round(mean(rs.map(score)) * 100) : null };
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
    summary, notes, bars, chords, figures, feedback,
  };
}
