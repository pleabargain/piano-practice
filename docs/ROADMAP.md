# Roadmap: todos and speculation

Ranked for a **new piano player**. Each item has **Difficulty** (how hard the code change is) and **Value** (how much it helps a beginner learn), both 1 to 5. Items in the same tier are listed with the best value-per-effort first. Everything here is a proposal, not a promise; the "Speculation" notes are unverified guesses.

## Known gaps (fix first)
- [ ] **Nothing has been checked in a real browser by automated tests.** Add a Playwright smoke test (load, Listen, Play along, Record with a fake MIDI port) so UI regressions such as the metronome and scroll bugs are caught before release. *Difficulty 3, Value 4 (protects everything else).*
- [ ] Add a `LICENSE` file (`package.json` says MIT).
- [ ] Recordings that capture no notes should say how many MIDI messages were seen and from which device (the "connected but nothing recorded" case).
- [ ] Sustain pedal (CC64) and velocity are recorded or ignored inconsistently; decide and document.

## Recently done
- [x] **Continuous loop**: Record keeps going from bar 1 without stopping; each time through is saved and scored as its own take.
- [x] **Transpose** to any of the 12 major and 12 minor keys (with mode changes), and B, F♯, D♭ key signatures.
- [x] **Inversion-aware lessons**: the analysis lists the inversion you used per chord; Easier lessons use your shapes, Harder ones the other inversions.
- [x] **Freeplay challenges**: progression cards checked bar by bar, in any key, with each bar's inversion and octaves; riff lessons keep your shapes and octaves.
- [x] **Freeplay**: record a riff, see its key, chords and rhythms, and build a lesson from it (as played, or a new exercise on its chords at an easier, same or harder level).
- [x] **Chords you played**: written vs played inversion for every chord, wrong keys and wrong octaves named.
- [x] **Loop a section until mastered**: choose bars; a clean run needs timing, keys, notes and (optionally) the written chord shape.
- [x] **Easier / Same level / Harder** after a take: a new piece on the same chords that drills the weak rhythms, one level (or tempo step) away.

## Follow-ups to the recent work
| Todo | Diff | Value | Why |
|---|---|---|---|
| **Live score per time through** in the continuous loop (analyse each pass as it ends, show "time 2: 84%" while still playing) | 2 | 5 | Today scores only appear after Stop; instant feedback lets the player adjust on the next pass. |
| **Auto tempo in the continuous loop**: speed up 5% after a clean time through, slow down after two weak ones | 2 | 5 | Turns the loop into the slow-down ladder below with no clicks; pairs with the live score. |
| **"Practise it now"** button next to Easier/Harder that saves the piece and opens Practice in one click | 1 | 4 | Skips the Generate detour when the player just wants to play. |
| **Group a continuous take's passes** in Recordings (one row, expandable) and offer to delete the weak ones | 2 | 3 | A long loop session can create many takes that clutter the list. |
| **Remember the level a player last chose** per piece and suggest it next time | 2 | 3 | Keeps progression going across sessions. |
| **Riff chord detection: 7th chords and two chords per bar** | 3 | 4 | Detection picks one major or minor triad per bar today; riffs with a chord change on beat 3 or a 7th get simplified. |
| **Riff without a metronome: detect the tempo** from the riff itself | 4 | 4 | Riffing without a click is natural, but the notation then depends on the tempo box being close. |
| **Riff library**: name riffs and keep them apart from practice takes | 1 | 3 | Riffs are ideas worth keeping; today they sit among takes in Recordings. |
| **Gap between passes as an option** (e.g. one bar of rest) for players who need a breath before bar 1 | 1 | 3 | Back-to-back looping is hard for absolute beginners. |

## Tier 1: quick wins (Difficulty 1-2)
| Todo | Diff | Value | Why it helps a beginner |
|---|---|---|---|
| **Slow-down ladder**: after a failed loop, offer 80% tempo, then 60%; speed back up after mastery | 2 | 5 | The standard way to learn a passage. The loop and mastery logic already exist, so this mostly changes tempo between runs. |
| **Hands separate**: practise right hand only or left hand only (Listen, Play along and Record) | 2 | 5 | Beginners nearly always learn hands separately. Steps and analysis already know the hand of every note. |
| **Finger numbers** on noteheads (suggested fingering per chord voicing) | 2 | 4 | Good fingering habits early prevent bad ones. Rule-based for triads is enough. |
| **Note names inside noteheads** (toggle) | 1 | 4 | Removes the reading barrier for week-one students. |
| **Practice streak and minutes** on the Library page (from recordings already stored) | 1 | 3 | Motivation; no new data needed. |
| **Count-in volume and accent options**, visual flash on the beat | 1 | 3 | Helps people who find clicks hard to hear. |
| **Keyboard shortcut**: space to start or stop, R to record | 1 | 3 | Hands stay on the piano. |
| **Export a piece as MIDI** (reuse `midifile.js`) | 1 | 2 | Lets a teacher open it in other software. |

## Tier 2: moderate (Difficulty 3)
| Todo | Diff | Value | Notes |
|---|---|---|---|
| **Spaced repetition of weak rhythms**: a "Today's practice" button that chains 3 generated pieces built from the user's weakest figures | 3 | 5 | The generator already takes weak figures; needs a scheduler and a per-figure history. |
| **Progress charts** per rhythm figure and per chord over time | 3 | 4 | Analysis already stores per-figure scores. Shows improvement, which keeps beginners going. |
| **Wait mode for single melody notes** with a gentle "show me" hint after N wrong tries | 3 | 4 | Play-along already waits per chord; add hinting that lights the correct key. |
| **Lessons / curriculum**: ordered path (quarter notes, then eighths, then syncopation, then 3/4) that unlocks on mastery | 3 | 5 | Most beginners do not know what to practise next. Mastery data exists to gate it. |
| **Rhythm-only mode**: tap any key, judge timing only | 3 | 4 | Separates rhythm from note-finding, the app's stated goal. |
| **Tempo-aware scoring tolerance** by level (looser for level 1) | 2 | 3 | Fewer discouraging scores early on. |
| **Import MusicXML / MIDI as a piece** | 3 | 4 | Lets users practise pieces they actually own. Needs a quantiser and hand splitter (partly in `convert.js`). |
| **Accounts / multiple learners** (profile switch, separate data) | 3 | 2 | Useful for families or teachers; storage is a single JSON folder today. |

## Tier 3: hard (Difficulty 4-5)
| Todo | Diff | Value | Notes |
|---|---|---|---|
| **Falling-notes view** synced to the keyboard (Synthesia style) | 4 | 4 | Many beginners find it easier than staff reading; the keyboard already lights from a schedule. |
| **Audio input** (microphone) for acoustic pianos, using pitch detection | 5 | 5 for people without a keyboard | Polyphonic detection is hard and error-prone; start with single notes. *Speculation:* chroma-based chord detection may be enough for the chord exercises. |
| **Automatic accompaniment** (drums or bass) with swing and styles | 4 | 4 | Makes rhythm practice musical. Needs sound samples or a synth. |
| **Sight-reading generator** with random notes (not chord-based) graded by level | 4 | 4 | Complements the chord work; renderer and analysis can be reused. |
| **Chord recognition from a free recording** ("what did I play?") with suggested next progression | 4 | 3 | Speculation: inversion-tolerant matching already gives most of the pieces. |
| **Offline PWA** (service worker, local storage) so no server is needed | 4 | 3 | Would let it be a static site; the API-based design would need a browser-side store behind the same interface. |
| **Teacher mode**: share a piece plus a recording by link, comments on bars | 5 | 3 | Needs hosting, authentication and privacy decisions. |
| **Real repertoire links with licensed scores** | 5 | 3 | Legal work, not code. Today only titles and source pages are listed. |

## Suggested order
1. Browser smoke tests and the empty-take diagnostics (stability).
2. Live per-pass scores and auto tempo in the continuous loop (builds directly on the new loop).
3. Slow-down ladder, hands separate, note names, finger numbers (highest value per effort).
4. Curriculum with mastery gates and progress charts (Easier/Harder already gives a manual version).
5. Rhythm-only mode and spaced repetition of weak figures.
6. Falling-notes view, then audio input if there is demand from users without a MIDI keyboard.

## Open questions
- Should mastery require *consecutive* clean runs (today) or a rolling average?
- Is chord-tone matching by note name too lenient for left-hand bass? (Today the lowest note must be the bass note.)
- How should scoring treat deliberate rubato at low levels?
