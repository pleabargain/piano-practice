# Piano Practice API (v1)

Base URL: `http://localhost:3000/api/v1`. JSON in, JSON out (`Content-Type: application/json`).
`GET /api/v1` lists all endpoints. Lists are `{items,total,limit,offset}` (`?limit=1..200&offset=`).

## Conventions
- **Time**: durations and positions are in quarter-note beats. Bar length = `numerator*4/denominator` (4/4 = 4, 3/4 = 3).
- **Pitches**: MIDI numbers (60 = middle C). Treble staff ≈ 60 and up, bass below.
- **Rests**: an event with `"pitches": []`.
- Allowed durations: `0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4`.
- Every staff of every bar must be filled exactly, with contiguous events.

### Errors
Every error has the same shape and a human-readable message:
```json
{ "error": { "code": "validation_failed", "message": "…", "hint": "…", "details": [{ "field": "tempo", "problem": "…" }] } }
```
| Status | Meaning (codes) |
|---|---|
| 400 | Malformed input: `validation_failed`, `invalid_json`, `body_required`, `invalid_query`, `invalid_bar`, `invalid_chord`, `invalid_generate_params` |
| 404 | `piece_not_found`, `recording_not_found`, `analysis_not_found`, `bar_not_found`, `route_not_found`, `file_not_found` |
| 405 | `method_not_allowed` (with `Allow` header) |
| 409 | `piece_in_use` (recordings reference it; `?force=true` detaches them) |
| 413 | `body_too_large` (limit 5 MB) |
| 415 | `unsupported_media_type` |
| 422 | Well-formed but inconsistent: `unprocessable` (bars that don't add up), `unknown_piece`, `no_piece_to_compare`, `recording_empty` |
| 500 | `internal_error`, `storage_failed` |

## Pieces
```
GET    /pieces?q=&tag=          list / search
POST   /pieces                  create (201)
GET    /pieces/:id              fetch one exact piece
PUT    /pieces/:id              replace
PATCH  /pieces/:id              change some top-level fields
DELETE /pieces/:id[?force=true] delete (204)
GET    /pieces/:id/measures/:n  one exact bar (1-based) with its chords
GET    /pieces/:id/chords       chord symbols
```
Piece:
```json
{ "title": "My piece", "key": "C", "timeSignature": [4,4], "tempo": 80,
  "chords": [{ "bar": 1, "beat": 0, "symbol": "C" }],
  "measures": [{ "treble": [{ "beat": 0, "duration": 4, "pitches": [64,67,72] }],
                 "bass":   [{ "beat": 0, "duration": 4, "pitches": [48] }] }],
  "tags": [] }
```
Keys: C G D A E F Bb Eb Ab. Time signatures: 4/4, 3/4, 2/4.
Chord symbols: `C`, `F#`, `Bbm`, `G7`, `Dm7`, `Cmaj7`, `Bdim`.

## Recordings
```
GET    /recordings?pieceId=     list
POST   /recordings              create (201)
GET|PUT|PATCH|DELETE /recordings/:id
POST   /recordings/:id/analyze  body {"pieceId"?} → analysis (stored)
GET    /recordings/:id/analysis last analysis
POST   /recordings/:id/to-piece[?save=true]  body {"timeSignature"?,"key"?,"title"?} → notated piece
```
Recording:
```json
{ "title": "Take 1", "pieceId": "p_1a2b3c4d", "tempo": 80,
  "events": [{ "note": 64, "velocity": 90, "onMs": 12.5, "offMs": 480 }] }
```
`onMs`/`offMs` are measured from the first beat of bar 1 (after any count-in) and `tempo` is the BPM you played at. Editing a recording discards its stored analysis.

### Analysis
`summary` (overall %, good/ok/off/missed/wrong/extra counts, average timing error, `tendency`: rushing | dragging | steady), `notes` (per note status and deviation in beats/ms), `bars` (accuracy per bar), `chords` (score per chord), `figures` (rhythm figures such as `eighth off-beat`, weakest first) and plain-English `feedback`.
A note is *good* within 0.1 beat, *ok* within 0.25, *off* within 0.5; a different note played near its time is *wrong*.

## Generate
```
POST /generate[?save=true]
{ "progression": "pop" | ["I","vi","IV","V"] | ["C","Am","F","G7"],
  "key": "C", "timeSignature": [4,4], "tempo": 80, "bars": 8,
  "difficulty": 1-4, "seed": 42, "basedOnRecordingId": "r_…" }
→ { "piece": {…}, "meta": { "seed", "difficulty", "weakFiguresTargeted" }, "saved": false }
```
Every field is optional. Levels: 1 steady quarters/halves, 2 eighths, 3 dotted + syncopation + rests, 4 sixteenths and off-beat rests. With `basedOnRecordingId` the rhythms that recording played worst are chosen more often. The same `seed` and parameters give the same piece.

`GET /progressions` → preset ids (`pop`, `fifties`, `classic`, `sad-pop`, `ii-V-I`, `blues`) and supported keys. `GET /health` → status and counts.

## Opening an exact piece or take in the UI
`/#practice/<pieceId>` opens a piece; `/#practice/<pieceId>/recording/<recordingId>` shows a take's analysis on the sheet music; `/#generate/<recordingId>` pre-selects weak-spot targeting.
