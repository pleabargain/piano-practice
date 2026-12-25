// Grand-staff SVG renderer: treble + bass clef, key/time signature, chord symbols,
// beamed eighths, rests, ledger lines and per-note colouring from an analysis.

const KEY_ACC = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5 };
const NATURAL = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const LETTER = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
// treble-staff diatonic steps for key-signature symbols (bass = minus 14)
const SHARP_STEPS = { F: 38, C: 35, G: 39, D: 36, A: 33, E: 37, B: 34 };
const FLAT_STEPS = { B: 34, E: 37, A: 33, D: 36, G: 32, C: 35, F: 31 };

const GAP = 10, HALF = 5, HW = 6, STEM = 34;
const STAFF = { treble: { bottom: 30, middle: 34 }, bass: { bottom: 18, middle: 22 } };
export const STATUS_COLORS = { good: '#1f9d55', ok: '#d4a600', off: '#e8590c', wrong: '#a21caf', missed: '#dc2626' };
export const statusKey = (bar, hand, index, pitch) => `${bar}:${hand}:${index}:${pitch}`;

export function keyAccidentals(key) {
  const n = KEY_ACC[key] ?? 0;
  const map = {};
  if (n > 0) SHARP_ORDER.slice(0, n).forEach((l) => { map[l] = '#'; });
  if (n < 0) FLAT_ORDER.slice(0, -n).forEach((l) => { map[l] = 'b'; });
  return map;
}

export function spell(midi, key) {
  // a note of the key is written with the letter the key signature gives it (E# in F# major, not F)
  const sig = keyAccidentals(key);
  for (const letter of Object.keys(sig)) {
    const pc = (NATURAL[letter] + (sig[letter] === '#' ? 1 : -1) + 12) % 12;
    if (pc === midi % 12) {
      const octave = Math.floor((midi - (sig[letter] === '#' ? 1 : -1)) / 12) - 1; // B#3 is C4's key; Cb4 is B3's
      return { letter, acc: sig[letter], step: octave * 7 + LETTER[letter] };
    }
  }
  const name = ((KEY_ACC[key] ?? 0) >= 0 ? SHARP : FLAT)[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return { letter: name[0], acc: name[1] || '', step: octave * 7 + LETTER[name[0]] };
}

// How far to scroll (positive = down) so a block spanning [top, bottom] sits inside [availTop, availBottom].
// 0 when it is already fully visible. A block that fits is centred; one that is too tall is aligned to the top.
export function scrollDeltaFor({ top, bottom, availTop, availBottom }) {
  if (top >= availTop && bottom <= availBottom) return 0;
  const avail = availBottom - availTop;
  return Math.round(bottom - top <= avail ? (top + bottom) / 2 - (availTop + availBottom) / 2 : top - availTop);
}

// Scroll the page so the staff line (system) being played is never under the sticky header or the keyboard dock.
function revealSystem(svgEl, sysIndex, sysH, width, track) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !svgEl || typeof svgEl.getBoundingClientRect !== 'function') return;
  const now = Date.now();
  if (sysIndex === track.sys && now - track.at < 250) return; // same line: only re-check a few times a second
  track.sys = sysIndex; track.at = now;
  if (now - track.scrolledAt < 450) return; // let the previous smooth scroll finish before correcting again
  const rect = svgEl.getBoundingClientRect();
  const scale = rect.width / width;
  const top = rect.top + sysIndex * sysH * scale;
  const header = document.querySelector('header');
  const dock = document.getElementById('keyboard-dock');
  // the keyboard is position:fixed, so offsetParent is always null for it: check its box instead
  const dockBox = dock && !dock.hidden ? dock.getBoundingClientRect() : null;
  const dockVisible = !!dockBox && dockBox.height > 0;
  const delta = scrollDeltaFor({
    top, bottom: top + sysH * scale,
    availTop: (header ? header.getBoundingClientRect().bottom : 0) + 8,
    availBottom: (dockVisible ? dockBox.top : window.innerHeight) - 8,
  });
  if (delta) { track.scrolledAt = now; window.scrollBy({ top: delta, behavior: 'smooth' }); }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const num = (n) => Math.round(n * 100) / 100;
const barLen = (ts) => (ts[0] * 4) / ts[1];

/**
 * renderStaff(container, piece, { status, width, barsPerSystem, section: {fromBar, toBar} })
 * returns { setPlayhead(barIndex0, beat), clearPlayhead() }
 */
export function renderStaff(container, piece, opts = {}) {
  const status = opts.status || {};
  const W = opts.width || Math.max(420, container.clientWidth || 900);
  const nAcc = Math.abs(KEY_ACC[piece.key] ?? 0);
  const keyAcc = keyAccidentals(piece.key);
  const len = barLen(piece.timeSignature);
  const bars = piece.measures.length;
  const perSystem = opts.barsPerSystem || Math.max(1, Math.min(4, Math.floor((W - 140) / 210)));
  const systems = Math.ceil(bars / perSystem);
  const SYS_H = 230;
  const out = [];
  const systemGeo = [];

  for (let s = 0; s < systems; s++) {
    const y0 = s * SYS_H;
    const topT = y0 + 56; // top line of treble staff
    const topB = topT + 4 * GAP + 74; // top line of bass staff
    const headerW = 66 + nAcc * 11 + (s === 0 ? 34 : 0);
    const firstBar = s * perSystem;
    const count = Math.min(perSystem, bars - firstBar);
    const barW = (W - headerW - 16) / perSystem;
    const x0 = 8 + headerW;
    systemGeo.push({ topT, topB, x0, barW, firstBar });
    const yOf = (hand, step) => (hand === 'treble' ? topT + 4 * GAP - (step - STAFF.treble.bottom) * HALF : topB + 4 * GAP - (step - STAFF.bass.bottom) * HALF);
    const xEnd = x0 + count * barW;

    // staff lines, system barlines, brace
    for (const top of [topT, topB]) for (let i = 0; i < 5; i++) out.push(`<line x1="8" x2="${num(xEnd)}" y1="${top + i * GAP}" y2="${top + i * GAP}" class="sl"/>`);
    out.push(`<line x1="8" x2="8" y1="${topT}" y2="${topB + 4 * GAP}" class="bl"/>`);
    out.push(`<path d="M6 ${topT} q-12 ${(topB + 4 * GAP - topT) / 4} 0 ${(topB + 4 * GAP - topT) / 2} q12 ${(topB + 4 * GAP - topT) / 4} 0 ${(topB + 4 * GAP - topT) / 2}" class="brace"/>`);
    out.push(`<text x="16" y="${topT + 3.15 * GAP + 4}" class="clef" font-size="${5.2 * GAP}">\u{1D11E}</text>`);
    out.push(`<text x="16" y="${topB + 1.45 * GAP + 4}" class="clef" font-size="${3.9 * GAP}">\u{1D122}</text>`);

    // key signature
    const ksX = 60;
    const n = KEY_ACC[piece.key] ?? 0;
    const order = n > 0 ? SHARP_ORDER.slice(0, n) : FLAT_ORDER.slice(0, -n);
    order.forEach((l, i) => {
      const st = n > 0 ? SHARP_STEPS[l] : FLAT_STEPS[l];
      out.push(`<text x="${ksX + i * 11}" y="${yOf('treble', st) + 5}" class="acc">${n > 0 ? '\u266F' : '\u266D'}</text>`);
      out.push(`<text x="${ksX + i * 11}" y="${yOf('bass', st - 14) + 5}" class="acc">${n > 0 ? '\u266F' : '\u266D'}</text>`);
    });
    if (s === 0) {
      const tx = ksX + nAcc * 11 + 16;
      out.push(`<text x="${tx}" y="${topT + 2 * GAP - 1}" class="ts">${piece.timeSignature[0]}</text><text x="${tx}" y="${topT + 4 * GAP - 1}" class="ts">${piece.timeSignature[1]}</text>`);
      out.push(`<text x="${tx}" y="${topB + 2 * GAP - 1}" class="ts">${piece.timeSignature[0]}</text><text x="${tx}" y="${topB + 4 * GAP - 1}" class="ts">${piece.timeSignature[1]}</text>`);
    }

    for (let c = 0; c < count; c++) {
      const bi = firstBar + c;
      const bx = x0 + c * barW;
      const px = (beat) => bx + 16 + (beat / len) * (barW - 32);
      const isLast = bi === bars - 1;
      out.push(`<line x1="${num(bx + barW)}" x2="${num(bx + barW)}" y1="${topT}" y2="${topB + 4 * GAP}" class="bl"/>`);
      if (isLast) out.push(`<line x1="${num(bx + barW - 4)}" x2="${num(bx + barW - 4)}" y1="${topT}" y2="${topB + 4 * GAP}" class="bl"/><rect x="${num(bx + barW - 3)}" y="${topT}" width="3" height="${topB + 4 * GAP - topT}" fill="#222"/>`);
      if (c === 0 || true) out.push(`<text x="${num(bx + 3)}" y="${topT - 10}" class="barno">${bi + 1}</text>`);
      for (const ch of piece.chords.filter((k) => k.bar === bi + 1)) out.push(`<text x="${num(px(ch.beat) - 6)}" y="${topT - 24}" class="chord" data-chord="${bi + 1}:${ch.beat}">${esc(ch.symbol)}</text>`);
      for (const hand of ['treble', 'bass']) drawHand(out, hand, piece.measures[bi][hand], bi + 1, px, yOf, piece.key, keyAcc, status);
    }
  }

  // shade the bars being practised (drawn first, so it sits behind the notes)
  if (opts.section) {
    const shade = [];
    for (let bi = opts.section.fromBar - 1; bi <= Math.min(bars, opts.section.toBar) - 1; bi++) {
      const g = systemGeo[Math.floor(bi / perSystem)];
      const x = g.x0 + (bi - g.firstBar) * g.barW;
      shade.push(`<rect class="section-shade" x="${num(x)}" y="${g.topT - 40}" width="${num(g.barW)}" height="${g.topB + 4 * GAP + 14 - (g.topT - 40)}"/>`);
    }
    out.unshift(...shade);
  }
  const H = systems * SYS_H;
  container.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="staff" role="img" aria-label="Sheet music: ${esc(piece.title)}">${out.join('')}<line id="playhead" x1="0" x2="0" y1="0" y2="0" class="playhead" visibility="hidden"/></svg>`;
  const ph = container.querySelector('#playhead');
  let lastSig = null;
  const svgEl = container.querySelector('svg');
  const track = { sys: -1, at: 0, scrolledAt: 0 };
  return {
    setPlayhead(barIdx, beat) {
      const bi = Math.min(Math.max(0, barIdx), bars - 1);
      const g = systemGeo[Math.floor(bi / perSystem)];
      const x = g.x0 + (bi - g.firstBar) * g.barW + 16 + (Math.min(beat, len) / len) * (g.barW - 32);
      revealSystem(svgEl, Math.floor(bi / perSystem), SYS_H, W, track);
      ph.setAttribute('x1', x); ph.setAttribute('x2', x);
      ph.setAttribute('y1', g.topT - 6); ph.setAttribute('y2', g.topB + 4 * GAP + 6);
      ph.setAttribute('visibility', 'visible');
    },
    clearPlayhead() { ph.setAttribute('visibility', 'hidden'); },
    // ids: Set of "bar:hand:index" currently sounding; chord: "bar:beat" currently in effect
    setActive(ids, chord) {
      const sig = [...ids].sort().join('|') + '#' + (chord || '');
      if (sig === lastSig) return;
      lastSig = sig;
      container.querySelectorAll('.nh').forEach((el) => el.classList.toggle('lit', ids.has(el.dataset.id)));
      container.querySelectorAll('.chord').forEach((el) => el.classList.toggle('lit', el.dataset.chord === chord));
    },
  };
}

function drawHand(out, hand, events, bar, px, yOf, key, keyAcc, status) {
  const mid = STAFF[hand].middle;
  const bottom = STAFF[hand].bottom;
  const topLineY = yOf(hand, bottom + 8);
  const infos = events.map((ev, index) => {
    const x = px(ev.beat);
    if (!ev.pitches.length) return { ev, index, x, rest: true };
    const notes = ev.pitches.map((p) => ({ p, ...spell(p, key) })).sort((a, b) => a.step - b.step);
    const avg = notes.reduce((t, n) => t + n.step, 0) / notes.length;
    return { ev, index, x, notes, up: avg < mid };
  });

  // beam groups: consecutive short notes inside the same quarter-note beat
  const beamed = new Set();
  const groups = [];
  let cur = [];
  const flush = () => { if (cur.length > 1) groups.push(cur); cur = []; };
  for (const inf of infos) {
    const ok = !inf.rest && inf.ev.duration <= 0.75;
    if (ok && (!cur.length || Math.floor(cur[0].ev.beat) === Math.floor(inf.ev.beat))) cur.push(inf);
    else { flush(); if (ok) cur.push(inf); }
  }
  flush();
  for (const g of groups) {
    const up = g.reduce((t, i) => t + i.notes.reduce((a, n) => a + n.step, 0) / i.notes.length, 0) / g.length < mid;
    g.forEach((i) => { i.up = up; beamed.add(i); });
    const tip = up ? Math.min(...g.map((i) => yOf(hand, i.notes[i.notes.length - 1].step) - STEM)) : Math.max(...g.map((i) => yOf(hand, i.notes[0].step) + STEM));
    g.forEach((i) => { i.tip = tip; });
    g.beam = { up, tip };
  }

  for (const inf of infos) {
    if (inf.rest) { drawRest(out, inf, hand === 'treble' ? yOf(hand, bottom + 4) : yOf(hand, bottom + 4), yOf(hand, bottom + 8)); continue; }
    const { ev, notes, up, x } = inf;
    const dur = ev.duration;
    const base = { 0.75: 0.5, 1.5: 1, 3: 2 }[dur] || dur;
    const filled = base < 2;
    const hasStem = base < 4;
    const lowY = yOf(hand, notes[0].step), highY = yOf(hand, notes[notes.length - 1].step);

    // ledger lines
    for (const n of notes) {
      const y = yOf(hand, n.step);
      if (n.step < bottom) for (let t = bottom - 2; t >= n.step; t -= 2) out.push(`<line x1="${x - HW - 4}" x2="${x + HW + 4}" y1="${yOf(hand, t)}" y2="${yOf(hand, t)}" class="sl led"/>`);
      if (n.step > bottom + 8) for (let t = bottom + 10; t <= n.step; t += 2) out.push(`<line x1="${x - HW - 4}" x2="${x + HW + 4}" y1="${yOf(hand, t)}" y2="${yOf(hand, t)}" class="sl led"/>`);
      void y;
    }

    // stem
    const sx = up ? x + HW - 0.5 : x - HW + 0.5;
    let tipY = null;
    if (hasStem) {
      tipY = inf.tip ?? (up ? highY - STEM : lowY + STEM);
      const fromY = up ? lowY : highY;
      out.push(`<line x1="${sx}" x2="${sx}" y1="${fromY}" y2="${tipY}" class="stem"/>`);
      if (!beamed.has(inf)) {
        if (base <= 0.5) for (let f = 0; f < (base === 0.25 ? 2 : 1); f++) {
          const off = f * 7 * (up ? 1 : -1);
          out.push(up
            ? `<path d="M${sx} ${tipY + off} c0 8 11 10 8 22" class="flag"/>`
            : `<path d="M${sx} ${tipY - off} c0 -8 11 -10 8 -22" class="flag"/>`);
        }
      }
    }

    // heads, accidentals, dots
    let prevStep = -99, shifted = false;
    notes.forEach((n, ni) => {
      shifted = n.step - prevStep === 1 && !shifted;
      prevStep = n.step;
      const hx = x + (shifted ? (up ? 1 : -1) * (HW * 2 - 1) : 0);
      const y = yOf(hand, n.step);
      const st = status[statusKey(bar, hand, inf.index, n.p)];
      const color = st ? STATUS_COLORS[st] : '#1f2937';
      out.push(`<ellipse class="nh ${hand}" data-id="${bar}:${hand}:${inf.index}" cx="${num(hx)}" cy="${y}" rx="${HW + 0.5}" ry="${HW - 1.2}" transform="rotate(-20 ${num(hx)} ${y})" fill="${filled ? color : '#fff'}" stroke="${color}" stroke-width="${filled ? 1 : 2}"><title>${esc(n.letter + n.acc)}${n.step ? '' : ''} (MIDI ${n.p})${st ? ' - ' + st : ''}</title></ellipse>`);
      const want = keyAcc[n.letter] || '';
      if (n.acc !== want) {
        const glyph = n.acc === '#' ? '\u266F' : n.acc === 'b' ? '\u266D' : '\u266E';
        out.push(`<text x="${num(x - HW - 12 - (ni % 2) * 0)}" y="${y + 5}" class="acc" fill="${color}">${glyph}</text>`);
      }
      if (dur !== base) {
        const onLine = (n.step - bottom) % 2 === 0;
        out.push(`<circle cx="${num(hx + HW + 5)}" cy="${onLine ? y - HALF : y}" r="1.8" fill="${color}"/>`);
      }
    });
  }

  for (const g of groups) {
    const { up, tip } = g.beam;
    const sxs = g.map((i) => (up ? i.x + HW - 0.5 : i.x - HW + 0.5));
    const t = up ? 1 : -1;
    out.push(`<line x1="${num(sxs[0])}" x2="${num(sxs[sxs.length - 1])}" y1="${tip}" y2="${tip}" class="beam"/>`);
    g.forEach((i, k) => {
      if (i.ev.duration !== 0.25) return;
      const y = tip + t * 6;
      if (k + 1 < g.length && g[k + 1].ev.duration === 0.25) out.push(`<line x1="${num(sxs[k])}" x2="${num(sxs[k + 1])}" y1="${y}" y2="${y}" class="beam"/>`);
      else if (!(k > 0 && g[k - 1].ev.duration === 0.25)) {
        const dx = k === 0 ? 8 : -8;
        out.push(`<line x1="${num(sxs[k])}" x2="${num(sxs[k] + dx)}" y1="${y}" y2="${y}" class="beam"/>`);
      }
    });
  }
  void topLineY;
}

function drawRest(out, inf, midY) {
  const { ev, x } = inf;
  const d = ev.duration;
  const base = { 0.75: 0.5, 1.5: 1, 3: 2 }[d] || d;
  const cy = midY;
  if (base === 4) out.push(`<rect x="${x - 6}" y="${cy - GAP}" width="12" height="5" fill="#1f2937"/>`);
  else if (base === 2) out.push(`<rect x="${x - 6}" y="${cy - 5}" width="12" height="5" fill="#1f2937"/>`);
  else if (base === 1) out.push(`<path d="M${x - 2} ${cy - 13} L${x + 3} ${cy - 6} L${x - 3} ${cy + 1} L${x + 3} ${cy + 8} q-6 -2 -6 4" class="rest"/>`);
  else {
    const n = base === 0.25 ? 2 : 1;
    for (let i = 0; i < n; i++) out.push(`<circle cx="${x - 3 - i * 2}" cy="${cy - 5 + i * 7}" r="2.3" fill="#1f2937"/>`);
    out.push(`<path d="M${x + 3} ${cy - 7} L${x - 3 - (n - 1) * 2} ${cy + 3 + (n - 1) * 7}" class="rest"/>`);
  }
  if (d !== base) out.push(`<circle cx="${x + 9}" cy="${cy - 4}" r="1.8" fill="#1f2937"/>`);
}
