import { api, ApiClientError } from './api.js';
import { renderStaff, statusKey } from './staff.js';
import { NoteInput, Recorder, MidiError, KEYBOARD_HELP, playPiece } from './midi.js';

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

let listening = null;
$('pr-listen').onclick = guard(async () => {
  if (listening) { listening(); return; }
  const piece = { ...state.practice.piece, tempo: Number($('pr-tempo').value) };
  $('pr-listen').textContent = '■ Stop';
  listening = playPiece(piece, {
    onBeat: (b) => state.practice.staff.setPlayhead(Math.floor(b / barLen(piece)), b % barLen(piece)),
    onDone: () => { listening = null; $('pr-listen').textContent = '▶ Listen'; state.practice.staff.clearPlayhead(); },
  });
});

$('pr-connect').onclick = guard(async () => {
  input.onDevices = (inputs) => {
    $('pr-device').innerHTML = '<option value="">All MIDI devices</option>' + inputs.map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('') + '<option value="" disabled>(computer keyboard always works)</option>';
  };
  try { await input.connect(); toast(`MIDI ready: ${input.inputs.map((i) => i.name).join(', ')}`); $('pr-connect').textContent = 'Rescan MIDI'; } catch (e) { if (e instanceof MidiError) showError(e); else throw e; }
});
$('pr-device').onchange = () => { input.selected = $('pr-device').value || null; };

$('pr-record').onclick = guard(async () => {
  const btn = $('pr-record');
  if (recorder.active) { recorder.stop(); return; }
  const piece = state.practice.piece;
  if (!piece) throw new ApiClientError('Choose a piece before recording.', { hint: 'Pick one from the Piece menu.' });
  const tempo = Number($('pr-tempo').value);
  const countIn = Number($('pr-count').value);
  if (!(tempo >= 20 && tempo <= 300)) throw new ApiClientError('Tempo must be between 20 and 300 BPM.', { hint: 'Change the Tempo box.' });
  if (!Number.isInteger(countIn) || countIn < 0 || countIn > 8) throw new ApiClientError('Count-in must be a whole number from 0 to 8 beats.', { hint: 'Change the Count-in box.' });
  const len = barLen(piece);
  state.practice.analysis = null; $('pr-feedback').innerHTML = ''; drawPractice();
  btn.textContent = '■ Stop'; btn.classList.add('on');
  recorder.start({
    tempo, beatsPerBar: piece.timeSignature[0], countInBeats: countIn, totalBeats: piece.measures.length * len, metronome: $('pr-metro').checked,
    onBeat: (b, counting) => {
      $('pr-status').textContent = counting ? `Count-in… ${Math.ceil(-b)}` : `Recording: bar ${Math.min(piece.measures.length, Math.floor(b / len) + 1)}`;
      if (!counting) state.practice.staff.setPlayhead(Math.floor(b / len), b % len);
    },
    onStop: guard(async ({ events, startedAt }) => {
      btn.textContent = '● Record'; btn.classList.remove('on');
      state.practice.staff.clearPlayhead();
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

// ---------- start
window.addEventListener('unhandledrejection', (e) => showError(e.reason));
route();
