import { api, ApiClientError } from './api.js';
import { renderStaff, statusKey } from './staff.js';
import { NoteInput, Recorder, MidiError, KEYBOARD_HELP, playPiece, audioCtx, tone, outputDelay } from './midi.js';
import { Metronome } from './metronome.js';
import { createKeyboard, noteName as keyName } from './keyboard.js';
import { buildSteps, evaluate, describeStep, describeFeedback } from './playalong.js';
import { Mastery, recordClean } from './mastery.js';
import { normalizeSection, sliceSection, sectionLabel, shiftId } from './section.js';
import { keyInfo } from './keyinfo.js';
import { TARGET_KEYS, homeKey } from './transpose.js';
import { loopPosition, splitPasses, passCoverage } from './looprec.js';
import { practiceChoices, generateBody, choiceTitle, barChords } from './nextlevel.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const barLen = (p) => (p.timeSignature[0] * 4) / p.timeSignature[1];

// ---------- errors & toasts
function errorHtml(e) {
  const known = e instanceof ApiClientError || e instanceof MidiError;
  const frame = !known && e && e.stack ? String(e.stack).split('\n').find((l) => l.trim().startsWith('at ')) : '';
  const msg = known ? e.message : `Unexpected error in the page: ${(e && e.name) || 'Error'}: ${e && e.message ? e.message : e}${frame ? ` (${frame.trim()})` : ''}`;
  const hint = known ? (e.hint ? `<div>${esc(e.hint)}</div>` : '') : '<div>This is a bug. Press F12 and open the Console for the full stack trace, then report it.</div>';
  const ref = e && e.requestId ? `<div class="ref">Reference ${esc(e.requestId)} · ${esc(e.request || '')}: search the server console for [${esc(e.requestId)}]</div>` : e && e.request ? `<div class="ref">${esc(e.request)}</div>` : '';
  const details = e.details && e.details.length ? `<ul>${e.details.map((d) => `<li><code>${esc(d.field)}</code>: ${esc(d.problem)}</li>`).join('')}</ul>` : '';
  return `<div class="error"><button class="close" aria-label="Dismiss">×</button><strong>${esc(msg)}</strong>${hint}${details}${ref}</div>`;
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
const views = ['library', 'practice', 'freeplay', 'recordings', 'generate'];
async function route() {
  if (typeof along !== 'undefined' && along.active) alongStop();
  const [view = 'library', a, b, c] = location.hash.slice(1).split('/');
  const v = views.includes(view) ? view : 'library';
  for (const n of views) $(`view-${n}`).hidden = n !== v;
  document.querySelectorAll('#nav a').forEach((l) => l.classList.toggle('active', l.dataset.view === v));
  $('keyboard-dock').hidden = !(v === 'practice' || v === 'freeplay');
  if (v !== 'freeplay' && typeof riffPlayback !== 'undefined' && riffPlayback) riffPlayback();
  try {
    if (v === 'library') await showLibrary();
    if (v === 'practice') await showPractice(a, b === 'recording' ? c : undefined);
    if (v === 'freeplay') await showFreeplay(a);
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
      <div class="meta">Key <b>${esc(keyLabel(p))}</b> · ${p.timeSignature.join('/')} · ${p.tempo} BPM · ${p.measures.length} bars</div>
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
  if (!recordingId || state.practice.sectionPiece !== id) { $('pr-from').value = ''; $('pr-to').value = ''; }
  state.practice.sectionPiece = id;
  $('pr-from').max = $('pr-to').max = piece.measures.length; $('pr-to').placeholder = piece.measures.length;
  if (recordingId) {
    let a = await api.get(`/recordings/${recordingId}/analysis`);
    // analyses stored before the "Chords you played" report existed are analysed again once
    if (!a.voicing || !a.voicing.summary.inversions) a = await api.post(`/recordings/${recordingId}/analyze`, {});
    state.practice.analysis = a;
    $('pr-tempo').value = a.tempo;
    if (a.section) { $('pr-from').value = a.section.fromBar; $('pr-to').value = a.section.toBar; }
    showAnalysis(a);
  }
  $('pr-section-label').textContent = sectionLabel(currentSection()); $('pr-allbars').hidden = !currentSection();
  renderKeyInfo(piece);
  drawPractice();
  if (!recordingId && !recorder.active) recInfoIdle();
}

// ---------- the key: name, key signature, scale, and whether the chords fit it
const keyLabel = (p) => { const k = keyInfo(p.key, (p.chords || []).map((c) => c.symbol), p.mode); return k.heardAs ? `${k.name} (heard as ${k.heardAs})` : k.name; };
function keyInfoHtml(piece, { fix = false } = {}) {
  const k = keyInfo(piece.key, (piece.chords || []).map((c) => c.symbol), piece.mode);
  const warn = k.outside.length
    ? `<div class="key-warn">⚠ ${k.outside.map(esc).join(', ')} ${k.outside.length > 1 ? 'are' : 'is'} not in ${esc(k.name)}.${k.suggestion ? ` Every chord fits <b>${esc(k.suggestion.also)}</b>.${fix ? ` <button class="small" data-setkey="${esc(k.suggestion.key)}" title="Change the key signature; the notes stay the same">Change key signature to ${esc(keyInfo(k.suggestion.key).name)}</button>` : ''}` : ''}</div>`
    : '';
  return `<div class="keyline"><span class="keybadge" title="Scale: ${esc(k.scale)}">🎼 Key: <b>${esc(k.name)}</b></span>${k.heardAs ? ` <span class="meta">heard as <b>${esc(k.heardAs)}</b> (it starts or ends on that chord)</span>` : ''}
    ${fix ? transposeHtml(piece) : ''}
    <span class="meta">· ${k.signatureOf ? `key signature of ${esc(k.signatureOf)}: ` : ''}${esc(k.signature)} · scale ${esc(k.scale)} · ${esc(k.relative)}</span></div>${warn}`;
}
function transposeHtml(piece) {
  const home = homeKey(piece);
  const current = home.mode === 'minor' ? `${home.tonic}m` : home.tonic;
  const opt = (k) => `<option value="${esc(k.id)}"${k.id === current ? ' selected' : ''}>${esc(k.label)}${k.id === current ? ' (now)' : ''}</option>`;
  return `<span class="transpose" title="Make a copy of this piece in another key. The original stays in your library.">Transpose to <select id="pr-transpose" aria-label="Transpose to key">
    <optgroup label="Major">${TARGET_KEYS.filter((k) => k.mode === 'major').map(opt).join('')}</optgroup>
    <optgroup label="Minor">${TARGET_KEYS.filter((k) => k.mode === 'minor').map(opt).join('')}</optgroup></select>
    <button class="small" id="pr-transpose-go">↕ Transpose</button></span>`;
}
function renderKeyInfo(piece) {
  $('pr-keyinfo').innerHTML = keyInfoHtml(piece, { fix: true });
  $('pr-transpose-go').onclick = guard(async () => {
    const to = $('pr-transpose').value;
    const home = homeKey(piece);
    if (to === (home.mode === 'minor' ? `${home.tonic}m` : home.tonic)) { toast(`It is already in ${home.label}. Pick another key.`); return; }
    const res = await api.post(`/pieces/${piece.id}/transpose?save=true`, { to });
    toast(`Transposed from ${res.from} to ${res.to}. Saved as a new piece; the original is still in your library.`);
    location.hash = `#practice/${res.piece.id}`;
  });
  const b = $('pr-keyinfo').querySelector('[data-setkey]');
  if (b) b.onclick = guard(async () => {
    await api.patch(`/pieces/${piece.id}`, { key: b.dataset.setkey });
    toast(`Key signature changed to ${b.dataset.setkey}. The notes are unchanged.`);
    await selectPiece(piece.id);
  });
}

function drawPractice() {
  const { piece, analysis } = state.practice;
  if (!piece) return;
  const status = {};
  if (analysis) for (const n of analysis.notes) status[statusKey(n.bar, n.hand, n.index, n.pitch)] = n.status;
  $('pr-legend').hidden = !analysis;
  state.practice.staff = renderStaff($('pr-staff'), piece, { status, section: currentSection() });
}

// ---------- practising some bars: the "stage" is the piece or section being played right now
function currentSection() {
  const piece = state.practice.piece;
  return piece ? normalizeSection($('pr-from').value, $('pr-to').value, piece.measures.length) : null;
}
// what a run plays: the section as its own piece (bars from 1) plus how far to shift it on the sheet music
const stage = { off: 0, section: null };
function beginStage() {
  const full = state.practice.piece;
  if (!full) throw new ApiClientError('Choose a piece first.', { hint: 'Pick one from the Piece menu.' });
  const section = currentSection();
  Object.assign(stage, { off: section ? section.fromBar - 1 : 0, section });
  return sliceSection(full, section);
}
const stageChord = (c) => (c ? c.src || `${c.bar + stage.off}:${c.beat}` : null);
function stageLight(ids, chord) { state.practice.staff.setActive(new Set([...ids].map((i) => shiftId(i, stage.off))), stageChord(chord)); }
function stagePlayhead(barIdx, beat) { state.practice.staff.setPlayhead(barIdx + stage.off, beat); }
function setSection(from, to) {
  $('pr-from').value = from ?? ''; $('pr-to').value = to ?? '';
  onSectionChange();
}
function onSectionChange() {
  const piece = state.practice.piece;
  if (!piece) return;
  const s = currentSection();
  $('pr-from').value = s ? s.fromBar : ''; $('pr-to').value = s ? s.toBar : '';
  $('pr-section-label').textContent = sectionLabel(s);
  $('pr-allbars').hidden = !s;
  mastery.reset();
  drawPractice();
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
        ${nextPieceHtml()}</div>
      <div class="panel"><strong>Accuracy per bar</strong>
        <div class="barchart" style="margin-bottom:22px">${a.bars.map((b) => `<div data-loopbar="${b.bar}" style=""height:${Math.max(3, ((b.accuracy ?? 0) / maxBar) * 100)}%;${(b.accuracy ?? 0) < 70 ? 'background:#dc2626' : ''}" title="Bar ${b.bar}: ${b.accuracy ?? '-'}%. Click to loop this bar."><small>${b.bar}</small></div>`).join('')}</div>
        <strong>Rhythm figures (weakest first)</strong>
        <table>${a.figures.slice(0, 6).map((f) => `<tr><td>${esc(f.figure)}</td><td>${f.count}×</td><td>${f.score}%</td><td><button class="small" data-fig="${esc(f.figure)}" title="Real pieces that use this rhythm">🎼 Pieces</button></td></tr>`).join('')}</table></div>
    </div>
    ${chordsPlayedHtml(a)}`;
  for (const el of document.querySelectorAll('#pr-feedback [data-loopbar]')) {
    el.onclick = () => { const n = Number(el.dataset.loopbar); setSection(n, n); $('pr-loop').checked = true; toast(`Looping bar ${n}: press Record or Play along.`); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  }
  for (const b of document.querySelectorAll('#pr-feedback [data-next]')) b.onclick = guard(() => makeNextPiece(b.dataset.next, a.recordingId));
}

// ---------- "Chords you played": written vs played keys and inversion for every chord
const VOICING_CLASS = { 'as written': 'ok', 'other inversion': 'inv', 'wrong octave': 'oct', 'extra keys': 'oct', 'wrong keys': 'bad', missed: 'bad' };
function chordsPlayedHtml(a) {
  const v = a.voicing;
  if (!v || !v.chords.length) return '';
  const s = v.summary;
  const keys = (list) => (list.length ? list.join(' ') : '–');
  const shape = (side) => `${side.inversion ? `<b>${esc(side.inversion)}</b><br>` : ''}RH ${esc(keys(side.treble))}${side.bass.length ? ` · LH ${esc(keys(side.bass))}` : ''}`;
  const issues = (c) => [
    ...c.notes.filter((n) => n.result === 'wrong').map((n) => `<span class="chip bad">✗ ${esc(n.playedName)} instead of ${esc(n.writtenName)}</span>`),
    ...c.notes.filter((n) => n.result === 'missed').map((n) => `<span class="chip bad">${n.hand === 'bass' ? 'LH' : 'RH'} ${esc(n.writtenName)} not played</span>`),
    ...c.notes.filter((n) => n.result === 'octave' && !(c.status === 'other inversion' && n.hand === 'treble')).map((n) => `<span class="chip oct">${n.hand === 'bass' ? 'LH' : 'RH'} ${esc(n.writtenName)} → ${esc(n.playedName)} (${esc(n.octave)})</span>`),
    ...c.extra.map((e) => `<span class="chip ${e.inChord ? 'oct' : 'bad'}">extra ${esc(e.playedName)}${e.inChord ? '' : ' (not in chord)'}</span>`),
  ].join(' ');
  const rows = v.chords.map((c) => `<tr class="v-${VOICING_CLASS[c.status] || 'ok'}">
    <td>${c.bar}<span class="meta">·${c.beat + 1}</span></td><td><b>${esc(c.symbol || '–')}</b></td>
    <td>${shape(c.written)}</td><td>${shape(c.played)}</td>
    <td><span class="vstatus">${esc(c.status)}</span> ${issues(c)}</td>
    <td><button class="small" data-loopbar="${c.bar}" title="Practise only bar ${c.bar} until it is mastered">🔁 Bar ${c.bar}</button></td></tr>`).join('');
  return `<div class="panel chords-played"><strong>Chords you played</strong>
    <div class="meta">${s.chords} chords · ${s.asWritten} as written · ${s.otherInversion} in another inversion · ${s.wrongKeys} wrong key${s.wrongKeys === 1 ? '' : 's'} · ${s.wrongOctaveOutsideInversion ?? s.wrongOctave} key${(s.wrongOctaveOutsideInversion ?? s.wrongOctave) === 1 ? '' : 's'} in the wrong octave · ${s.missed} missed</div>
    ${s.inversions && s.inversions.length ? `<div class="inv-summary"><b>Inversions you played:</b> ${s.inversions.map((i) => `<span class="chip ${i.matches ? '' : 'inv'}" title="Written: ${esc(i.written || '–')}"><b>${esc(i.symbol)}</b> ${esc(i.played)} <small>${esc(i.keys.join('-'))}</small>${i.matches ? ' ✓' : ` <small>(written ${esc(i.written || '–')})</small>`}</span>`).join(' ')}
      <div class="meta">⬇ Easier lessons use these shapes so you can succeed; ⬆ Harder lessons move the same chords through the other inversions.</div></div>` : ''}
    <div class="tablewrap"><table><tr><th>Bar·beat</th><th>Chord</th><th>Written</th><th>You played</th><th>Result</th><th></th></tr>${rows}</table></div>
    <div class="meta">Inversion = which chord note is lowest in your right hand (root position, 1st inversion = 3rd lowest, 2nd inversion = 5th lowest). RH right hand, LH left hand.</div></div>`;
}

// ---------- after a take: an easier, same-level or harder piece that drills the same weak spots
function nextChoices() {
  const piece = state.practice.piece;
  return piece ? practiceChoices(piece, Number($('pr-tempo').value) || piece.tempo) : [];
}
function nextPieceHtml() {
  const choices = nextChoices();
  if (!choices.length) return '';
  return `<div class="nextpiece"><div class="meta">Practice next: a new piece on the same chords that drills these weak spots</div>
    <div class="seg" role="group" aria-label="Next practice piece">${choices.map((c) => `<button class="small${c.id === 'same' ? ' primary' : ''}" data-next="${c.id}" title="${esc(c.change)}${c.shapes ? ` · ${esc(c.shapes)}` : ''}">${c.id === 'easier' ? '⬇ ' : c.id === 'harder' ? '⬆ ' : ''}${esc(c.label)}<small>${esc(c.change)}${c.shapes ? ` · ${esc(c.shapes)}` : ''}</small></button>`).join('')}</div></div>`;
}
async function makeNextPiece(id, recordingId) {
  const piece = state.practice.piece;
  const choice = nextChoices().find((c) => c.id === id);
  if (!piece || !choice) throw new ApiClientError('Choose a piece first.', { hint: 'Pick one from the Piece menu.' });
  if (!barChords(piece).length) throw new ApiClientError(`"${piece.title}" has no chord symbols, so a new piece cannot be built on its chords.`, { hint: 'Use the Generate tab and pick a progression instead.' });
  const res = await api.post('/generate', generateBody(piece, choice, recordingId));
  res.piece.title = choiceTitle(piece, choice);
  state.draft = { piece: res.piece, meta: res.meta, source: 'generated', choice };
  // show the same settings in the Generate form, so "Generate" there makes another variation
  $('gen-tempo').value = choice.tempo; $('gen-bars').value = res.piece.measures.length; $('gen-level').value = String(choice.difficulty);
  $('gen-ts').value = piece.timeSignature.join('/');
  location.hash = `#generate/${recordingId}`;
  const shapes = res.meta.voicing && res.meta.voicing.shapes ? Object.entries(res.meta.voicing.shapes).map(([sym, list]) => `${sym}: ${list.join(' / ')}`).join(' · ') : '';
  if (shapes) state.draft.note = `${choice.voicing === 'as-played' ? 'Your chord shapes' : 'Other inversions'} · ${shapes}${res.meta.voicing.bassShift ? ` · left hand ${res.meta.voicing.bassShift > 0 ? 'up' : 'down'} ${Math.abs(res.meta.voicing.bassShift) / 12} octave, as you played it` : ''}`;
  toast(`${choice.label}: ${choice.change}${choice.shapes ? `, ${choice.shapes}` : ''}. Listen, then save it to practice.`);
}

// ---------- keyboard + lighting
const piano = createKeyboard($('piano'), {
  onKeyClick: (m, down) => {
    if (down) { held.add(m); beep(m); input.inject('on', m); } else { held.forEach((k) => input.inject('off', k)); held.clear(); }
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
// A key goes dark a moment before its note ends, like a finger lifting, so a key struck again
// (the same chord on every beat) visibly blinks. In beats: 30% of the note, at most 90 ms.
const releaseGap = (duration, tempo) => Math.min(duration * 0.3, 0.09 * (tempo / 60));
// Light the notes that should sound at beat b, on the sheet music and on the piano.
function lightAt(piece, evs, b, announce) {
  const ids = new Set();
  const pitches = new Map();
  const words = { treble: new Set(), bass: new Set() };
  for (const e of evs) {
    if (b >= e.start - 1e-6 && b < e.end - 1e-6) {
      ids.add(e.id);
      for (const p of e.pitches) words[e.hand].add(p);
      if (b < e.end - releaseGap(e.end - e.start, piece.tempo)) for (const p of e.pitches) pitches.set(p, pitches.has(p) && pitches.get(p) !== e.hand ? 'both' : e.hand);
    }
  }
  const chord = chordAt(piece, b);
  stageLight(ids, chord);
  piano.setGuide(pitches);
  if (announce) {
    const names = (set) => [...set].sort((x, y) => x - y).map(keyName).join(' ');
    const bar = Math.floor(b / barLen(piece)) + 1 + stage.off;
    $('pr-status').textContent = `Bar ${bar}${chord ? ` · chord ${chord.symbol}` : ''}${words.treble.size ? ` · right hand: ${names(words.treble)}` : ''}${words.bass.size ? ` · left hand: ${names(words.bass)}` : ''}`;
  }
}
function clearLights() {
  if (state.practice.staff) state.practice.staff.setActive(new Set(), null);
  piano.setGuide(new Map());
}


// ---------- mastery (shared by Record, Play-along and Listen)
const mastery = new Mastery();
const loopSettings = () => ({ loop: $('pr-loop').checked, target: Number($('pr-master').value), pass: Number($('pr-pass').value), shape: $('pr-shape').value });
const cleanRule = (pass, shape) => `score ≥ ${pass}%, no wrong keys, no missed notes${shape === 'written' ? ', chords as written' : ''}`;
const runDetail = (a, reasons) => (reasons.length ? `score ${a.summary.overall}%; still to fix: ${reasons.join(', ')}` : `score ${a.summary.overall}%, right keys and chords`);
function masteryCard({ clean, detail, rule, note }) {
  const { target } = loopSettings();
  const done = mastery.isMastered(target);
  const last = mastery.history[mastery.history.length - 1];
  return `<div class="panel mastery"><div class="score">${done ? '🎉 Mastered!' : clean ? '✅ Clean run' : '👍 Keep going'}</div>
    <div class="meta">${stage.section ? `<b>${esc(sectionLabel(stage.section))}</b> · ` : ''}Run ${last.run}: ${esc(detail)} · clean runs in a row: <span class="dots">${mastery.dots(target)}</span> (goal ${target}, ${esc(rule)})</div>
    <div class="meta">History: ${mastery.history.map((h) => `run ${h.run}: ${h.clean ? 'clean' : 'not yet'} (${esc(h.label)})`).join(' · ')}</div>
    <p>${done ? 'You played it cleanly ' + target + ' times in a row. Try a harder level or a faster tempo.' : note ? esc(note) : loopSettings().loop ? 'Looping: the next run starts automatically. Press the button again to stop.' : 'Loop is off: press the button for another run, or turn on 🔁 Loop until mastered.'}</p></div>`;
}

// ---------- play along (the music waits for you; any chord inversion counts)
const along = { active: false, steps: [], i: 0, fresh: new Set(), runSlips: 0, runs: 0, streak: 0, history: [], timer: null };

function alongShow(msg) {
  const step = along.steps[along.i];
  const piece = state.practice.piece;
  stagePlayhead(step.bar - 1, step.beat);
  stageLight(step.ids, step.chord);
  piano.setGuide($('pr-guide').checked ? step.pitches : new Map());
  $('pr-status').innerHTML = `<span class="step">Step ${along.i + 1} of ${along.steps.length}</span> ${esc(describeStep(step, piece.key))}${msg ? `<div class="sub">${esc(msg)}</div>` : '<div class="sub">Play the keys and hold them together. Any inversion or octave is fine.</div>'}`;
  $('pr-progress').firstElementChild.style.width = `${(along.i / along.steps.length) * 100}%`;
}

function alongStart(fresh = true) {
  if (recorder.active) throw new ApiClientError('A recording is in progress.', { hint: 'Press Stop first.' });
  if (listening) listening();
  along.steps = buildSteps(beginStage());
  if (!along.steps.length) throw new ApiClientError('This piece has no notes to play along with.', { hint: 'Choose a piece that has notes.' });
  if (fresh) { mastery.reset(); $('pr-feedback').innerHTML = ''; }
  Object.assign(along, { active: true, i: 0, runSlips: 0 });
  along.fresh.clear();
  $('pr-progress').hidden = false;
  $('pr-along').textContent = '■ Stop play-along'; $('pr-along').classList.add('on');
  if (fresh) toast('Play-along: the music waits for you. Any chord inversion counts.');
  alongShow();
}

function alongStop() {
  clearTimeout(along.timer);
  along.active = false;
  $('pr-along').textContent = '🎯 Play along'; $('pr-along').classList.remove('on');
  $('pr-progress').hidden = true;
  piano.setWrong(new Set());
  clearLights();
  if (state.practice.staff) state.practice.staff.clearPlayhead();
  $('pr-status').textContent = '';
}

function alongFinish() {
  const { loop, target } = loopSettings();
  const clean = along.runSlips === 0;
  mastery.finish({ clean, label: clean ? 'no slips' : `${along.runSlips} slip${along.runSlips > 1 ? 's' : ''}` });
  const next = mastery.next({ loop, target });
  $('pr-feedback').innerHTML = masteryCard({ clean, detail: clean ? 'no slips' : `${along.runSlips} slip${along.runSlips > 1 ? 's' : ''} (wrong notes)`, rule: 'no wrong notes' });
  if (next !== 'repeat') { alongStop(); if (next === 'mastered') toast('Mastered! 🎉'); return; }
  $('pr-status').textContent = clean ? 'Clean! Next run starting…' : 'Next run starting…';
  clearLights(); piano.setGuide(new Map());
  along.timer = setTimeout(() => { try { alongStart(false); } catch (e) { showError(e); } }, 1800);
}

input.onNote((e) => {
  if (!along.active || !along.steps[along.i]) return;
  if (e.type === 'on') along.fresh.add(e.note); else along.fresh.delete(e.note);
  const step = along.steps[along.i];
  const res = evaluate(step, [...along.fresh]);
  piano.setWrong(new Set(res.wrong));
  if (e.type === 'on' && res.wrong.includes(e.note)) along.runSlips++;
  if (res.done) {
    along.fresh.clear(); piano.setWrong(new Set());
    along.i++;
    if (along.i >= along.steps.length) alongFinish(); else alongShow('✓ Correct! Next chord…');
  } else if (along.fresh.size) alongShow(describeFeedback(res, step, state.practice.piece.key));
});
$('pr-along').onclick = guard(async () => { if (along.active) alongStop(); else alongStart(true); });

let listening = null;
let listenStopped = false;
function startListen() {
  const piece = { ...beginStage(), tempo: Number($('pr-tempo').value) };
  if (!(piece.tempo >= 20 && piece.tempo <= 300)) throw new ApiClientError('Tempo must be between 20 and 300 BPM.', { hint: 'Change the Tempo box.' });
  const evs = schedule(piece);
  const len = barLen(piece);
  const label = () => { $('pr-listen').textContent = '■ Stop'; };
  label();
  listening = playPiece(piece, {
    metronome: () => $('pr-metro').checked,
    onBeat: (b) => { stagePlayhead(Math.floor(b / len), b % len); lightAt(piece, evs, b, true); },
    onDone: () => {
      listening = null; state.practice.staff.clearPlayhead(); clearLights(); $('pr-status').textContent = '';
      if (loopSettings().loop && !listenStopped) { try { startListen(); return; } catch (e) { showError(e); } }
      $('pr-listen').textContent = '▶ Listen';
    },
  });
}
$('pr-listen').onclick = guard(async () => {
  if (listening) { listenStopped = true; listening(); return; }
  if (recorder.active) throw new ApiClientError('A recording is in progress.', { hint: 'Press Stop first, then Listen.' });
  if (along.active) alongStop();
  listenStopped = false;
  startListen();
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

// ---------- recording: file panel + loop
const copyable = (text) => `<code>${esc(text)}</code> <button class="small" data-copy="${esc(text)}" title="Copy">Copy</button>`;
function recInfoIdle() {
  const dir = state.recordingsDir ? copyable(state.recordingsDir) : 'the app\'s data/recordings folder';
  const p = state.practice.piece;
  $('pr-rec-info').innerHTML = `<div class="recinfo idle">🎙 Each take is saved automatically as a MIDI file named <code>${esc(p ? p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) : 'piece')}-recording-<i>notes</i>-notes-<i>date</i>.mid</code> in ${dir}</div>`;
}
function recInfoRecording(piece) {
  $('pr-rec-info').innerHTML = `<div class="recinfo live"><span class="rec-dot"></span> <b>Recording</b> "${esc(piece.title)}" · <span id="rec-count">0</span> notes so far. The file name is created when you stop.</div>`;
}
function recInfoSaved(rec, piece, a) {
  const f = rec.file;
  $('pr-rec-info').innerHTML = `<div class="recinfo saved"><div class="recinfo-title">✅ Take saved as a MIDI file</div><dl>
    <dt>Piece</dt><dd>${esc(piece.title)}</dd>
    <dt>File name</dt><dd>${copyable(f.name)}</dd>
    <dt>Location</dt><dd>${copyable(f.folder)}</dd>
    <dt>Contents</dt><dd>${f.notes} notes · ${rec.tempo} BPM · ${(f.bytes / 1024).toFixed(1)} KB${a ? ` · score ${a.summary.overall}%` : ''}</dd></dl>
    <a class="btn primary" href="/api/v1/recordings/${esc(rec.id)}/midi" download="${esc(f.name)}">⬇ Download .mid</a>
    <a class="btn" href="#recordings">All recordings</a></div>`;
}
$('pr-rec-info').addEventListener('click', guard(async (e) => {
  const b = e.target.closest('button[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied'); } catch (err) {
    throw new ApiClientError(`Could not copy to the clipboard (${err && err.message ? err.message : err}).`, { hint: 'Select the text and press Ctrl+C instead.' });
  }
}));

let recLoopTimer = null;
// While recording, hide everything but the sheet music, the keyboard, the status line and the
// Stop and Metronome controls, so the music gets the screen.
function focusMode(on) {
  document.body.classList.toggle('focus-mode', on);
  if (on && !$('view-practice').hidden) {
    const header = document.querySelector('header');
    const top = $('pr-status').getBoundingClientRect().top + window.scrollY - (header ? header.getBoundingClientRect().height : 0) - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }
}
function cancelRecLoop(message) {
  focusMode(false);
  clearTimeout(recLoopTimer); recLoopTimer = null;
  $('pr-record').textContent = '● Record'; $('pr-record').classList.remove('on');
  $('pr-status').textContent = message || '';
}

async function startRecording({ continuing = false } = {}) {
  const btn = $('pr-record');
  if (listening) { listenStopped = true; listening(); }
  if (along.active) alongStop();
  const full = state.practice.piece;
  if (!full) throw new ApiClientError('Choose a piece before recording.', { hint: 'Pick one from the Piece menu.' });
  const piece = beginStage();
  const section = stage.section;
  const tempo = Number($('pr-tempo').value);
  const countIn = Number($('pr-count').value);
  if (!(tempo >= 20 && tempo <= 300)) throw new ApiClientError('Tempo must be between 20 and 300 BPM.', { hint: 'Change the Tempo box.' });
  if (!Number.isInteger(countIn) || countIn < 0 || countIn > 8) throw new ApiClientError('Count-in must be a whole number from 0 to 8 beats.', { hint: 'Change the Count-in box.' });
  const len = barLen(piece);
  const recEvs = schedule(piece);
  const pieceBeats = piece.measures.length * len;
  const continuous = $('pr-continuous').checked;
  if (!continuing) { mastery.reset(); $('pr-feedback').innerHTML = ''; }
  state.practice.analysis = null; drawPractice();
  btn.textContent = '■ Stop'; btn.classList.add('on'); focusMode(true);
  recInfoRecording(piece);
  recorder.start({
    tempo, beatsPerBar: piece.timeSignature[0], countInBeats: countIn, totalBeats: continuous ? undefined : pieceBeats, metronome: () => $('pr-metro').checked, // checked live, so switching it off takes effect immediately
    onBeat: (b, counting) => {
      const c = $('rec-count'); if (c) c.textContent = recorder.noteCount();
      const pos = continuous ? loopPosition(b, pieceBeats) : { pass: 0, beat: b };
      $('pr-status').textContent = counting ? `Count-in… ${Math.ceil(-b)}`
        : continuous ? `♾ Looping${section ? ` ${sectionLabel(section).toLowerCase()}` : ''}, time through ${pos.pass + 1}: bar ${Math.floor(pos.beat / len) + 1 + stage.off}. Keep playing; press Stop when you are done.`
        : `Recording${mastery.runs ? ` (run ${mastery.runs + 1})` : ''}: bar ${Math.min(piece.measures.length, Math.floor(b / len) + 1) + stage.off}${!section ? '' : section.fromBar === section.toBar ? ' (just this bar)' : ` of ${sectionLabel(section).toLowerCase()}`}`;
      if (!counting) {
        stagePlayhead(Math.floor(pos.beat / len), pos.beat % len);
        if ($('pr-guide').checked) lightAt(piece, recEvs, pos.beat, false);
      } else clearLights();
    },
    onStop: guard(async ({ events, startedAt, stoppedMs }) => {
      btn.textContent = '● Record'; btn.classList.remove('on'); focusMode(false);
      state.practice.staff.clearPlayhead();
      clearLights();
      if (!events.length) {
        $('pr-status').textContent = ''; recInfoIdle();
        throw new MidiError('No notes were captured.', 'Check that your MIDI keyboard is connected (open the MIDI ⚙ menu in the top corner) or play with the computer keys A S D F G H J K, and that you started playing after the count-in.');
      }
      if (continuous) { await finishLoopTake({ piece: full, section, tempo, startedAt, events, stoppedMs, pieceBeats }); return; }
      $('pr-status').textContent = 'Saving and analyzing…';
      const rec = await api.post('/recordings', { title: `Take ${new Date().toLocaleString()}${section ? ` · ${sectionLabel(section).toLowerCase()}` : ''}`, pieceId: full.id, tempo, startedAt, events, section });
      const a = await api.post(`/recordings/${rec.id}/analyze`, {});
      state.practice.analysis = a;
      $('pr-status').textContent = `Score: ${a.summary.overall}%`;
      drawPractice(); showAnalysis(a);
      recInfoSaved(rec, full, a);
      history.replaceState(null, '', `#practice/${full.id}/recording/${rec.id}`);

      // mastery: a run is clean when timing, keys, notes and chords are all right
      const { loop, target, pass, shape } = loopSettings();
      const { clean, reasons } = recordClean(a, { pass, shape });
      mastery.finish({ clean, label: `${a.summary.overall}%` });
      $('pr-feedback').insertAdjacentHTML('afterbegin', masteryCard({ clean, detail: runDetail(a, reasons), rule: cleanRule(pass, shape) }));
      const next = mastery.next({ loop, target });
      if (next === 'mastered') { toast('Mastered! 🎉'); return; }
      if (next === 'stop') return;
      btn.textContent = '■ Cancel loop'; btn.classList.add('on');
      let n = 3;
      const tick = () => {
        $('pr-status').textContent = `Score ${a.summary.overall}%. Next take in ${n}… (press Cancel loop to stop)`;
        if (n-- <= 0) { recLoopTimer = null; startRecording({ continuing: true }).catch(showError); } else recLoopTimer = setTimeout(tick, 1000);
      };
      tick();
    }),
  });
}

// A continuous take is cut into one take per time through the piece; each is saved and scored.
async function finishLoopTake({ piece, section, tempo, startedAt, events, stoppedMs, pieceBeats }) {
  const beatMs = 60000 / tempo;
  const passMs = pieceBeats * beatMs;
  const all = splitPasses(events, { passMs, beatMs });
  // a last time through that covers less than half the piece would only score as "missed notes"
  const kept = all.filter((p, i) => all.length === 1 || i < all.length - 1 || passCoverage(p.pass, stoppedMs, passMs) >= 0.5);
  const dropped = all.length - kept.length;
  const { pass, shape } = loopSettings();
  const stamp = new Date().toLocaleString();
  const results = [];
  for (const [i, p] of kept.entries()) {
    $('pr-status').textContent = `Saving and analyzing time through ${i + 1} of ${kept.length}…`;
    const rec = await api.post('/recordings', { title: `Take ${stamp}${section ? ` · ${sectionLabel(section).toLowerCase()}` : ''} · loop ${p.pass + 1}`, pieceId: piece.id, tempo, startedAt, events: p.events, section });
    const a = await api.post(`/recordings/${rec.id}/analyze`, {});
    const verdict = recordClean(a, { pass, shape });
    results.push({ p, rec, a, verdict });
    mastery.finish({ clean: verdict.clean, label: `${a.summary.overall}%` });
  }
  const last = results[results.length - 1];
  const best = results.reduce((x, y) => (y.a.summary.overall > x.a.summary.overall ? y : x));
  state.practice.analysis = last.a;
  drawPractice(); showAnalysis(last.a);
  recInfoSaved(last.rec, piece, last.a);
  history.replaceState(null, '', `#practice/${piece.id}/recording/${last.rec.id}`);
  const lastClean = last.verdict.clean;
  const scores = results.map(({ p, a, verdict }) => `<li>Time ${p.pass + 1}: <b>${a.summary.overall}%</b>${verdict.clean ? ' ✅' : ''}</li>`).join('');
  $('pr-feedback').insertAdjacentHTML('afterbegin', `<div class="panel loopsum"><div class="score">♾ ${results.length} time${results.length > 1 ? 's' : ''} through</div>
    <div class="meta">Best ${best.a.summary.overall}% (time ${best.p.pass + 1}) · each one is saved as its own recording. The staff shows the last one.${dropped ? ' The unfinished last time through (less than half the piece) was not saved.' : ''}</div>
    <ol class="loopscores">${scores}</ol></div>`
    + masteryCard({ clean: lastClean, detail: runDetail(last.a, last.verdict.reasons), rule: cleanRule(pass, shape), note: 'Press ● Record to loop again.' }));
  $('pr-status').textContent = `Done: ${results.length} time${results.length > 1 ? 's' : ''} through, best ${best.a.summary.overall}%.`;
  if (mastery.isMastered(loopSettings().target)) toast('Mastered! 🎉');
}

$('pr-record').onclick = guard(async () => {
  if (recorder.active) { recorder.stop(); return; }
  if (recLoopTimer) { cancelRecLoop('Loop cancelled.'); return; }
  await startRecording();
});
api.get('/health').then((h) => { state.recordingsDir = h.recordingsDir; if (!recorder.active) recInfoIdle(); }).catch(() => recInfoIdle());

// ---------- freeplay: riff freely, then build a lesson from the riff
const riffState = { rec: null, about: null, ts: [4, 4], align: 'bar' };
let riffPlayback = null;
const fpTs = () => $('fp-ts').value.split('/').map(Number);

async function showFreeplay(recordingId) {
  if (!state.keyList) state.keyList = (await api.get('/progressions')).keys;
  await loadChallenges();
  if (!recordingId || (riffState.rec && riffState.rec.id === recordingId)) { if (riffState.rec) renderRiff(); return; }
  const rec = await api.get(`/recordings/${recordingId}`);
  $('fp-tempo').value = rec.tempo;
  await readRiffInto(rec, { ts: fpTs(), align: 'bar' });
}

async function readRiffInto(rec, { ts, align, key, challenge = null }) {
  $('fp-status').textContent = challenge ? 'Checking your chords against the challenge…' : 'Finding the key, chords and rhythms…';
  const about = await api.post(`/recordings/${rec.id}/riff`, { timeSignature: ts, align, ...(key && !challenge ? { key } : {}), ...(challenge ? { challenge: { id: challenge.id, key: challenge.key } } : {}) });
  if (about.challenge) saveChallengeResult(about.challenge);
  Object.assign(riffState, { rec, about, ts, align });
  $('fp-status').textContent = '';
  renderRiff();
}

function renderRiff() {
  const { rec, about } = riffState;
  const secs = rec.events.length ? (Math.max(...rec.events.map((e) => e.offMs)) - Math.min(...rec.events.map((e) => e.onMs))) / 1000 : 0;
  const choices = practiceChoices({ tags: [`level-${about.level}`] }, rec.tempo);
  const levelWords = ['', 'steady quarters', 'eighths', 'dotted & syncopated', 'sixteenths & rests'];
  const keys = state.keyList || [about.key];
  $('fp-result').innerHTML = `${about.challenge ? challengeResultHtml(about.challenge) : ''}<div class="panel riff">
    <div class="score">🎸 ${esc(rec.title)}</div>
    <div class="meta">${about.notes} notes · ${secs.toFixed(1)} s · ${about.bars} bar${about.bars === 1 ? '' : 's'} at ${rec.tempo} BPM in ${about.timeSignature.join('/')}</div>
    <dl class="riff-facts">
      <dt>Key</dt><dd><select id="fp-key" title="Detected from your notes; change it if it sounds wrong">${keys.map((k) => `<option${k === about.key ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select> <span class="meta">${esc(keyInfo(about.key, about.chords).name)}${about.mode && about.mode.mode === 'minor' ? `, heard as <b>${esc(about.mode.name)}</b>` : ''} · detected: ${esc(about.key)}</span></dd>
      <dt>Chords</dt><dd class="riff-chords">${about.chords.map((c, i) => `<span class="chip"><small>bar ${i + 1}</small> <b>${esc(c)}</b></span>`).join(' ')}</dd>
      ${riffShapesHtml(about.shapes)}
      <dt>Rhythm</dt><dd>level ${about.level} (${esc(levelWords[about.level])}) · ${about.figures.slice(0, 3).map((f) => `${esc(f.figure)} ×${f.count}`).join(', ')}</dd>
    </dl>
    <div class="actions"><button id="fp-play">▶ Play back</button><a class="btn" href="/api/v1/recordings/${esc(rec.id)}/midi" download>⬇ .mid</a>
      <label class="inline small-label" title="Use this when you did not play to the metronome"><input id="fp-align" type="checkbox"${riffState.align === 'first-note' ? ' checked' : ''}> my first note is beat 1</label></div>
    <h3>Build a lesson from this riff</h3>
    <div class="lesson-options">
      <div><button class="primary" data-riff="notate">🎼 Practise my riff as played</button><div class="meta">Your riff as sheet music with its chords, ready to Listen, Play along and Record.</div></div>
      <div><div class="seg" role="group" aria-label="Lesson level">${choices.map((c) => `<button class="${c.id === 'same' ? 'primary' : ''}" data-riff="lesson" data-level="${c.difficulty}" data-tempo="${c.tempo}" data-voicing="${c.id === 'harder' ? 'other-inversions' : 'as-played'}">${c.id === 'easier' ? '⬇ ' : c.id === 'harder' ? '⬆ ' : ''}${esc(c.label)}<small>${esc(c.change)} · ${c.id === 'harder' ? 'other inversions' : 'your chord shapes'}</small></button>`).join('')}</div>
        <div class="meta">A new exercise on your chords (${esc(about.chords.filter((c, i, a) => i === 0 || c !== a[i - 1]).slice(0, 8).join(' '))}) that reuses your riff's rhythms.</div></div>
    </div></div>`;
  $('fp-play').onclick = guard(() => toggleRiffPlayback());
  $('fp-key').onchange = guard(() => readRiffInto(rec, { ts: riffState.ts, align: riffState.align, key: $('fp-key').value }));
  $('fp-align').onchange = guard(() => readRiffInto(rec, { ts: riffState.ts, align: $('fp-align').checked ? 'first-note' : 'bar', key: $('fp-key').value, challenge: about.challenge ? challenges.active : null }));
  renderActiveChallenge();
  const again = $('fp-result').querySelector('[data-ch-again]');
  if (again) again.onclick = () => { startChallenge(again.dataset.chAgain); };
  for (const b of document.querySelectorAll('#fp-result [data-riff]')) b.onclick = guard(() => buildRiffLesson(b.dataset.riff, Number(b.dataset.level), Number(b.dataset.tempo), b.dataset.voicing));
}

async function buildRiffLesson(mode, level, tempo, voicing = 'as-played') {
  const { rec, ts, align } = riffState;
  const body = { mode, timeSignature: ts, align, key: $('fp-key').value };
  if (mode === 'lesson') Object.assign(body, { difficulty: level, tempo, voicing });
  const res = await api.post(`/recordings/${rec.id}/riff`, body);
  const chordList = res.riff.chords.filter((c, i, a) => i === 0 || c !== a[i - 1]).slice(0, 8).join(' ');
  const note = mode === 'notate'
    ? `Your riff as played (rounded to eighth notes) · key ${res.riff.key} · chords ${chordList}`
    : `Lesson from your riff · key ${res.riff.key} · chords ${chordList} · level ${res.meta.difficulty}, ${res.piece.tempo} BPM${res.meta.riffRhythms.length ? ` · your rhythms: ${res.meta.riffRhythms.join(', ')}` : ''}${res.meta.voicing && res.meta.voicing.shapes ? ` · ${voicing === 'other-inversions' ? 'other inversions' : 'your chord shapes'}: ${Object.entries(res.meta.voicing.shapes).map(([sym, l]) => `${sym} ${l.join(' / ')}${res.meta.voicing.bass && res.meta.voicing.bass[sym] ? `, LH ${res.meta.voicing.bass[sym]}` : ''}`).join(' · ')}` : ''}`;
  state.draft = { piece: res.piece, meta: res.meta || null, source: mode === 'notate' ? 'riff-notated' : 'riff', note };
  location.hash = '#generate';
  toast(mode === 'notate' ? 'Your riff as sheet music: Listen, then save it to practise.' : 'Lesson ready: Listen, then save it to practise.');
}

function toggleRiffPlayback() {
  if (riffPlayback) { riffPlayback(); return; }
  const evs = riffState.rec.events;
  if (!evs.length) return;
  const c = audioCtx();
  const bus = c.createGain(); bus.connect(c.destination);
  const first = Math.min(...evs.map((e) => e.onMs));
  const t0 = c.currentTime + 0.1;
  for (const e of evs) tone(c, t0 + (e.onMs - first) / 1000, e.note, (e.offMs - e.onMs) / 1000, 0.12, bus);
  const endMs = Math.max(...evs.map((e) => e.offMs)) - first;
  const startPerf = performance.now() + 100;
  const timer = setInterval(() => {
    const t = c.state === 'running' ? (c.currentTime - outputDelay(c) - t0) * 1000 : performance.now() - startPerf; // as heard
    if (t > endMs + 200) { stop(); return; }
    piano.setGuide(new Map(evs.filter((e) => e.onMs - first <= t && e.offMs - first - Math.min(90, (e.offMs - e.onMs) * 0.3) > t).map((e) => [e.note, e.note < 60 ? 'bass' : 'treble'])));
  }, 15);
  const stop = () => {
    clearInterval(timer); bus.gain.value = 0; bus.disconnect(); piano.setGuide(new Map()); riffPlayback = null;
    if ($('fp-play')) $('fp-play').textContent = '▶ Play back';
  };
  riffPlayback = stop;
  $('fp-play').textContent = '■ Stop';
}

$('fp-record').onclick = guard(async () => {
  const btn = $('fp-record');
  if (recorder.active) { recorder.stop(); return; }
  if (riffPlayback) riffPlayback();
  const tempo = Number($('fp-tempo').value);
  const countIn = Number($('fp-count').value);
  const ts = fpTs();
  if (!(tempo >= 20 && tempo <= 300)) throw new ApiClientError('Tempo must be between 20 and 300 BPM.', { hint: 'Change the Tempo box.' });
  if (!Number.isInteger(countIn) || countIn < 0 || countIn > 8) throw new ApiClientError('Count-in must be a whole number from 0 to 8 beats.', { hint: 'Change the Count-in box.' });
  const metro = $('fp-metro').checked;
  const len = (ts[0] * 4) / ts[1];
  btn.textContent = '■ Stop'; btn.classList.add('on'); focusMode(true);
  const started = performance.now();
  recorder.start({
    tempo, beatsPerBar: ts[0], countInBeats: countIn, totalBeats: undefined, metronome: () => $('fp-metro').checked,
    onBeat: (b, counting) => {
      const t = Math.max(0, (performance.now() - started) / 1000 - (countIn * 60) / tempo);
      const ch = challenges.active;
      const barNo = Math.floor(Math.max(0, b) / len);
      const target = ch ? ` · 🎯 play <b>${esc(ch.chords[barNo % ch.chords.length])}</b> <span class="meta">(next ${esc(ch.chords[(barNo + 1) % ch.chords.length])})</span>` : '';
      $('fp-status').innerHTML = counting ? `Count-in… ${Math.ceil(-b)}${ch ? ` · first chord: <b>${esc(ch.chords[0])}</b>` : ''}` : `🎸 Recording · bar ${barNo + 1}${target} · ${recorder.noteCount()} notes · ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}. Press Stop when you are done.`;
    },
    onStop: guard(async ({ events, startedAt }) => {
      btn.textContent = '● Record riff'; btn.classList.remove('on'); focusMode(false);
      if (!events.length) {
        $('fp-status').textContent = '';
        throw new MidiError('No notes were captured.', 'Check that your MIDI keyboard is connected (open the MIDI ⚙ menu in the top corner) or play with the computer keys A S D F G H J K.');
      }
      $('fp-status').textContent = 'Saving your riff…';
      const rec = await api.post('/recordings', { title: `Riff ${new Date().toLocaleString()}`, pieceId: null, tempo, startedAt, events });
      history.replaceState(null, '', `#freeplay/${rec.id}`);
      await readRiffInto(rec, { ts, align: metro ? 'bar' : 'first-note', challenge: challenges.active });
      toast(challenges.active ? 'Riff saved and checked against the challenge.' : 'Riff saved. Build a lesson from it below.');
    }),
  });
});

// ---------- freeplay challenges: common progressions to riff on
const challenges = { list: [], active: null, key: localStorage.getItem('fp-ch-key') || 'C' };
const bestKey = (id, key) => `${id}@${key}`;
const loadBest = () => { try { return JSON.parse(localStorage.getItem('fp-ch-best') || '{}'); } catch { return {}; } };
function saveChallengeResult(r) {
  const best = loadBest();
  const k = bestKey(r.id, r.key);
  const prev = best[k];
  const score = r.passed ? 1 : r.matched / Math.max(1, Math.max(r.total, r.expected.length));
  if (!prev || score > prev.score) best[k] = { score, passed: r.passed, matched: r.matched, total: r.total, at: new Date().toISOString() };
  localStorage.setItem('fp-ch-best', JSON.stringify(best));
  renderChallengeCards();
}
async function loadChallenges() {
  if (!$('fp-ch-key').options.length) {
    $('fp-ch-key').innerHTML = (state.keyList || ['C']).map((k) => `<option${k === challenges.key ? ' selected' : ''}>${esc(k)}</option>`).join('');
    $('fp-ch-key').onchange = guard(() => setChallengeKey($('fp-ch-key').value));
  }
  challenges.list = (await api.get(`/challenges?key=${encodeURIComponent(challenges.key)}`)).items;
  renderChallengeCards();
}
// change the key of all challenges, keeping the one being tried
async function setChallengeKey(key) {
  challenges.key = key;
  localStorage.setItem('fp-ch-key', key);
  $('fp-ch-key').value = key;
  const activeId = challenges.active && challenges.active.id;
  await loadChallenges();
  challenges.active = activeId ? challenges.list.find((c) => c.id === activeId) || null : null;
  renderActiveChallenge(); renderChallengeCards();
}
function renderChallengeCards() {
  const best = loadBest();
  $('fp-cards').innerHTML = challenges.list.map((c) => {
    const b = best[bestKey(c.id, c.key)];
    const result = b ? (b.passed ? '<span class="ch-done">✓ Passed</span>' : `<span class="meta">best ${b.matched}/${Math.max(b.total, c.chords.length)} bars</span>`) : '';
    return `<div class="card ch-card${challenges.active && challenges.active.id === c.id ? ' active' : ''}${b && b.passed ? ' passed' : ''}">
      <div class="ch-head"><strong>${esc(c.name)}</strong><span class="stars" title="Difficulty ${c.level} of 4">${'★'.repeat(c.level)}${'☆'.repeat(4 - c.level)}</span></div>
      <div class="ch-chords">${c.chords.map((x) => `<span class="chip"><b>${esc(x)}</b></span>`).join('<span class="arrow">→</span>')}</div>
      <div class="meta">${esc(c.why)}</div>
      <div class="meta">💡 ${esc(c.tip)}</div>
      <div class="actions"><button class="small primary" data-ch="${esc(c.id)}">🎯 Try it</button> ${result}</div></div>`;
  }).join('');
  for (const btn of $('fp-cards').querySelectorAll('[data-ch]')) btn.onclick = () => startChallenge(btn.dataset.ch);
}
function startChallenge(id) {
  challenges.active = challenges.list.find((c) => c.id === id) || null;
  if (challenges.active && !$('fp-metro').checked) $('fp-metro').checked = true; // bars line up with the click
  renderActiveChallenge(); renderChallengeCards();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function renderActiveChallenge() {
  const c = challenges.active;
  $('fp-challenge-active').innerHTML = c ? `<div class="panel ch-active"><div>🎯 <b>Challenge: ${esc(c.name)}</b> in <select id="fp-ch-banner-key" aria-label="Challenge key">${(state.keyList || [c.key]).map((k) => `<option${k === c.key ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select>. Play ${c.chords.map((x) => `<b>${esc(x)}</b>`).join(' → ')}, one chord per bar, starting on the first beat after the count-in. Repeat it as often as you like.</div>
    <div class="meta">💡 ${esc(c.tip)} Then press <b>● Record riff</b>.</div><div class="actions">${riffState && riffState.rec ? `<button class="small" id="fp-ch-check" title="Score the riff shown below against this challenge and key">✓ Check the riff below against it</button>` : ''}<button class="small" id="fp-ch-leave">✕ Leave challenge</button></div></div>` : '';
  if (c) {
    $('fp-ch-leave').onclick = () => { challenges.active = null; renderActiveChallenge(); renderChallengeCards(); };
    $('fp-ch-banner-key').onchange = guard(() => setChallengeKey($('fp-ch-banner-key').value));
    if ($('fp-ch-check')) $('fp-ch-check').onclick = guard(() => readRiffInto(riffState.rec, { ts: riffState.ts, align: riffState.align, challenge: challenges.active }));
  }
}
const INV_SHORT = { 'root position': 'root', '1st inversion': '1st inv', '2nd inversion': '2nd inv', '3rd inversion': '3rd inv' };
// one bar's voicing in words: right-hand keys with the inversion, left-hand keys
function voicingText(v, { short = false } = {}) {
  if (!v) return '';
  const rh = v.trebleNames.length ? `RH ${v.trebleNames.join(' ')}${v.inversion ? ` (${short ? INV_SHORT[v.inversion] : v.inversion})` : ''}` : '';
  const lh = v.bassNames.length ? `LH ${v.bassNames.join(' ')}${v.bassRole && v.bassRole !== 'root' ? ` (${v.bassRole} in bass)` : ''}` : '';
  return [rh, lh].filter(Boolean).join(' · ');
}
function challengeResultHtml(r) {
  const per = r.expected.length;
  const rows = [];
  for (let i = 0; i < r.bars.length; i += per) rows.push(r.bars.slice(i, i + per));
  const cell = (b) => `<td class="${b.ok ? 'good' : 'bad'}" title="Bar ${b.bar}: expected ${esc(b.expected)}, heard ${esc(b.heard || 'nothing')}${b.voicing ? ` · ${esc(voicingText(b.voicing))}${b.voicing.other.length ? ` · other keys ${esc(b.voicing.other.join(' '))}` : ''}` : ''}">
    <div><small>bar ${b.bar}</small> <b>${esc(b.heard || '–')}</b>${b.ok ? ' ✓' : ` <small>→ ${esc(b.expected)}</small>`}</div>
    ${b.voicing && b.voicing.trebleNames.length ? `<div class="v-rh">${esc(b.voicing.trebleNames.join(' '))}${b.voicing.inversion ? ` <span class="inv-tag">${esc(INV_SHORT[b.voicing.inversion])}</span>` : ''}</div>` : ''}
    ${b.voicing && b.voicing.bassNames.length ? `<div class="v-lh">LH ${esc(b.voicing.bassNames.join(' '))}${b.voicing.bassRole && b.voicing.bassRole !== 'root' ? ` <span class="inv-tag">${esc(b.voicing.bassRole)} in bass</span>` : ''}</div>` : ''}</td>`;
  return `<div class="panel ch-result ${r.passed ? 'ok' : ''}"><div class="score">${r.passed ? '🏆 Challenge passed!' : '🎯 Not yet'}</div>
    <div>${esc(r.message)}</div>
    <div class="tablewrap"><table class="ch-grid"><tr><th></th>${r.expected.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>
      ${rows.map((row, i) => `<tr><th class="meta">${i + 1}×</th>${row.map(cell).join('')}${'<td></td>'.repeat(per - row.length)}</tr>`).join('')}</table></div>
    <div class="meta">Each cell: the chord heard, the right-hand keys with their inversion (root, 1st inv, 2nd inv) and octave, and the left-hand keys. Hover for details.</div>
    <div class="actions"><button class="small primary" data-ch-again="${esc(r.id)}">↻ Try again</button></div></div>`;
}
// every chord shape used in a riff, grouped by chord
function riffShapesHtml(shapes) {
  if (!shapes || !shapes.length) return '';
  const by = new Map();
  for (const sh of shapes) { if (!by.has(sh.symbol)) by.set(sh.symbol, []); by.get(sh.symbol).push(sh); }
  const line = (sh) => `${sh.trebleNames.length ? `RH <b>${esc(sh.trebleNames.join('-'))}</b>${sh.inversion ? ` <span class="inv-tag">${esc(sh.inversion)}</span>` : ''}` : ''}${sh.bassNames.length ? ` · LH <b>${esc(sh.bassNames.join('-'))}</b>${sh.bassRole && sh.bassRole !== 'root' ? ` (${esc(sh.bassRole)} in bass)` : ''}` : ''} <span class="meta">${sh.bars.length} bar${sh.bars.length === 1 ? '' : 's'}</span>`;
  return `<dt>Chord shapes</dt><dd><table class="shape-table">${[...by].map(([sym, list]) => `<tr><th>${esc(sym)}</th><td>${line(list[0])}${list.length > 1 ? `<details><summary class="meta">${list.length - 1} other shape${list.length === 2 ? '' : 's'} (octaves / inversions)</summary>${list.slice(1).map((x) => `<div>${line(x)}</div>`).join('')}</details>` : ''}</td></tr>`).join('')}</table>
    <div class="meta">Your most used shape first. ⬇ Easier and Same level lessons use it, with your left-hand octave; ⬆ Harder uses the inversions you did not play.</div></dd>`;
}

// ---------- recordings
async function showRecordings() {
  const [recs, pieces] = await Promise.all([api.get('/recordings?limit=200'), api.get('/pieces?limit=200')]);
  const byId = Object.fromEntries(pieces.items.map((p) => [p.id, p]));
  if (!recs.items.length) { $('rec-list').innerHTML = '<div class="empty">No recordings yet. Record a take in Practice.</div>'; return; }
  $('rec-list').innerHTML = `<table><tr><th>Take</th><th>Piece</th><th>Tempo</th><th>Notes</th><th>Actions</th></tr>${recs.items.map((r) => `
    <tr data-id="${r.id}"><td>${esc(r.title)}<div class="meta">${new Date(r.createdAt).toLocaleString()}</div>${r.file ? `<div class="meta mono" title="${esc(r.file.path)}">${esc(r.file.name)}</div>` : ''}</td>
    <td>${r.pieceId && byId[r.pieceId] ? esc(byId[r.pieceId].title) : '<span class="meta">none</span>'}</td><td>${r.tempo}</td><td>${r.events.length}</td>
    <td class="actions"><button class="small primary" data-act="view">View / analyze</button><a class="btn small" href="/api/v1/recordings/${esc(r.id)}/midi" download title="Download as a .mid file">⬇ .mid</a>${r.pieceId ? '' : '<button class="small" data-act="riff" title="Find its key and chords and build a lesson from it">🎸 Riff lesson</button>'}<button class="small" data-act="notate">Notate</button><button class="small" data-act="gen">Generate from this</button><button class="small" data-act="rename">Rename</button><button class="small danger" data-act="del">Delete</button></td></tr>`).join('')}</table>`;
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
  if (act === 'riff') location.hash = `#freeplay/${id}`;
  if (act === 'rename') {
    const title = prompt('New name for this take:', rec.title);
    if (title) { await api.patch(`/recordings/${id}`, { title }); await showRecordings(); }
  }
  if (act === 'del') {
    if (!confirm(`Delete "${rec.title}"? This cannot be undone.`)) return;
    await api.del(`/recordings/${id}`); toast('Recording deleted'); await showRecordings();
  }
}));

// ---------- real pieces for a rhythm (curated from web search, with a web-search link)
async function showRepertoire(params) {
  const r = await api.get(`/repertoire?${new URLSearchParams(params)}`);
  const safe = (u) => (/^https:\/\//.test(u) ? u : '#');
  $('rep-body').innerHTML = `<h2>🎼 ${esc(r.label)}</h2><p class="hint">${esc(r.note)}</p>` + r.items.map((p) => `
    <div class="card" style="margin-bottom:8px"><h3>${esc(p.title)} <span class="meta">· ${esc(p.composer)}${p.timeSignature ? ` · ${esc(p.timeSignature)}` : ''}${p.level ? ` · ${esc(p.level)}` : ''}</span></h3>
    <div>${esc(p.why)}</div><div class="meta">Source: ${p.sources.map((x) => `<a href="${safe(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.label)}</a>`).join(' · ')}</div></div>`).join('')
    + `<p><a href="${safe(r.searchUrl)}" target="_blank" rel="noopener noreferrer">🔎 Search the web for more pieces with this rhythm</a></p>`;
  $('rep-dialog').showModal();
}
$('rep-close').onclick = () => $('rep-dialog').close();
$('rep-go').onclick = guard(() => showRepertoire({ family: $('rep-family').value }));
$('pr-feedback').addEventListener('click', guard(async (e) => {
  const b = e.target.closest('button[data-fig]');
  if (b) await showRepertoire({ figure: b.dataset.fig });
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
    <div class="meta">${state.draft.note ? esc(state.draft.note) : source === 'generated' ? `Seed ${meta.seed}` + (meta.weakFiguresTargeted.length ? ` · drills: ${meta.weakFiguresTargeted.map(esc).join(', ')}` : '') : 'Notated from your recording (quantized to eighth notes; chords not detected)'}</div></div>
    <div class="actions">${String(source).startsWith('riff') && riffState.rec ? `<a class="btn" href="#freeplay/${esc(riffState.rec.id)}">← Back to my riff</a>` : ''}<button id="dr-listen">▶ Listen</button><button class="primary" id="dr-save">Save to library &amp; practice</button></div></div>
    ${keyInfoHtml(piece)}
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

// bar range: changing it re-shades the sheet music and starts the mastery count again
for (const id of ['pr-from', 'pr-to']) $(id).addEventListener('change', () => { if (recorder.active || along.active || listening) toast('The new bars apply from the next run.'); onSectionChange(); });
$('pr-allbars').onclick = () => setSection('', '');
$('pr-shape').addEventListener('change', () => mastery.reset());

// flipping the metronome checkbox mutes/unmutes every running click at once
$('pr-metro').addEventListener('change', () => Metronome.refreshAll());

// keep the page padding equal to the keyboard dock's real height (it changes with window size)
{
  const dock = $('keyboard-dock');
  const sync = () => document.documentElement.style.setProperty('--dock-h', `${dock.offsetHeight || 0}px`);
  if (typeof ResizeObserver === 'function') new ResizeObserver(sync).observe(dock);
  window.addEventListener('resize', sync); sync();
}

// ---------- start
window.addEventListener('unhandledrejection', (e) => showError(e.reason));
route();
