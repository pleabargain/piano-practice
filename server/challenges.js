// Freeplay challenges: common chord progressions to riff on. The riff passes when every bar of at
// least one full time through the progression has the right chord (one chord per bar).
import { PROGRESSIONS, resolveChord, KEYS } from './theory.js';
import { ApiError } from './errors.js';
import { chordId } from '../public/js/keyinfo.js';

// level: 1 easiest. tip: what to listen for or how to hold your hands.
export const CHALLENGES = [
  { id: 'classic', level: 1, tip: 'Only three chords. Keep your thumb on the root and slide your hand.', why: 'The backbone of folk, rock and nursery songs.' },
  { id: 'pop', level: 2, tip: 'The vi chord shares two notes with I: move just one finger.', why: 'Behind hundreds of pop hits.' },
  { id: 'fifties', level: 2, tip: 'Same four chords as Pop in another order; feel the pull of V back to I.', why: "The '50s doo-wop sound." },
  { id: 'sad-pop', level: 2, tip: 'Start on the minor chord and lean into it.', why: 'Pop with a wistful, minor feel.' },
  { id: 'rock', level: 3, tip: '♭VII is a whole step below the root: a major chord borrowed from outside the key.', why: 'Classic rock and anthems.' },
  { id: 'andalusian', level: 3, tip: 'Walk down step by step; III is major (E in A minor), so watch the sharp.', why: 'Flamenco and dramatic minor songs.' },
  { id: 'royal-road', level: 3, tip: 'Starts away from home on IV; resolve to the minor vi.', why: 'Loved in J-pop and anime themes.' },
  { id: 'pachelbel', level: 4, tip: 'Eight chords: learn them in pairs, then join the pairs.', why: 'The Canon in D progression.' },
  { id: 'ii-V-I', level: 4, tip: '7th chords: any triad of the right chord counts, add the 7th when you can.', why: 'The core move of jazz.' },
  { id: 'blues', level: 4, tip: 'Twelve bars: four of I, two of IV, two of I, then V IV I V.', why: 'Blues and rock and roll.' },
];

export function listChallenges(key = 'C') {
  if (!KEYS[key]) throw new ApiError(400, 'validation_failed', `"${key}" is not a supported key.`, { hint: `Use one of: ${Object.keys(KEYS).join(', ')}.`, details: [{ field: 'key', problem: `got ${JSON.stringify(key)}` }] });
  return CHALLENGES.map((c) => ({ ...c, key, name: PROGRESSIONS[c.id].name, numerals: PROGRESSIONS[c.id].numerals, chords: PROGRESSIONS[c.id].numerals.map((n) => resolveChord(n, key)) }));
}

export function getChallenge(id, key = 'C') {
  const c = listChallenges(key).find((x) => x.id === id);
  if (!c) throw new ApiError(400, 'validation_failed', `Unknown challenge "${id}".`, { hint: `Use one of: ${CHALLENGES.map((x) => x.id).join(', ')}.`, details: [{ field: 'challenge.id', problem: `got ${JSON.stringify(id)}` }] });
  return c;
}

// Compare the riff's chord per bar with the challenge, from bar 1, repeating the progression.
// A chord matches by root and major/minor (a C triad counts for C7). 
export function checkChallenge(riffChords, challenge) {
  const exp = challenge.chords;
  const bars = riffChords.map((heard, i) => {
    const expected = exp[i % exp.length];
    return { bar: i + 1, expected, heard, ok: !!heard && chordId(heard) === chordId(expected) };
  });
  const matched = bars.filter((b) => b.ok).length;
  // passed: some full time through the progression (aligned to bar 1) is entirely right
  let passed = false;
  for (let start = 0; start + exp.length <= bars.length; start += exp.length) {
    if (bars.slice(start, start + exp.length).every((b) => b.ok)) { passed = true; break; }
  }
  const firstMiss = bars.find((b) => !b.ok);
  const message = passed
    ? `Challenge passed: ${challenge.name} in ${challenge.key}${bars.length > exp.length ? ` (${matched} of ${bars.length} bars right)` : ''}.`
    : bars.length < exp.length
      ? `Keep going: the progression has ${exp.length} chords and your riff covered ${bars.length} bar${bars.length === 1 ? '' : 's'}${firstMiss ? `; bar ${firstMiss.bar} should be ${firstMiss.expected}${firstMiss.heard ? `, heard ${firstMiss.heard}` : ''}` : ''}.`
      : `${matched} of ${bars.length} bars right. Bar ${firstMiss.bar} should be ${firstMiss.expected}${firstMiss.heard ? `, I heard ${firstMiss.heard}` : ''}. Play one chord per bar, starting on the first beat.`;
  return { id: challenge.id, name: challenge.name, key: challenge.key, expected: exp, bars, matched, total: bars.length, passed, message };
}
