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
{ "error": { "code": "validation_failed", "message": "…", "hint": "…", "details": [{ "field": "tempo", "problem": "…" }],
             "requestId": "e41a1eb8", "request": "POST /api/v1/pieces" } }
```
`requestId` is also sent as the `X-Request-Id` header on **every** response. Search the server console for `[<requestId>]` to find the log line. For `500 internal_error` the log holds the full stack trace, and the response `details` give the exception (`cause`) and the source line (`location`). Messages always show the value that was sent (`got "zero"`, `(missing)`), never `undefined` or `[object Object]`.
| Status | Meaning (codes) |
|---|---|
| 400 | Malformed input: `validation_failed`, `invalid_json`, `invalid_body` (body is not a JSON object), `body_required`, `invalid_id`, `invalid_query`, `invalid_bar`, `invalid_chord`, `invalid_generate_params`, `bad_path`, `bad_url`, `missing_rhythm`, `unknown_family` |
| 403 | `forbidden` (path outside the public folder) |
| 404 | `piece_not_found`, `recording_not_found`, `analysis_not_found`, `bar_not_found`, `route_not_found`, `unknown_api_version`, `file_not_found` |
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
GET    /recordings/:id/midi     download the take as a Standard MIDI file
POST   /recordings/:id/analyze  body {"pieceId"?} → analysis (stored)
GET    /recordings/:id/analysis last analysis
POST   /recordings/:id/to-piece[?save=true]  body {"timeSignature"?,"key"?,"title"?} → notated piece
POST   /recordings/:id/riff[?save=true]      body {"mode"?,"timeSignature"?,"key"?,"align"?,"difficulty"?,"tempo"?,"bars"?,"seed"?} → freeplay riff
```
Recording:
```json
{ "title": "Take 1", "pieceId": "p_1a2b3c4d", "tempo": 80,
  "events": [{ "note": 64, "velocity": 90, "onMs": 12.5, "offMs": 480 }] }
```
Saving a take also writes a MIDI file and returns where it went:
```json
"file": { "name": "lesson-1-recording-18-notes-2026-12-19T16-47-12-404Z.mid", "folder": "…/data/recordings", "path": "…/data/recordings/lesson-1-….mid",
          "bytes": 412, "notes": 18, "piece": { "id": "p_1a2b3c4d", "title": "Lesson 1" } }
```
The name is `<piece-title>-recording-<notes>-notes-<ISO date>.mid` (colons and dots in the date become `-` so it is valid on Windows). Editing a take renames its file; deleting a take deletes it; `GET …/midi` re-creates it if it was removed from disk. `GET /health` reports `recordingsDir`.

`onMs`/`offMs` are measured from the first beat of bar 1 (after any count-in) and `tempo` is the BPM you played at. Editing a recording discards its stored analysis.

**Takes of a few bars:** add `"section": { "fromBar": 3, "toBar": 4 }` (1-based, inclusive). Then `onMs` is measured from the first beat of `fromBar`, the take is analysed against just those bars, and every bar number in the analysis is still the full piece's (bar 3 is reported as 3). A section past the piece's last bar is rejected at analysis with `422 section_outside_piece`.

### Freeplay riffs
`POST /recordings/:id/riff` reads a free take (one with no piece). `mode`:
- `read` (default): `{ key, timeSignature, bars, chords: ["C","G","Am","F"] (one per bar), level (1-4), figures: [{figure, count}], notes }`. The key is detected among the supported keys unless you pass `key`; each bar's chord is the major or minor triad that best explains how long each note sounds, with the lowest note as a hint for the root.
- `notate`: `{ piece, riff, saved }`: the riff as sheet music (eighth-note grid) with chord symbols where the chord changes, tagged `from-riff`.
- `lesson`: `{ piece, meta, riff, saved }`: a generated piece on the riff's chords and key at `difficulty` (default: the riff's own level), `tempo` (default: the riff's) and `bars` (default: the riff's length, 4 to 16), favouring the riff's rhythm figures (`meta.riffRhythms`).

`align`: `bar` (default) keeps the riff's position in the bar, for riffs played to the metronome; `first-note` makes the first note beat 1 of bar 1. Leading silence is dropped either way. `?save=true` also stores the piece in the library (201). An empty riff gives `422 recording_empty`.

### Analysis
`summary` (overall %, good/ok/off/missed/wrong/extra counts, average timing error, `tendency`: rushing | dragging | steady), `notes` (per note status and deviation in beats/ms), `bars` (accuracy per bar), `chords` (score per chord), `figures` (rhythm figures such as `eighth off-beat`, weakest first) and plain-English `feedback`. Takes of a few bars also return `section`.

`voicing` ("Chords you played") compares written and played keys at every moment a chord (or a note) starts:
```json
"voicing": {
  "summary": { "chords": 12, "asWritten": 3, "otherInversion": 8, "wrongKeys": 0, "wrongOctave": 15,
               "wrongOctaveOutsideInversion": 7, "missed": 0, "extra": 0 },
  "chords": [{ "bar": 1, "beat": 0, "symbol": "C", "status": "other inversion",
    "written": { "treble": ["E4","G4","C5"], "bass": ["C3"], "inversion": "1st inversion" },
    "played":  { "treble": ["C4","E4","G4"], "bass": ["C3"], "inversion": "root position" },
    "notes": [{ "hand": "treble", "written": 72, "writtenName": "C5", "played": 60, "playedName": "C4", "result": "octave", "octave": "an octave lower" }],
    "extra": [] }]
}
```
`status` per chord: `as written` | `other inversion` | `wrong octave` | `extra keys` | `wrong keys` | `missed`. Each note's `result`: `exact` | `octave` (right note name, other key) | `wrong` (other note name) | `missed`. `inversion` is decided by the lowest right-hand chord note (root position, 1st, 2nd, 3rd inversion) and is `null` for single notes or keys outside the chord. `wrongOctaveOutsideInversion` leaves out right-hand keys that moved only because a different inversion was played.
**Any inversion counts.** Notes that belong to the chord written at that position match by note name, so any inversion, spacing or octave of the chord (in either hand) is correct. Notes that are not chord tones (melody notes) must still be the exact key. A note is *good* within 0.1 beat, *ok* within 0.25, *off* within 0.5; a different note played near its time is *wrong*.

## Generate
```
POST /generate[?save=true]
{ "progression": "pop" | ["I","vi","IV","V"] | ["C","Am","F","G7"],
  "key": "C", "timeSignature": [4,4], "tempo": 80, "bars": 8,
  "difficulty": 1-4, "seed": 42, "basedOnRecordingId": "r_…" }
→ { "piece": {…}, "meta": { "seed", "difficulty", "weakFiguresTargeted" }, "saved": false }
```
Every field is optional. Levels: 1 steady quarters/halves, 2 eighths, 3 dotted + syncopation + rests, 4 sixteenths and off-beat rests. With `basedOnRecordingId` the rhythms that recording played worst are chosen more often. The same `seed` and parameters give the same piece.

```
GET /repertoire?family=syncopation|dotted|waltz|steady|eighths|sixteenths   (or ?figure=eighth off-beat, &timeSignature=3/4)
```
Real pieces that illustrate a rhythm, each with the source page that named it, plus a `searchUrl` (generic music words only) for more. These are suggestions from web search results: check the score of your edition.

`GET /progressions` → preset ids (`pop`, `fifties`, `classic`, `sad-pop`, `ii-V-I`, `blues`) and supported keys. `GET /health` → status and counts.

## Opening an exact piece or take in the UI
`/#practice/<pieceId>` opens a piece; `/#practice/<pieceId>/recording/<recordingId>` shows a take's analysis on the sheet music; `/#generate/<recordingId>` pre-selects weak-spot targeting.
