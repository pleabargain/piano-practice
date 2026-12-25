// Practising a few bars of a piece. Shared by the browser and the server (the server imports this
// file), so both cut a section out of a piece the same way.

// Turn user input into a valid { fromBar, toBar } (1-based, inclusive) inside a piece of `barCount`
// bars, or null when it covers the whole piece.
export function normalizeSection(from, to, barCount) {
  const n = Math.max(1, barCount | 0);
  let a = Number.isFinite(Number(from)) && from !== '' && from !== null ? Math.round(Number(from)) : 1;
  let b = Number.isFinite(Number(to)) && to !== '' && to !== null ? Math.round(Number(to)) : n;
  a = Math.min(n, Math.max(1, a));
  b = Math.min(n, Math.max(1, b));
  if (b < a) [a, b] = [b, a];
  return a === 1 && b === n ? null : { fromBar: a, toBar: b };
}

// A piece made of bars fromBar..toBar, renumbered from bar 1. The chord already sounding when the
// section starts is carried in at bar 1 beat 0, so every note still has its chord.
export function sliceSection(piece, section) {
  if (!section) return piece;
  const { fromBar, toBar } = section;
  const off = fromBar - 1;
  const chords = [];
  const sorted = [...(piece.chords || [])].sort((x, y) => x.bar - y.bar || x.beat - y.beat);
  const carried = sorted.filter((c) => c.bar < fromBar || (c.bar === fromBar && c.beat === 0)).pop();
  // src: where the chord is written on the full piece's sheet music ("bar:beat")
  if (carried) chords.push({ ...carried, bar: 1, beat: 0, src: `${carried.bar}:${carried.beat}` });
  for (const c of sorted) {
    if (c.bar < fromBar || c.bar > toBar || (c.bar === fromBar && c.beat === 0)) continue;
    chords.push({ ...c, bar: c.bar - off, src: `${c.bar}:${c.beat}` });
  }
  return { ...piece, measures: piece.measures.slice(off, toBar), chords, section: { fromBar, toBar } };
}

// "Bars 3-4", "Bar 2"
export const sectionLabel = (s) => (!s ? 'Whole piece' : s.fromBar === s.toBar ? `Bar ${s.fromBar}` : `Bars ${s.fromBar}–${s.toBar}`);

// Ids used on the sheet music are "bar:hand:index" and chord keys "bar:beat". These move a
// section-relative id onto the full piece's sheet music.
export const shiftId = (id, off) => (off ? String(id).replace(/^(\d+)/, (m) => String(Number(m) + off)) : id);
