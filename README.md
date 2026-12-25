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
npm test           # 100+ tests: API, validation, error contract, analysis, play-along, looping, MIDI files, MIDI detection
```
Four starter pieces are created on first run. Data lives in `data/` (git-ignored); recordings are saved as `.mid` files in `data/recordings/`.

## Use
1. **Library**: browse, search, duplicate, delete, or create/edit pieces as JSON.
2. **Practice** (the main screen: controls, sheet music, and the piano docked at the bottom):
   - **🎼 Key** (under the controls): the key by name (e.g. *G major*), its key signature (*1 sharp (F♯)*), scale and relative minor, and *heard as A minor* when the music starts or ends on the relative minor chord. If a chord is outside the key it says so and names a key every chord fits, with a button to change the key signature (the notes stay the same). Library cards, Generate drafts and Freeplay riffs show the key too.
   - **↕ Transpose to** (on the key line): copy the piece into any of the **12 major or 12 minor keys**. Same-mode moves shift every note by the shortest interval; major ↔ minor also changes the 3rd, 6th and 7th notes, so chords follow (C G Am F in C major → Cm Gm A♭ Fm in C minor; → Em Bm C Am in E minor). The copy opens; the original stays in the library. Supported key signatures: C G D A E B F♯ and F B♭ E♭ A♭ D♭ (minor keys use their relative major's signature).
   - **MIDI ⚙** (top-right corner) connects your keyboard, shows live status and explains problems. **? Help** has the quick start. The computer keys A S D F G H J K also work.
   - **▶ Listen** plays the piece and lights the keys (blue right hand, purple left hand, half and half when both hands play the same key), the matching notes and the current chord. **Your** keys light green. The lights follow the sound as you hear it (the audio clock minus your speakers' output delay, which matters with Bluetooth), and a key goes dark for a moment before it is struck again, so repeated chords visibly blink.
   - **🎯 Play along**: the music waits for you. Play each chord to move on. **Any inversion, spacing or octave of the written chord is correct**; the lowest note you hold is the left hand and must be the bass note. Wrong notes light red and are named.
   - **● Record**: count-in and metronome, play along, and the take is saved and analysed. The screen shows the **piece, the file name, its folder and a Download button**. Files are named like `lesson-1-recording-18-notes-2026-12-19T16-47-12-404Z.mid`.
   - **Bars ☐ to ☐**: practise only some bars. Listen, Play along and Record (also the continuous loop) use just those bars, which are shaded on the sheet music; leave the boxes empty (or press **All bars**) for the whole piece. After a take you can also click a bar in *Accuracy per bar*, or a **🔁 Bar N** button in *Chords you played*, to loop that bar.
   - **🔁 Loop until mastered**: keeps practising automatically until you have done it cleanly N times in a row (default 3), for the whole piece or the chosen bars. In Play along a clean run has no wrong notes. In Record a clean run needs **the right timing, keys, notes and chords**: a score at or above the pass mark (default 90%), no wrong keys and no missed notes; set *chords* to **as written** to also require the written inversion and octave (default: any inversion). The card says what still needs fixing (e.g. "1 missed note"). Listen repeats until you press Stop. Progress dots show how close you are.
   - **♾ Continuous loop** (tick it next to Record): the piece repeats from bar 1 with no break and the metronome keeps going, so you can keep playing until you press **Stop**. Each time through is then saved as its own take (`Take … · loop 2`) and scored; a summary lists every score and your best. Notes played just before bar 1 count toward the next time through. An unfinished last time through that covers less than half the piece is not saved, and the summary says so. Each time through counts as a run toward **Loop until mastered**.
   - After a take: per-note colours (green on time, yellow slightly off, orange well off, purple wrong, red missed), per-bar and per-rhythm scores, tips, and **🎼 Pieces** buttons that suggest real pieces using your weakest rhythms.
   - **Chords you played** (after every take): one row per chord with the written keys and inversion next to the keys you played and their inversion (root position, 1st or 2nd inversion), and flags for **wrong keys** ("A#4 instead of A4"), **wrong octaves** ("LH G2 → G3, an octave higher"), missed and extra keys. The tips summarise it, e.g. "Right keys: every note you played belongs to the written chord", and **Inversions you played** lists, per chord, the inversion and keys you used most against the written one (e.g. *C root position C4-E4-G4, written 1st inversion*).
   - **Practice next: ⬇ Easier | Same level | ⬆ Harder** (under the score): builds a new piece on the same chords, key, time signature and length that drills your weak rhythms. **Easier** drops one rhythm level (or slows the tempo by 15% at level 1) and uses **the chord shapes you just played** (your inversions, and your left-hand octave) so you can succeed. Same level gives new rhythms with smooth voice leading. **Harder** adds a level (or speeds up by 10% at level 4) and moves the same chords through **the inversions you did not play**. It opens in **Generate**, where you can Listen and then **Save to library & practice**.
3. **Freeplay**: riff freely, with no sheet music and no score. Set a tempo (the metronome is optional), press **● Record riff**, play anything, press **■ Stop**. The riff is saved like any take, and the app finds its **key**, the **chord in each bar** and its **rhythms** (you can change the key, or tick *my first note is beat 1* if you didn't play to the metronome). **▶ Play back** replays it on the on-screen piano. Then **build a lesson from the riff**:
   - **🎼 Practise my riff as played**: the riff as sheet music (rounded to eighth notes) with its chords, so Listen, Play along, Record and *Chords you played* all work on it.
   - **⬇ Easier | Same level | ⬆ Harder**: a new exercise on the riff's chords and key that reuses its rhythms, one rhythm level below, at, or above the riff's.
   Both open in **Generate** to Listen and **Save to library & practice**. Older takes without a piece have a **🎸 Riff lesson** button in Recordings.
   - **🎯 Challenges**: cards with common progressions to riff on (Classic I–IV–V–I, Pop I–V–vi–IV, '50s, minor-feel pop, rock I–♭VII–IV, Andalusian, Royal road, Pachelbel, jazz ii–V–I, 12-bar blues) in any key, with a difficulty (★ to ★★★★) and a tip. Press **🎯 Try it**, record, and play one chord per bar: while recording the status line says which chord to play now and next. The key can be changed from the challenge banner (Pop in C → Pop in A). Afterwards a grid shows every time through the progression, one cell per bar: the chord heard (✓ or what it should be), the **right-hand keys with octave and inversion** (e.g. B3 D4 G4 · 1st inv) and the **left-hand keys** (LH G3). The challenge passes when one full time through is right, and passed cards get a ✓ (remembered in this browser). **✓ Check the riff below against it** scores a riff already on screen against any challenge and key.
   - Every riff lists its **Chord shapes**: per chord, the right-hand shape (keys, octave, inversion) and left-hand key you used most, with the other shapes you used. Riff lessons use them: ⬇ Easier and Same level keep your shapes and left-hand octave; ⬆ Harder plays the same chords in the inversions you did not use.
4. **Recordings**: re-analyse, rename, delete, download as `.mid`, **Notate** a take into sheet music, or generate from it.
5. **Generate**: progression, key, time signature, tempo, level 1–4, optionally targeting a recording's weak spots. **Find real pieces that use a rhythm** lists suggestions (from web search, each with its source link) and a web-search link.

## API
Everything the UI does goes through `/api/v1`: fetch an exact piece or bar, CRUD pieces and recordings, download `.mid`, analyse, generate, look up repertoire. Full reference: [docs/API.md](docs/API.md). Deep links: `/#practice/<pieceId>[/recording/<recordingId>]`.

### Errors are built to be traced
Every error has a `code`, a specific `message`, a `hint`, per-field `details`, and a `requestId` that is also the `X-Request-Id` header and appears in the server log. Unexpected server bugs return the exception type, message and source line and log the full stack under the same id. A contract test and a fuzz test enforce this for every endpoint, so no input can produce a bare or anonymous error.

## What's next
Possible next steps (more in [docs/ROADMAP.md](docs/ROADMAP.md), ranked by difficulty and value for a new player):

- **Scale and rhythm practice**: drills for every major and minor scale (hands separate, then together, with fingering), arpeggios and chord inversions climbing the keyboard, and rhythm-only exercises tapped on any key against the metronome. They would reuse the scoring, the mastery loop and the 24 keys of the transposer, and could unlock faster tempos as you master each one.
- **Lyrics**: an optional lyric line per bar (or per note), drawn under the treble staff and highlighted with the playhead, so songs can be practised and sung along. Pieces would gain an optional `lyrics` field; imported ABC tunes with `w:` lines would fill it in.
- **Better recordings-to-sheet-music**: **Notate** (Recordings) and *Practise my riff as played* (Freeplay) already turn a take into sheet music rounded to eighth notes. Next: sixteenths and triplets, ties across bar lines, a smarter left/right hand split (using the hand detection from Freeplay), rests that read naturally, and a printable or PDF score, plus MusicXML export for other notation apps.
- **Shareable libraries**: export and import a library, or a single piece with its chords, as a file or a link; a shared folder or small server so a teacher can publish lessons and see students' progress; ratings and tags to find pieces.
- **Pieces from the web (ABC notation)**: import tunes written in [ABC notation](https://abcnotation.com/), the plain-text format used by tune libraries such as [JamBuddy's ABC library](https://jambuddy.live/abc/library/). Paste ABC text or a link, and the app reads the title, key (`K:`), meter (`M:`), tempo (`Q:`), notes, chord symbols (`"Am"`) and lyrics (`w:`), and makes a piece. The melody goes in the right hand and a left hand is generated from the chords, so it is ready to Listen, Play along and Record. Respect each library's terms and the tunes' copyright when importing.

## Layout
```
server/   router, validation, store, analysis, generator, MIDI file writer, repertoire
public/   index.html, css, js (staff.js renderer, keyboard.js piano, midi.js input + recorder,
          playalong.js chord rules, mastery.js loop-until-mastered logic and clean-run rule,
          looprec.js continuous loop splitting, nextlevel.js easier/same/harder choices,
          section.js bar ranges (shared with the server), app.js UI)
server/voicing.js  "Chords you played": inversions, wrong keys and wrong octaves
server/riff.js     Freeplay: key and chord detection for a riff, notating it, lessons from it
server/challenges.js  Freeplay challenges: progression cards and checking a riff against one
public/js/keyinfo.js  key names, signatures, scales, chords outside the key (shared with the server)
public/js/transpose.js  transposing to any major or minor key (shared with the server)
test/     node --test suites
```

## Notes
- Repertoire suggestions come from web search results and link to the page that named each piece; check the score of your edition for the exact rhythm.
- Licence: MIT (see `package.json`).
