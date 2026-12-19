import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeyboard, noteName } from '../public/js/keyboard.js';
import { renderStaff } from '../public/js/staff.js';

// tiny DOM stand-in: parses the generated markup into objects with classList/dataset
function fakeContainer() {
  const c = {
    _els: [],
    set innerHTML(html) {
      this._html = html;
      this._els = [...html.matchAll(/<(div|ellipse|text)([^>]*)>/g)].map(([, tag, attrs]) => {
        const cls = new Set((/class="([^"]*)"/.exec(attrs)?.[1] || '').split(' ').filter(Boolean));
        const dataset = {};
        for (const [, k, v] of attrs.matchAll(/data-([a-z-]+)="([^"]*)"/g)) dataset[k.replace(/-(\w)/g, (_, ch) => ch.toUpperCase())] = v;
        return { tag, dataset, classList: { toggle: (n, on) => (on ? cls.add(n) : cls.delete(n)), contains: (n) => cls.has(n) }, cls };
      });
    },
    get innerHTML() { return this._html; },
    querySelectorAll(sel) {
      const want = sel.slice(1);
      return this._els.filter((e) => e.cls.has(want));
    },
    querySelector: () => ({ setAttribute() {} }),
    addEventListener() {},
    clientWidth: 1000,
  };
  return c;
}

test('88 keys: 52 white, 36 black, A0 to C8', () => {
  const c = fakeContainer();
  createKeyboard(c);
  const keys = c._els.filter((e) => e.cls.has('key'));
  assert.equal(keys.length, 88);
  assert.equal(keys.filter((k) => k.cls.has('white')).length, 52);
  assert.equal(keys.filter((k) => k.cls.has('black')).length, 36);
  assert.equal(keys[0].dataset.midi, '21');
  assert.equal(noteName(21), 'A0');
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(108), 'C8');
  assert.match(c.innerHTML, /title="C4 \(Middle C\)"/);
});

test('guide and user lights toggle on the right keys', () => {
  const c = fakeContainer();
  const kb = createKeyboard(c);
  const key = (m) => c._els.find((e) => e.dataset.midi === String(m));
  kb.setGuide(new Map([[60, 'treble'], [43, 'bass']]));
  assert.ok(key(60).cls.has('on-treble'));
  assert.ok(key(43).cls.has('on-bass'));
  kb.userOn(64);
  assert.ok(key(64).cls.has('on-user'));
  kb.setGuide(new Map());
  assert.ok(!key(60).cls.has('on-treble'));
  kb.userOff(64);
  assert.ok(!key(64).cls.has('on-user'));
  kb.userOn(61); kb.clear();
  assert.ok(!key(61).cls.has('on-user'));
});

test('staff heads and chords can be lit by id', () => {
  const c = fakeContainer();
  const piece = {
    title: 't', key: 'C', timeSignature: [4, 4], tempo: 80, chords: [{ bar: 1, beat: 0, symbol: 'C' }],
    measures: [{ treble: [{ beat: 0, duration: 4, pitches: [64, 67] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }],
  };
  const staff = renderStaff(c, piece, {});
  const heads = c._els.filter((e) => e.cls.has('nh'));
  assert.equal(heads.length, 3);
  assert.deepEqual([...new Set(heads.map((h) => h.dataset.id))].sort(), ['1:bass:0', '1:treble:0']);
  staff.setActive(new Set(['1:treble:0']), '1:0');
  assert.ok(heads.filter((h) => h.dataset.id === '1:treble:0').every((h) => h.cls.has('lit')));
  assert.ok(!heads.find((h) => h.dataset.id === '1:bass:0').cls.has('lit'));
  assert.ok(c._els.find((e) => e.cls.has('chord')).cls.has('lit'));
  staff.setActive(new Set(), null);
  assert.ok(heads.every((h) => !h.cls.has('lit')));
});
