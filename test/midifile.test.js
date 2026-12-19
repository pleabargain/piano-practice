import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMidi, recordingFilename, slug } from '../server/midifile.js';

// minimal reader to verify the bytes we write
function parse(buf) {
  assert.equal(buf.subarray(0, 4).toString(), 'MThd');
  const out = { format: buf.readUInt16BE(8), tracks: buf.readUInt16BE(10), ppq: buf.readUInt16BE(12), events: [], tempoUs: null, timeSig: null, name: null };
  assert.equal(buf.subarray(14, 18).toString(), 'MTrk');
  const end = 22 + buf.readUInt32BE(18);
  assert.equal(end, buf.length, 'track length must match file size');
  let p = 22, tick = 0;
  const vlq = () => { let v = 0, b; do { b = buf[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  while (p < end) {
    tick += vlq();
    const status = buf[p++];
    if (status === 0xff) {
      const type = buf[p++]; const len = vlq(); const data = buf.subarray(p, p + len); p += len;
      if (type === 0x51) out.tempoUs = (data[0] << 16) | (data[1] << 8) | data[2];
      if (type === 0x58) out.timeSig = [data[0], 2 ** data[1]];
      if (type === 0x03) out.name = data.toString('utf8');
      if (type === 0x2f) out.endTick = tick;
    } else out.events.push({ tick, type: status & 0xf0 ? (status & 0xf0) === 0x90 ? 'on' : 'off' : '?', note: buf[p++], vel: buf[p++] });
  }
  return out;
}

test('writes a valid format-0 file with tempo, time signature and paired notes', () => {
  const buf = encodeMidi({ tempo: 120, timeSignature: [3, 4], title: 'Waltz test', events: [
    { note: 60, velocity: 90, onMs: 0, offMs: 500 }, { note: 64, velocity: 70, onMs: 500, offMs: 1000 },
  ] });
  const f = parse(buf);
  assert.deepEqual([f.format, f.tracks, f.ppq], [0, 1, 480]);
  assert.equal(f.tempoUs, 500000, '120 BPM = 500000 us per quarter');
  assert.deepEqual(f.timeSig, [3, 4]);
  assert.equal(f.name, 'Waltz test');
  assert.deepEqual(f.events.map((e) => [e.type, e.note, e.tick]), [['on', 60, 0], ['off', 60, 480], ['on', 64, 480], ['off', 64, 960]]);
  assert.equal(f.events[0].vel, 90);
});

test('a note ending exactly when the next begins releases first (no stuck notes)', () => {
  const f = parse(encodeMidi({ tempo: 60, events: [{ note: 60, onMs: 0, offMs: 1000 }, { note: 60, onMs: 1000, offMs: 2000 }] }));
  assert.deepEqual(f.events.map((e) => e.type), ['on', 'off', 'on', 'off']);
});

test('notes played just before the downbeat are kept by shifting the take', () => {
  const f = parse(encodeMidi({ tempo: 60, events: [{ note: 60, onMs: -100, offMs: 400 }, { note: 62, onMs: 500, offMs: 900 }] }));
  assert.ok(f.events.every((e) => e.tick >= 0));
  assert.equal(f.events[0].tick, 0);
  assert.equal(f.events[2].tick - f.events[0].tick, Math.round(600 * 0.48), 'spacing preserved');
});

test('an empty take is still a valid file; tempo extremes encode', () => {
  assert.equal(parse(encodeMidi({ tempo: 90, events: [] })).events.length, 0);
  assert.equal(parse(encodeMidi({ tempo: 20, events: [] })).tempoUs, 3000000);
  assert.equal(parse(encodeMidi({ tempo: 300, events: [] })).tempoUs, 200000);
});

test('file name = piece-recording-<notes>-notes-<ISO date>.mid and is Windows-safe', () => {
  const name = recordingFilename({ pieceTitle: 'Lesson 1', noteCount: 18, when: '2026-12-19T16:47:12.404Z' });
  assert.equal(name, 'lesson-1-recording-18-notes-2026-12-19T16-47-12-404Z.mid');
  assert.doesNotMatch(name, /[<>:"/\\|?*\s]/);
  assert.equal(recordingFilename({ title: 'Take 5', noteCount: 0, when: '2026-01-02T03:04:05.006Z' }), 'take-5-recording-0-notes-2026-01-02T03-04-05-006Z.mid');
});

test('slug handles accents, symbols, emoji, empty and very long titles', () => {
  assert.equal(slug('Pop: I–V–vi–IV in C, level 1'), 'pop-i-v-vi-iv-in-c-level-1');
  assert.equal(slug('Étude №3 🎹'), 'etude-no3');
  assert.equal(slug('   '), 'free-take');
  assert.equal(slug('../../etc/passwd'), 'etc-passwd', 'no path traversal can survive');
  assert.ok(slug('x'.repeat(200)).length <= 40);
  assert.doesNotMatch(slug('a'.repeat(39) + '-b'), /-$/);
});

test('a bad date falls back to now instead of throwing', () => {
  assert.match(recordingFilename({ title: 't', noteCount: 1, when: 'not a date' }), /^t-recording-1-notes-\d{4}-/);
});
