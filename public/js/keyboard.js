// Full 88-key piano (A0 = MIDI 21 … C8 = MIDI 108) built from HTML so labels stay crisp at any width.
// Keys light in three colours: right hand of the piece, left hand of the piece, and what the user plays.

const FIRST = 21, LAST = 108;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK = new Set([1, 3, 6, 8, 10]);
export const noteName = (m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;

export function createKeyboard(container, { onKeyClick } = {}) {
  const whites = [];
  for (let m = FIRST; m <= LAST; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const unit = 100 / whites.length;
  const els = new Map();
  const parts = [];
  let wi = 0;
  for (let m = FIRST; m <= LAST; m++) {
    const black = BLACK.has(m % 12);
    const name = noteName(m);
    if (!black) {
      const isC = m % 12 === 0;
      parts.push(`<div class="key white" data-midi="${m}" style="left:${(wi * unit).toFixed(4)}%;width:${unit.toFixed(4)}%" title="${name}${m === 60 ? ' (Middle C)' : ''}"><span class="lbl${m === 60 ? ' mid' : ''}">${isC ? name : name[0]}</span></div>`);
      wi++;
    }
  }
  // black keys go after whites so they paint on top
  wi = 0;
  for (let m = FIRST; m <= LAST; m++) {
    if (!BLACK.has(m % 12)) { wi++; continue; }
    const bw = unit * 0.62;
    parts.push(`<div class="key black" data-midi="${m}" data-name="${noteName(m)}" style="left:${(wi * unit - bw / 2).toFixed(4)}%;width:${bw.toFixed(4)}%" title="${noteName(m)}"></div>`);
  }
  container.innerHTML = `<div class="piano" role="img" aria-label="88-key piano keyboard">${parts.join('')}</div>`;
  container.querySelectorAll('.key').forEach((el) => els.set(Number(el.dataset.midi), el));

  if (onKeyClick) {
    container.addEventListener('pointerdown', (e) => {
      const k = e.target.closest('.key');
      if (k) onKeyClick(Number(k.dataset.midi), true);
    });
    const up = () => onKeyClick(null, false); // release everything that was pressed with the mouse/finger
    container.addEventListener('pointerup', up);
    container.addEventListener('pointerleave', up);
    container.addEventListener('pointercancel', up);
  }

  const guide = new Map(); // midi -> 'treble' | 'bass'
  const user = new Set();
  const wrong = new Set();
  const paint = (m) => {
    const el = els.get(m);
    if (!el) return;
    const g = guide.get(m);
    el.classList.toggle('on-treble', g === 'treble');
    el.classList.toggle('on-bass', g === 'bass');
    el.classList.toggle('on-both', g === 'both'); // the same key in both hands
    el.classList.toggle('on-user', user.has(m));
    el.classList.toggle('on-wrong', wrong.has(m));
    if (g || user.has(m)) el.dataset.lit = noteName(m); else delete el.dataset.lit;
  };

  return {
    // pitches: Map<midi, 'treble'|'bass'>
    setGuide(pitches) {
      const before = [...guide.keys()];
      guide.clear();
      for (const [m, h] of pitches) guide.set(m, h);
      new Set([...before, ...guide.keys()]).forEach(paint);
    },
    // notes the user is holding that do not belong to the current chord
    setWrong(set) { const all = new Set([...wrong, ...set]); wrong.clear(); set.forEach((m) => wrong.add(m)); all.forEach(paint); },
    userOn(m) { user.add(m); paint(m); },
    userOff(m) { user.delete(m); paint(m); },
    clear() { const all = new Set([...guide.keys(), ...user]); guide.clear(); user.clear(); all.forEach(paint); },
  };
}
