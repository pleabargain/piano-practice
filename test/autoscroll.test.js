import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollDeltaFor, renderStaff } from '../public/js/staff.js';

// layout: header ends at 60 and the keyboard starts at 400, so the visible band is 60..400 (minus 8px margins)
const band = { availTop: 68, availBottom: 392 };

test('no scrolling while the active line is fully visible', () => {
  assert.equal(scrollDeltaFor({ top: 100, bottom: 330, ...band }), 0);
  assert.equal(scrollDeltaFor({ top: 68, bottom: 392, ...band }), 0, 'touching the edges is still visible');
});

test('a line hidden under the keyboard is scrolled up into the middle of the free area', () => {
  const d = scrollDeltaFor({ top: 500, bottom: 730, ...band });
  assert.ok(d > 0);
  const centre = (500 - d + (730 - d)) / 2;
  assert.ok(Math.abs(centre - (68 + 392) / 2) <= 1);
  const after = { top: 500 - d, bottom: 730 - d };
  assert.ok(after.top >= band.availTop && after.bottom <= band.availBottom, 'fully visible after the scroll');
});

test('a line that slipped above the header is scrolled back down', () => {
  const d = scrollDeltaFor({ top: 0, bottom: 230, ...band });
  assert.ok(d < 0);
  assert.ok(230 - d <= band.availBottom && 0 - d >= band.availTop);
});

test('a line taller than the free area is aligned to its top edge', () => {
  assert.equal(scrollDeltaFor({ top: 300, bottom: 800, availTop: 68, availBottom: 300 }), 300 - 68);
});

// ---- wiring: the playhead reveals its line
function withBrowser({ dockTop = 400, dockVisible = true, svgTop = 100 }, fn) {
  const scrolls = [];
  const svg = { getBoundingClientRect: () => ({ top: svgTop - scrolled.y, width: 1000 }) };
  const scrolled = { y: 0 };
  globalThis.window = { innerHeight: 700, scrollBy: (o) => { scrolls.push(o); scrolled.y += o.top; } };
  globalThis.document = {
    querySelector: (s) => (s === 'header' ? { getBoundingClientRect: () => ({ bottom: 60 }) } : null),
    // like the real fixed-position dock: offsetParent is always null; hidden means a zero-size box
    getElementById: (id) => (id === 'keyboard-dock' ? { offsetParent: null, hidden: !dockVisible, getBoundingClientRect: () => (dockVisible ? { top: dockTop, height: 700 - dockTop } : { top: 0, height: 0 }) } : null),
  };
  try { return fn({ svg, scrolls }); } finally { delete globalThis.window; delete globalThis.document; }
}
const bars = (n) => Array.from({ length: n }, () => ({ treble: [{ beat: 0, duration: 4, pitches: [64] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }));
const song = { title: 's', key: 'C', timeSignature: [4, 4], tempo: 80, chords: [], measures: bars(12) }; // 3 lines of 4 bars at width 1000
const container = (svg) => ({ clientWidth: 1000, set innerHTML(h) { this._h = h; }, get innerHTML() { return this._h; }, querySelector: (s) => (s === 'svg' ? svg : { setAttribute() {} }) });

test('moving the playhead to a line under the keyboard scrolls it into view, once', () => {
  withBrowser({}, ({ svg, scrolls }) => {
    const staff = renderStaff(container(svg), song, {});
    staff.setPlayhead(0, 0);
    assert.equal(scrolls.length, 0, 'first line is already visible');
    staff.setPlayhead(5, 1); // second line: y 330..560, keyboard starts at 400
    assert.equal(scrolls.length, 1);
    assert.equal(scrolls[0].behavior, 'smooth');
    assert.ok(scrolls[0].top > 0);
    staff.setPlayhead(5, 2); staff.setPlayhead(6, 0);
    assert.equal(scrolls.length, 1, 'no repeated scrolling while the same line is playing');
  });
});

test('later lines scroll too, and without a keyboard dock the window bottom is used', () => {
  withBrowser({ dockVisible: false }, ({ svg, scrolls }) => {
    const staff = renderStaff(container(svg), song, {});
    staff.setPlayhead(9, 0); // third line: y 560..790, window is 700 high
    assert.equal(scrolls.length, 1);
    assert.ok(scrolls[0].top > 0);
  });
});

test('rendering and playing outside a browser never throws', () => {
  const staff = renderStaff(container({}), song, {});
  staff.setPlayhead(9, 0); staff.clearPlayhead();
});
