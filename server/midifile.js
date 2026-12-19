// Standard MIDI File (format 0) writer and file-name helper. No dependencies.
const PPQ = 480;

const vlq = (n) => {
  let v = Math.max(0, Math.round(n));
  const bytes = [v & 0x7f];
  while ((v >>= 7)) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
};
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];

/**
 * events: [{note, velocity, onMs, offMs}] measured from bar 1 beat 1 at `tempo` BPM.
 * Notes played slightly before the downbeat (negative onMs) are kept by shifting the whole take later.
 */
export function encodeMidi({ events, tempo, timeSignature = [4, 4], title = 'Piano Practice take' }) {
  const ticksPerMs = (PPQ * tempo) / 60000;
  const raw = [];
  for (const e of events) {
    const on = Math.round(e.onMs * ticksPerMs);
    const off = Math.max(on + 1, Math.round(e.offMs * ticksPerMs));
    raw.push({ tick: on, order: 1, bytes: [0x90, e.note & 127, Math.min(127, Math.max(1, e.velocity ?? 80))] });
    raw.push({ tick: off, order: 0, bytes: [0x80, e.note & 127, 0] });
  }
  const shift = raw.length ? Math.max(0, -Math.min(...raw.map((r) => r.tick))) : 0;
  raw.sort((a, b) => a.tick - b.tick || a.order - b.order); // note-offs before note-ons at the same tick

  const us = Math.round(60000000 / tempo);
  const name = Buffer.from(String(title).slice(0, 100), 'utf8');
  const body = [
    0, 0xff, 0x03, ...vlq(name.length), ...name,
    0, 0xff, 0x51, 0x03, (us >>> 16) & 255, (us >>> 8) & 255, us & 255,
    0, 0xff, 0x58, 0x04, timeSignature[0], Math.log2(timeSignature[1]), 24, 8,
  ];
  let last = 0;
  for (const r of raw) {
    const t = r.tick + shift;
    body.push(...vlq(t - last), ...r.bytes);
    last = t;
  }
  body.push(0, 0xff, 0x2f, 0x00);
  return Buffer.from([...Buffer.from('MThd'), ...u32(6), ...u16(0), ...u16(1), ...u16(PPQ), ...Buffer.from('MTrk'), ...u32(body.length), ...body]);
}

export const slug = (s, fallback = 'free-take') => {
  const out = String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return out || fallback;
};

// e.g. lesson-1-recording-18-notes-2026-12-19T16-47-12-404Z.mid  (colons/dots replaced so it is valid on Windows)
export function recordingFilename({ pieceTitle, title, noteCount, when }) {
  const d = new Date(when);
  const iso = (Number.isNaN(d.getTime()) ? new Date() : d).toISOString().replace(/[:.]/g, '-');
  return `${slug(pieceTitle || title)}-recording-${noteCount}-notes-${iso}.mid`;
}
