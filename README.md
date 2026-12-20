# Piano Practice

**Public repository: https://github.com/pleabargain/piano-practice**

Practice rhythms around chord progressions. Play along to simple grand-staff sheet music (treble and bass clef) with a full 88-key piano on screen, record your MIDI playing, get note-by-note timing feedback, and generate new practice pieces that drill the rhythms you miss most.

- Zero dependencies: Node 20+ and a browser (Chrome or Edge for MIDI).
- Plain HTML/JS UI, an in-house SVG sheet-music renderer, a REST API with JSON-file storage.

## Run
```
git clone https://github.com/pleabargain/piano-practice.git
cd piano-practice
npm start          # http://localhost:3000   (PORT=3001 npm start to change; DATA_DIR=… to move storage)
npm test           # 70+ tests: API, validation, error contract, analysis, play-along, MIDI files, MIDI detection
```
Four starter pieces are created on first run. Data lives in `data/` (git-ignored); recordings are saved as `.mid` files in `data/recordings/`.

## Use
1. **Library**: browse, search, duplicate, delete, or create/edit pieces as JSON.
2. **Practice** (the main screen: controls, sheet music, and the piano docked at the bottom):
   - **MIDI ⚙** (top-right corner) connects your keyboard, shows live status and explains problems. **? Help** has the quick start. The computer keys A S D F G H J K also work.
   - **▶ Listen** plays the piece and lights the keys (blue right hand, purple left hand), the matching notes and the current chord. **Your** keys light green.
   - **🎯 Play along**: the music waits for you. Play each chord to move on. **Any inversion, spacing or octave of the written chord is correct**; the lowest note you hold is the left hand and must be the bass note. Wrong notes light red and are named.
   - **● Record**: count-in and metronome, play along, and the take is saved and analysed. The screen shows the **piece, the file name, its folder and a Download button**. Files are named like `lesson-1-recording-18-notes-2026-12-19T16-47-12-404Z.mid`.
   - **🔁 Loop until mastered**: keeps practising automatically until you have done it cleanly N times in a row (default 3). In Play along a clean run has no wrong notes; in Record a clean run scores at or above the pass mark (default 90%); Listen repeats until you press Stop. Progress dots show how close you are.
   - After a take: per-note colours (green on time, yellow slightly off, orange well off, purple wrong, red missed), per-bar and per-rhythm scores, tips, and **🎼 Pieces** buttons that suggest real pieces using your weakest rhythms.
3. **Recordings**: re-analyse, rename, delete, download as `.mid`, **Notate** a take into sheet music, or generate from it.
4. **Generate**: progression, key, time signature, tempo, level 1–4, optionally targeting a recording's weak spots. **Find real pieces that use a rhythm** lists suggestions (from web search, each with its source link) and a web-search link.

## API
Everything the UI does goes through `/api/v1`: fetch an exact piece or bar, CRUD pieces and recordings, download `.mid`, analyse, generate, look up repertoire. Full reference: [docs/API.md](docs/API.md). Deep links: `/#practice/<pieceId>[/recording/<recordingId>]`.

### Errors are built to be traced
Every error has a `code`, a specific `message`, a `hint`, per-field `details`, and a `requestId` that is also the `X-Request-Id` header and appears in the server log. Unexpected server bugs return the exception type, message and source line and log the full stack under the same id. A contract test and a fuzz test enforce this for every endpoint, so no input can produce a bare or anonymous error.

## What's next
See [docs/ROADMAP.md](docs/ROADMAP.md) for todos and ideas ranked by difficulty and value for a new player.

## Layout
```
server/   router, validation, store, analysis, generator, MIDI file writer, repertoire
public/   index.html, css, js (staff.js renderer, keyboard.js piano, midi.js input + recorder,
          playalong.js chord rules, mastery.js loop logic, app.js UI)
test/     node --test suites
```

## Notes
- Repertoire suggestions come from web search results and link to the page that named each piece; check the score of your edition for the exact rhythm.
- Licence: MIT (see `package.json`).
