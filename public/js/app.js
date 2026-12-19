import { api, ApiClientError } from './api.js';
import { renderStaff, statusKey } from './staff.js';
import { NoteInput, Recorder, MidiError, KEYBOARD_HELP, playPiece, audioCtx, tone } from './midi.js';
import { createKeyboard, noteName as keyName } from './keyboard.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const barLen = (p) => (p.timeSignature[0] * 4) / p.timeSignature[1];

// ---------- errors & toasts
function errorHtml(e) {
  const msg = e instanceof ApiClientError || e instanceof MidiError ? e.message : `Something unexpected went wrong: ${e && e.message ? e.message : e}`;
  const hint = e.hint ? `<div>${esc(e.hint)}</div>` : '';
  const details = e.details && e.details.length ? `<ul>${e.details.map((d) => `<li><code>${esc(d.field)}</code>: ${esc(d.problem)}</li>`).join('')}</ul>` : '';
  return `<div class="error"><button class="close" aria-label="Dismiss">×</button><strong>${esc(msg)}</strong>${hint}${details}</div>`;
}
function showError(e, target = $('errors')) {
  console.error(e);
  target.innerHTML = errorHtml(e);
  target.querySelector('.close').onclick = () => { target.innerHTML = ''; };
}
const clearError = () => { $('errors').innerHTML = ''; };
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
const guard = (fn) => async (...a) => { try { clearError(); await fn(...a); } catch (e) { showError(e); } };

// ---------- state
const input = new NoteInput();
const recorder = new Recorder(input);
const state = { pieces: [], progressions: null, practice: { piece: null, analysis: null, staff: null, stopListen: null }, draft: null };

// ---------- routing
const views = ['library', 'practice', 'recordings', 'generate'];
async function route() {
  const [view = 'library', a, b, c] = location.hash.slice(1).split('/');
  const v = views.includes(view) ? view : 'library';
  for (const n of views) $(`view-${n}`).hidden = n !== v;
  document.querySelectorAll('#nav a').forEach((l) => l.classList.toggle('active', l.dataset.view === v));
  try {
    if (v === 'library') await showLibrary();
    if (v === 'practice') await showPractice(a, b === 'recording' ? c : undefined);
    if (v === 'recordings') await showRecordings();
    if (v === 'generate') await showGenerate();
  } catch (e) { showError(e); }
}
window.addEventListener('hashchange', () => { clearError(); route(); });
window.addEventListener('resize', debounce(() => { if (!$('view-practice').hidden) drawPractice(); if (state.draft && !$('view-generate').hidden) drawDraft(); }, 200));
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------- library
async function showLibrary() {
  const q = $('lib-search').value.trim();
  const res = await api.get(`/pieces?limit=200${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  state.pieces = res.items;
  $('lib-list').innerHTML = res.items.length ? res.items.map((p) => `
    <div class="card" data-id="${p.id}">
      <h3>${esc(p.title)}</h3>
      <div class="meta">Key ${esc(p.key)} · ${p.timeSignature.join('/')} · ${p.tempo} BPM · ${p.measures.length} bars</div>
      <div>${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="meta">${p.chords.slice(0, 8).map((c) => esc(c.symbol)).join(' · ')}</div>
      <div class="actions">
        <button class="small primary" data-act="practice">Practice</button>
        <button class="small" data-act="edit">Edit JSON</button>
        <button class="small" data-act="dup">Duplicate</button>
        <button class="small danger" data-act="del">Delete</button>
      </div>
    </div>`).join('') : `<div class="empty">No pieces ${q ? `match "${esc(q)}"` : 'yet'}. Create one or use Generate.</div>`;
}
$('lib-search').addEventListener('input', debounce(guard(showLibrary), 250));
$('lib-list').addEventListener('click', guard(async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('.card').dataset.id;
  const act = btn.dataset.act;
  if (act === 'practice') location.hash = `#practice/${id}`;
  if (act === 'edit') openEditor(await api.get(`/pieces/${id}`));
  if (act === 'dup') {
    const { id: _i, createdAt, updatedAt, ...rest } = await api.get(`/pieces/${id}`);
    const copy = await api.post('/pieces', { ...rest, title: `${rest.title} (copy)` });
    toast(`Duplicated as "${copy.title}"`); await showLibrary();
  }
  if (act === 'del') {
    const p = state.pieces.find((x) => x.id === id);
    if (!confirm(`Delete "${p.title}"? This cannot be undone.`)) return;
    try { await api.del(`/pieces/${id}`); } catch (err) {
      if (err.code === 'piece_in_use' && confirm(`${err.message}\n\nDelete anyway and detach those recordings?`)) await api.del(`/pieces/${id}?force=true`);
      else throw err;
    }
    toast('Piece deleted'); await showLibrary();
  }
}));

// editor dialog (create / update via JSON)
let editing = null;
function openEditor(piece) {
  editing = piece && piece.id ? piece.id : null;
  const { id, createdAt, updatedAt, ...body } = piece || {};
  $('editor-title').textContent = editing ? `Edit "${piece.title}"` : 'New piece';
  $('editor-text').value = JSON.stringify(piece ? body : {
    title: 'My piece', key: 'C', timeSignature: [4, 4], tempo: 80,
    chords: [{ bar: 1, beat: 0, symbol: 'C' }],
    measures: [{ treble: [{ beat: 0, duration: 4, pitches: [64, 67, 72] }], bass: [{ beat: 0, duration: 4, pitches: [48] }] }],
    tags: [],
  }, null, 2);
  $('editor-errors').innerHTML = '';
  $('editor').showModal();
}
$('lib-new').onclick = () => openEditor(null);
$('editor-cancel').onclick = () => $('editor').close();
$('editor-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  let data;
  try { data = JSON.parse($('editor-text').value); } catch (err) {
    return showError(new ApiClientError(`That text is not valid JSON: ${err.message}`, { hint: 'Fix the syntax near the position mentioned, then save again.' }), $('editor-errors'));
  }
  try {
    if (editing) await api.put(`/pieces/${editing}`, data); else await api.post('/pieces', data);
    $('editor').close(); toast('Piece saved'); await showLibrary();
  } catch (err) { showError(err, $('editor-errors')); }
});

// ---------- practice
async function loadPieceSelect(selectedId) {
  const res = await api.get('/pieces?limit=200');
  state.pieces = res.items;
  $('pr-piece').innerHTML = res.items.map((p) => `<option value="${p.id}">${esc(p.title)}</option>`).join('');
  if (selectedId) $('pr-piece').value = selectedId;
  return res.items;
}

async function showPractice(pieceId, recordingId) {
  $('pr-help').textContent = KEYBOARD_HELP;
  const items = await loadPieceSelect(pieceId);
  if (!items.length) { $('pr-staff').innerHTML = '<div class="empty">No pieces yet. Create one in the Library or use Generate.</div>'; return; }
  if (pieceId && !items.some((p) => p.id === pieceId)) await api.get(`/pieces/${pieceId}`); // throws a clear 404
  const id = pieceId || $('pr-piece').value;
  await selectPiece(id, recordingId);
}

async function selectPiece(id, recordingId) {
  const piece = await api.get(`/pieces/${id}`);
  state.practice.piece = piece;
  state.practice.analysis = null;
  $('pr-piece').value = id;
  $('pr-tempo').value = piece.tempo;
  $('pr-count').value = piece.timeSignature[0];
  $('pr-feedback').innerHTML = '';
  if (recordingId) {
    const a = await api.get(`/recordings/${recordingId}/analysis`);
    state.practice.analysis = a;
    $('pr-tempo').value = a.tempo;
    showAnalysis(a);
  }
  drawPractice();
}

function drawPractice() {
  const { piece, analysis } = state.practice;
  if (!piece) return;
  const status = {};
  if (analysis) for (const n of analysis.notes) status[statusKey(n.bar, n.hand, n.index, n.pitch)] = n.status;
  $('pr-legend').hidden = !analysis;
  state.practice.staff = renderStaff($('pr-staff'), piece, { status });
}

$('pr-piece').addEventListener('change', guard(async () => { location.hash = `#practice/${$('pr-piece').value}`; }));

function showAnalysis(a) {
  const s = a.summary;
  const maxBar = 100;
  $('pr-feedback').innerHTML = `
    <div class="grid2">
      <div class="panel"><div class="score">${s.overall}%</div>
        <div class="meta">${s.good} on time · ${s.ok} slightly off · ${s.off} well off · ${s.wrong} wrong · ${s.missed} missed · ${s.extra} extra<br>Average timing error ${s.timingAvgMs} ms · ${esc(s.tendency)}</div>
        <ul>${a.feedback.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
        <div class="actions"><button class="primary small" id="fb-gen">Generate practice from these weak spots</button></div></div>
      <div class="panel"><strong>Accuracy per bar</strong>
        <div class="barchart" style="margin-bottom:22px">${a.bars.map((b) => `<div style="height:${Math.max(3, ((b.accuracy ?? 0) / maxBar) * 100)}%;${(b.accuracy ?? 0) < 70 ? 'background:#dc2626' : ''}" title="Bar ${b.bar}: ${b.accuracy ?? '-'}%"><small>${b.bar}</small></div>`).join('')}</div>
        <strong>Rhythm figures (weakest first)</strong>
        <table>${a.figures.slice(0, 6).map((f) => `<tr><td>${esc(f.figure)}</td><td>${f.count}×</td><td>${f.score}%</td></tr>`).join('')}</table></div>
    </div>`;
  $('fb-gen').onclick = () => { location.hash = `#generate/${a.recordingId}`; };
}

// ---------- keyboard + lighting
const piano = createKeyboard($('piano'), {
  onKeyClick: (m, down) => {
    if (down) { held.add(m); piano.userOn(m); beep(m); } else { held.forEach((k) => piano.userOff(k)); held.clear(); }
  },
});
const held = new Set();
function beep(m) { try { const c = audioCtx(); tone(c, c.currentTime, m, 0.6, 0.16); } catch { /* no audio available */ } }
input.onNote((e) => {
  if (e.type === 'on') { piano.userOn(e.note); if (input.keysDown.has(e.note)) beep(e.note); } else piano.userOff(e.note);
});

function schedule(piece) {
  const len = barLen(piece);
  const evs = [];
  piece.measures.forEach((m, bi) => {
    for (const hand of ['treble', 'bass']) m[hand].forEach((e, index) => {
      if (e.pitches.length) evs.push({ id: `${bi + 1}:${hand}:${index}`, hand, start: bi * len + e.beat, end: bi * len + e.beat + e.duration, pitches: e.pitches });
    });
  });
  return evs;
}
function chordAt(piece, b) {
  const len = barLen(piece);
  let cur = null;
  for (const c of piece.chords) if ((c.bar - 1) * len + c.beat <= b + 1e-6) cur = c;
  return cur;
}
// Light the notes that should sound at beat b, on the sheet music and on the piano.
function lightAt(piece, evs, b, announce) {
  const ids = new Set();
  const pitches = new Map();
  const words = { treble: new Set(), bass: new Set() };
  for (const e of evs) {
    if (b >= e.start - 1e-6 && b < e.end - 1e-6) { ids.add(e.id); for (const p of e.pitches) { pitches.set(p, e.hand); words[e.hand].add(p); } }
  }
  const chord = chordAt(piece, b);
  state.practice.staff.setActive(ids, chord ? `${chord.bar}:${chord.beat}` : null);
  piano.setGuide(pitches);
  if (announce) {
    const names = (set) => [...set].sort((x, y) => x - y).map(keyName).join(' ');
    const bar = Math.floor(b / barLen(piece)) + 1;
    $('pr-status').textContent = `Bar ${bar}${chord ? ` · chord ${chord.symbol}` : ''}${words.treble.size ? ` · right hand: ${names(words.treble)}` : ''}${words.bass.size ? ` · left hand: ${names(words.bass)}` : ''}`;
  }
}
function clearLights() {
  if (state.practice.staff) state.practice.staff.setActive(new Set(), null);
  piano.setGuide(new Map());
}


let listening = null;
$('pr-listen').onclick = guard(async () => {
  if (listening) { listening(); return; }
  if (recorder.active) throw new ApiClientError('A recording is in progress.', { hint: 'Press Stop first, then Listen.' });
  const piece = { ...state.practice.piece, tempo: Number($('pr-tempo').value) };
  if (!(piece.tempo >= 20 && piece.tempo <= 300)) throw new ApiClientError('Tempo must be between 20 and 300 BPM.', { hint: 'Change the Tempo box.' });
  const evs = schedule(piece);
  const len = barLen(piece);
  $('pr-listen').textContent = '■ Stop';
  listening = playPiece(piece, {
    onBeat: (b) => { state.practice.staff.setPlayhead(Math.floor(b / len), b % len); lightAt(piece, evs, b, true); },
    onDone: () => { listening = null; $('pr-listen').textContent = '▶ Listen'; state.practice.staff.clearPlayhead(); clearLights(); $('pr-status').textContent = ''; },
  });
});

// ---------- MIDI connection panel
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
const MIDI_CHECKLIST = [
  'Make sure the keyboard is powered on and plugged in with a USB <em>data</em> cable (some cables only charge). Try another USB port, without a hub.',
  'Close anything else that may be using the keyboard: a DAW (Ableton, FL Studio, GarageBand…), the maker\'s editor software, other browser tabs or windows with this app or another MIDI site. Many drivers allow only one program at a time.',
  'Unplug the keyboard, wait 5 seconds, plug it in, then press <b>Rescan MIDI</b>.',
  'Check that the computer itself sees it: on Windows open Settings → Bluetooth &amp; devices → Devices (or Device Manager → Sound, video and game controllers); on Mac open Audio MIDI Setup → MIDI Studio.',
  'In Chrome/Edge, make sure MIDI is not blocked for this site: click the icon left of the address bar → Site settings → MIDI devices → Allow, or visit <code>chrome://settings/content/midiDevices</code>. Then reload.',
  'Use Chrome or Edge (Firefox needs an extra permission, Safari has no Web MIDI), open the app at <code>http://localhost:3000</code>.',
  'Keyboards that connect with a 5-pin DIN cable need a USB MIDI interface; Bluetooth keyboards must first be paired through the operating system or a Bluetooth-MIDI app.',
];

function midiVerdict(r, err) {
  if (err) return { level: 'bad', headline: err.message, extra: err.hint };
  if (!r.supported) return { level: 'bad', headline: 'This browser has no Web MIDI support.', extra: 'Use Chrome or Edge. The computer keyboard (A S D F G H J K) still works for recording.' };
  if (!r.secure) return { level: 'bad', headline: 'MIDI needs https or http://localhost.', extra: 'Open http://localhost:3000.' };
  if (!r.accessGranted) return { level: 'idle', headline: 'MIDI is not connected yet. Press Connect MIDI (your browser will ask for permission), or play with the computer keyboard.' };
  const live = r.inputs.filter((i) => i.state === 'connected');
  const failed = live.filter((i) => i.error);
  const usable = live.filter((i) => !i.error);
  if (usable.length) return { level: 'ok', headline: `Ready: ${usable.map((i) => i.name).join(', ')}. Press a key on the keyboard and it should show up below.` };
  if (failed.length) return { level: 'bad', headline: `Found ${failed.map((i) => `"${i.name}"`).join(', ')} but the browser could not open it (${failed[0].error}).`, extra: 'Another program is almost certainly using it. Close DAWs, editors and other browser tabs that use MIDI, then press Rescan MIDI.' };
  if (r.inputs.length) return { level: 'warn', headline: `${r.inputs.map((i) => `"${i.name}"`).join(', ')} is known to the browser but currently disconnected.`, extra: 'Re-plug it and press Rescan MIDI.' };
  const outs = r.outputs.length ? ` The browser does see ${r.outputs.length} MIDI output(s) (${r.outputs.map((o) => o.name).join(', ')}) but no input, so it cannot receive notes from it; that usually means a software synth or the wrong port, not your keyboard.` : '';
  return { level: 'warn', headline: `The browser can't see any MIDI input device.${outs}`, extra: 'Work through the checklist below, then press Rescan MIDI. The computer keyboard works meanwhile.' };
}

function renderMidi(r, err) {
  const v = midiVerdict(r, err);
  const colors = { ok: '#1f9d55', warn: '#d4a600', bad: '#dc2626', idle: '#9ca3af' };
  $('pr-midi-status').innerHTML = `<span class="dot" style="background:${colors[v.level]}"></span><div><strong>${esc(v.headline)}</strong>${v.extra ? `<div>${esc(v.extra)}</div>` : ''}</div>`;
  const rows = (list, kind) => list.map((p) => `<li>${kind}: <b>${esc(p.name)}</b>${p.manufacturer ? ` (${esc(p.manufacturer)})` : ''} · ${esc(p.state)}, ${esc(p.connection)}${p.error ? ` · <span class="bad">${esc(p.error)}</span>` : ''}</li>`).join('');
  $('pr-midi-steps').innerHTML = `${v.level === 'ok' ? '' : `<ol>${MIDI_CHECKLIST.map((s) => `<li>${s}</li>`).join('')}</ol>`}
    <div class="meta">What the browser reports: Web MIDI ${r.supported ? 'supported' : 'NOT supported'} · ${r.secure ? 'secure page' : 'INSECURE page'} · access ${r.accessGranted ? 'granted' : 'not requested'}</div>
    <ul>${rows(r.inputs, 'Input') || '<li>No input ports.</li>'}${rows(r.outputs, 'Output')}</ul>`;
  $('pr-midi-details').open = v.level !== 'ok' && v.level !== 'idle';
  const connected = r.inputs.filter((i) => i.state === 'connected' && !i.error);
  const keep = input.selected || '';
  $('pr-device').innerHTML = '<option value="">All MIDI keyboards</option>' + connected.map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('');
  $('pr-device').value = connected.some((i) => i.id === keep) ? keep : '';
  $('pr-connect').textContent = r.accessGranted ? 'Rescan MIDI' : 'Connect MIDI';
  // corner button: always-visible summary of the MIDI state
  $('midi-dot').style.background = colors[v.level];
  $('midi-label').textContent = v.level === 'ok' ? connected[0].name : v.level === 'idle' ? 'Connect MIDI' : v.level === 'warn' ? 'No keyboard found' : 'MIDI problem';
}

async function connectMidi({ fresh = false, quiet = false, waitMs } = {}) {
  if (!quiet) $('pr-midi-status').innerHTML = '<span class="dot" style="background:#9ca3af"></span><strong>Looking for MIDI devices…</strong>';
  try {
    renderMidi(await input.connect({ fresh, waitMs }));
  } catch (e) {
    if (!(e instanceof MidiError)) throw e;
    renderMidi(input.report(), e);
  }
}

let liveTimer;
function flashLive(text) {
  const el = $('pr-midi-live');
  el.textContent = text; el.classList.add('hit');
  clearTimeout(liveTimer); liveTimer = setTimeout(() => { el.classList.remove('hit'); }, 700);
  const dot = $('midi-dot');
  dot.classList.add('pulse'); setTimeout(() => dot.classList.remove('pulse'), 250);
}
input.onChange = (r) => renderMidi(r);
input.onActivity = ({ device, kind, note }) => flashLive(kind === 'other' ? `${device}: MIDI signal received` : `${device}: ${kind === 'note-on' ? '▶' : '■'} ${noteName(note)}`);
input.onNote((e) => { if (e.type === 'on' && input.keysDown.has(e.note)) flashLive(`Computer keyboard: ▶ ${noteName(e.note)}`); });

$('pr-connect').onclick = guard(() => connectMidi({ fresh: !!input.access }));
$('pr-device').onchange = () => { input.selected = $('pr-device').value || null; };
renderMidi(input.report());
// If the browser already remembers permission, connect silently on load (and keep watching for hot-plugged devices).
NoteInput.permission().then((p) => { if (p === 'granted') connectMidi({ quiet: true, waitMs: 1500 }).catch(showError); else if (p === 'denied') renderMidi(input.report(), new MidiError('MIDI access is blocked for this site in the browser.', 'Click the icon left of the address bar → Site settings → MIDI devices → Allow, then reload.')); });

$('pr-record').onclick = guard(async () => {
  const btn = $('pr-record');
  if (recorder.active) { recorder.stop(); return; }
  if (listening) listening();
  const piece = state.practice.piece;
  if (!piece) throw new ApiClientError('Choose a piece before recording.', { hint: 'Pick one from the Piece menu.' });
  const tempo = Number($('pr-tempo').value);
  const countIn = Number($('pr-count').value);
  if (!(tempo >= 20 && tempo <= 300)) throw new ApiClientError('Tempo must be between 20 and 300 BPM.', { hint: 'Change the Tempo box.' });
  if (!Number.isInteger(countIn) || countIn < 0 || countIn > 8) throw new ApiClientError('Count-in must be a whole number from 0 to 8 beats.', { hint: 'Change the Count-in box.' });
  const len = barLen(piece);
  const recEvs = schedule(piece);
  state.practice.analysis = null; $('pr-feedback').innerHTML = ''; drawPractice();
  btn.textContent = '■ Stop'; btn.classList.add('on');
  recorder.start({
    tempo, beatsPerBar: piece.timeSignature[0], countInBeats: countIn, totalBeats: piece.measures.length * len, metronome: $('pr-metro').checked,
    onBeat: (b, counting) => {
      $('pr-status').textContent = counting ? `Count-in… ${Math.ceil(-b)}` : `Recording: bar ${Math.min(piece.measures.length, Math.floor(b / len) + 1)}`;
      if (!counting) {
        state.practice.staff.setPlayhead(Math.floor(b / len), b % len);
        if ($('pr-guide').checked) lightAt(piece, recEvs, b, false);
      } else clearLights();
    },
    onStop: guard(async ({ events, startedAt }) => {
      btn.textContent = '● Record'; btn.classList.remove('on');
      state.practice.staff.clearPlayhead();
      clearLights();
      if (!events.length) {
        $('pr-status').textContent = '';
        throw new MidiError('No notes were captured.', 'Check that your MIDI keyboard is connected (press Connect MIDI) or play with the computer keys A S D F G H J K, and that you started playing after the count-in.');
      }
      $('pr-status').textContent = 'Saving and analyzing…';
      const rec = await api.post('/recordings', { title: `Take ${new Date().toLocaleString()}`, pieceId: piece.id, tempo, startedAt, events });
      const a = await api.post(`/recordings/${rec.id}/analyze`, {});
      state.practice.analysis = a;
      $('pr-status').textContent = `Score: ${a.summary.overall}%`;
      drawPractice(); showAnalysis(a);
      history.replaceState(null, '', `#practice/${piece.id}/recording/${rec.id}`);
    }),
  });
});

// ---------- recordings
async function showRecordings() {
  const [recs, pieces] = await Promise.all([api.get('/recordings?limit=200'), api.get('/pieces?limit=200')]);
  const byId = Object.fromEntries(pieces.items.map((p) => [p.id, p]));
  if (!recs.items.length) { $('rec-list').innerHTML = '<div class="empty">No recordings yet. Record a take in Practice.</div>'; return; }
  $('rec-list').innerHTML = `<table><tr><th>Take</th><th>Piece</th><th>Tempo</th><th>Notes</th><th>Actions</th></tr>${recs.items.map((r) => `
    <tr data-id="${r.id}"><td>${esc(r.title)}<div class="meta">${new Date(r.createdAt).toLocaleString()}</div></td>
    <td>${r.pieceId && byId[r.pieceId] ? esc(byId[r.pieceId].title) : '<span class="meta">none</span>'}</td><td>${r.tempo}</td><td>${r.events.length}</td>
    <td class="actions"><button class="small primary" data-act="view">View / analyze</button><button class="small" data-act="notate">Notate</button><button class="small" data-act="gen">Generate from this</button><button class="small" data-act="rename">Rename</button><button class="small danger" data-act="del">Delete</button></td></tr>`).join('')}</table>`;
  state.recs = Object.fromEntries(recs.items.map((r) => [r.id, r]));
  state.pieceMap = byId;
}
$('rec-list').addEventListener('click', guard(async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('tr').dataset.id;
  const rec = state.recs[id];
  const act = btn.dataset.act;
  if (act === 'view') {
    let pieceId = rec.pieceId;
    if (!pieceId) {
      const names = Object.values(state.pieceMap).map((p, i) => `${i + 1}. ${p.title}`).join('\n');
      const n = Number(prompt(`This take is not linked to a piece. Compare it with which piece?\n${names}\n\nEnter a number:`));
      const chosen = Object.values(state.pieceMap)[n - 1];
      if (!chosen) throw new ApiClientError('No piece was chosen, so the take cannot be analyzed.', { hint: 'Enter one of the listed numbers.' });
      pieceId = chosen.id;
    }
    await api.post(`/recordings/${id}/analyze`, { pieceId });
    location.hash = `#practice/${pieceId}/recording/${id}`;
  }
  if (act === 'notate') {
    state.draft = { piece: await api.post(`/recordings/${id}/to-piece`, {}), meta: null, source: 'notated' };
    location.hash = '#generate';
  }
  if (act === 'gen') location.hash = `#generate/${id}`;
  if (act === 'rename') {
    const title = prompt('New name for this take:', rec.title);
    if (title) { await api.patch(`/recordings/${id}`, { title }); await showRecordings(); }
  }
  if (act === 'del') {
    if (!confirm(`Delete "${rec.title}"? This cannot be undone.`)) return;
    await api.del(`/recordings/${id}`); toast('Recording deleted'); await showRecordings();
  }
}));

// ---------- generate
async function showGenerate() {
  if (!state.progressions) {
    state.progressions = await api.get('/progressions');
    $('gen-prog').innerHTML = state.progressions.progressions.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    $('gen-key').innerHTML = state.progressions.keys.map((k) => `<option>${k}</option>`).join('');
  }
  const recs = await api.get('/recordings?limit=200');
  const want = location.hash.split('/')[1];
  $('gen-rec').innerHTML = '<option value="">(none)</option>' + recs.items.filter((r) => r.pieceId).map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join('');
  if (want) $('gen-rec').value = want;
  if (state.draft) drawDraft(); else $('gen-result').innerHTML = '';
}

$('gen-form').addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  const body = {
    progression: $('gen-prog').value, key: $('gen-key').value, timeSignature: $('gen-ts').value.split('/').map(Number),
    tempo: Number($('gen-tempo').value), bars: Number($('gen-bars').value), difficulty: Number($('gen-level').value),
  };
  if ($('gen-seed').value !== '') body.seed = Number($('gen-seed').value);
  if ($('gen-rec').value) body.basedOnRecordingId = $('gen-rec').value;
  const res = await api.post('/generate', body);
  state.draft = { piece: res.piece, meta: res.meta, source: 'generated' };
  drawDraft();
}));

function drawDraft() {
  const { piece, meta, source } = state.draft;
  $('gen-result').innerHTML = `<div class="panel"><div class="bar"><div><strong>${esc(piece.title)}</strong>
    <div class="meta">${source === 'generated' ? `Seed ${meta.seed}` + (meta.weakFiguresTargeted.length ? ` · drills: ${meta.weakFiguresTargeted.map(esc).join(', ')}` : '') : 'Notated from your recording (quantized to eighth notes; chords not detected)'}</div></div>
    <div class="actions"><button id="dr-listen">▶ Listen</button><button class="primary" id="dr-save">Save to library &amp; practice</button></div></div>
    <div id="dr-staff" class="staffbox"></div></div>`;
  const staff = renderStaff($('dr-staff'), piece);
  let stop = null;
  $('dr-listen').onclick = () => {
    if (stop) { stop(); return; }
    $('dr-listen').textContent = '■ Stop';
    stop = playPiece(piece, { onBeat: (b) => staff.setPlayhead(Math.floor(b / barLen(piece)), b % barLen(piece)), onDone: () => { stop = null; $('dr-listen').textContent = '▶ Listen'; staff.clearPlayhead(); } });
  };
  $('dr-save').onclick = guard(async () => {
    const saved = await api.post('/pieces', piece);
    state.draft = null; toast('Saved to library');
    location.hash = `#practice/${saved.id}`;
  });
}

// ---------- corner dropdowns (MIDI settings, help)
const popovers = [['midi-btn', 'pop-midi'], ['help-btn', 'pop-help']];
function closePopovers(except) {
  for (const [b, p] of popovers) if (p !== except) { $(p).hidden = true; $(b).setAttribute('aria-expanded', 'false'); }
}
function togglePopover(btn, pop, force) {
  const open = force ?? $(pop).hidden;
  closePopovers(open ? pop : null);
  $(pop).hidden = !open;
  $(btn).setAttribute('aria-expanded', String(open));
}
for (const [b, p] of popovers) $(b).onclick = (e) => { e.stopPropagation(); togglePopover(b, p); };
document.addEventListener('click', (e) => { if (!e.target.closest('.popover, .corner-btn')) closePopovers(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopovers(); });
// show the quick-start once, on the very first visit to Practice
if (!localStorage.getItem('help-seen') && location.hash.startsWith('#practice')) { localStorage.setItem('help-seen', '1'); togglePopover('help-btn', 'pop-help', true); }

// ---------- start
window.addEventListener('unhandledrejection', (e) => showError(e.reason));
route();
