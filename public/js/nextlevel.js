// After a take: offer an easier, same-level or harder practice piece built from the same chords.
// Pure functions, so they can be tested without a browser.

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 4;
const MIN_TEMPO = 20;
const MAX_TEMPO = 300;

// The rhythm level (1-4) a piece was generated at; pieces without one count as level 2.
export function pieceLevel(piece) {
  const tag = (piece.tags || []).map((t) => /^level-(\d)$/.exec(t)).find(Boolean);
  const title = /\blevel (\d)\b/i.exec(piece.title || '');
  const n = Number((tag && tag[1]) || (title && title[1]) || 2);
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, n));
}

// One chord symbol per bar (the chord sounding at the start of each bar), for the generator.
export function barChords(piece) {
  const sorted = [...(piece.chords || [])].sort((a, b) => a.bar - b.bar || a.beat - b.beat);
  if (!sorted.length) return [];
  const out = [];
  for (let bar = 1; bar <= piece.measures.length; bar++) {
    // the last chord that started before this bar or right on its first beat; otherwise the first one inside it
    const sounding = sorted.filter((c) => c.bar < bar || (c.bar === bar && c.beat === 0)).pop();
    const inside = sorted.find((c) => c.bar === bar);
    out.push((sounding || inside || sorted[0]).symbol);
  }
  return out;
}

// The three choices. Each changes one thing: the rhythm level, or the tempo when the level
// cannot go further.
export function practiceChoices(piece, tempo) {
  const level = pieceLevel(piece);
  const t = Math.round(tempo);
  const clampT = (x) => Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, Math.round(x)));
  const easier = level > MIN_LEVEL
    ? { difficulty: level - 1, tempo: t, change: `rhythm level ${level - 1}` }
    : { difficulty: level, tempo: clampT(t * 0.85), change: `slower, ${clampT(t * 0.85)} BPM` };
  const harder = level < MAX_LEVEL
    ? { difficulty: level + 1, tempo: t, change: `rhythm level ${level + 1}` }
    : { difficulty: level, tempo: clampT(t * 1.1), change: `faster, ${clampT(t * 1.1)} BPM` };
  // Easier keeps the chord shapes you already play (so it feels familiar); Harder moves the same
  // chords through the other inversions.
  return [
    { id: 'easier', label: 'Easier', ...easier, voicing: 'as-played', shapes: 'your chord shapes' },
    { id: 'same', label: 'Same level', difficulty: level, tempo: t, change: `new rhythms, level ${level}`, voicing: 'auto', shapes: null },
    { id: 'harder', label: 'Harder', ...harder, voicing: 'other-inversions', shapes: 'other inversions' },
  ];
}

// The POST /generate body for a choice.
export function generateBody(piece, choice, recordingId) {
  const chords = barChords(piece);
  return {
    progression: chords.slice(0, 32),
    key: piece.key,
    timeSignature: piece.timeSignature,
    tempo: choice.tempo,
    bars: Math.min(32, Math.max(1, piece.measures.length)),
    difficulty: choice.difficulty,
    ...(recordingId ? { basedOnRecordingId: recordingId, voicing: choice.voicing || 'auto' } : choice.voicing === 'other-inversions' ? { voicing: 'other-inversions' } : {}),
  };
}

// "Pop: I–V–vi–IV in C, level 2" -> "Pop: I–V–vi–IV in C, level 1 (easier)"
export function choiceTitle(piece, choice) {
  const base = String(piece.title || 'Practice piece').replace(/,?\s*level \d\b.*$/i, '').trim().slice(0, 60).trim() || 'Practice piece';
  return `${base}, level ${choice.difficulty} (${choice.label.toLowerCase()}, ${choice.tempo} BPM)`;
}
