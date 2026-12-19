# Piano Practice

Practice rhythms around chord progressions. Record your MIDI playing against simple grand-staff sheet music (treble and bass clef), get note-by-note timing feedback, and generate new practice pieces that drill the rhythms you miss most.

- Zero dependencies: Node 20+ and a browser (Chrome or Edge for MIDI).
- HTML/JS UI, own SVG sheet-music renderer, REST API with JSON-file storage.

## Run
```
npm start          # http://localhost:3000   (PORT=3001 npm start to change; DATA_DIR=… to move storage)
npm test           # API, validation, analysis and generator tests
```
Four starter pieces are created on first run (data lives in `data/`, git-ignored).

## Use
1. **Library**: browse, search, duplicate, delete, or create/edit pieces as JSON.
2. **Practice**: a full 88-key piano is docked at the bottom. **Listen** plays the piece and lights the keys (blue right hand, purple left hand) and the matching notes and chord on the sheet music; your own keys light green, and clicking a key plays it. Pick a piece, press **Connect MIDI** (allow the browser prompt), then **Record**. A count-in and metronome run; play along. No MIDI keyboard? Use the computer keys (A S D F G H J K = C…C). The take is saved and analyzed automatically: notes turn green, yellow, orange, purple (wrong) or red (missed), with tips and per-bar and per-rhythm scores. **Listen** plays the piece.
3. **Recordings**: re-analyze, rename, delete, **Notate** a take into sheet music, or generate from it.
4. **Generate**: choose progression, key, time signature, tempo, level (1–4), and optionally a recording whose weak spots to target. Preview, listen, save.

## API
Everything the UI does goes through `/api/v1`. Fetch an exact piece or bar, CRUD pieces and recordings, analyze, and generate. All errors return `{error:{code,message,hint,details}}`. Full reference: [docs/API.md](docs/API.md). Deep links: `/#practice/<pieceId>[/recording/<recordingId>]`.

## Layout
```
server/   router, validation, store, analysis, generator, notation converter
public/   index.html, css, js (staff.js renderer, midi.js recorder, app.js UI)
test/     node --test suites
```

## Put it on GitHub
```
gh repo create piano-practice --private --source . --remote origin --push
```
or create an empty repo on github.com and run `git remote add origin <url> && git push -u origin main`.
