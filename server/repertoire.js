import { ApiError } from './errors.js';

// Real pieces that illustrate a rhythm. Each entry lists the page that named it. These come from a
// web search, not from analysing scores, so the UI tells the user to check the score of their edition.
// There is deliberately no entry for sixteenth notes: the search found nothing reliable.
const SRC = {
  hoffman: { label: 'Hoffman Academy: what is syncopation', url: 'https://www.hoffmanacademy.com/blog/what-is-syncopation-in-music-syncopated-piano-exercises' },
  musescore: { label: 'MuseScore: syncopation', url: 'https://musescore.com/articles/materials/music-theory/syncopation' },
  guitarworld: { label: 'Guitar World: eighth-note syncopations', url: 'https://www.guitarworld.com/lessons/accelerate-your-rhythmic-understanding-with-this-lesson-on-eighth-note-syncopations' },
  dotted: { label: 'Making Music Fun: dotted quarter + eighth', url: 'https://makingmusicfun.net/htm/music_academy/counting-dotted-quarter-eighth-note.php' },
  eightnotes: { label: '8notes: sheet music in 3/4', url: 'https://8notes.com/time-signatures/3-4-time' },
  pianist: { label: 'Pianist magazine: 10 pieces for beginners', url: 'https://www.pianistmagazine.com/blogs/10-piano-pieces-perfect-for-beginners/' },
  alfred: { label: 'Alfred: easiest piano songs for beginners', url: 'https://www.alfred.com/blogs/alfred-music-blog/easiest-piano-songs-beginner-students-and-why-they-work' },
};

export const FAMILIES = {
  syncopation: 'Off-beat notes (syncopation)',
  dotted: 'Dotted rhythms (dotted quarter + eighth)',
  waltz: '3/4 waltz and minuet feel',
  steady: 'Steady quarter-note beginner pieces',
  eighths: 'Eighth-note pairs',
  sixteenths: 'Sixteenth notes',
};

export const REPERTOIRE = [
  { title: 'Maple Leaf Rag', composer: 'Scott Joplin', families: ['syncopation'], why: 'Cited as a classic syncopated piece.', sources: [SRC.hoffman] },
  { title: 'The Entertainer', composer: 'Scott Joplin', families: ['syncopation'], why: 'Famous ragtime piano piece with syncopated right-hand rhythm over a steady left hand.', sources: [SRC.musescore] },
  { title: 'Take the A Train', composer: 'Duke Ellington', families: ['syncopation'], why: 'Cited as an example of syncopated rhythm.', sources: [SRC.hoffman] },
  { title: '(I Can\'t Get No) Satisfaction', composer: 'The Rolling Stones', families: ['syncopation'], why: 'Cited as an example of syncopated rhythm.', sources: [SRC.hoffman] },
  { title: 'Sunshine of Your Love', composer: 'Cream', families: ['syncopation', 'eighths'], why: 'The intro bass pattern is built on accented eighth-note upbeats.', sources: [SRC.guitarworld] },
  { title: 'Ode to Joy', composer: 'Beethoven', families: ['dotted', 'steady'], level: 'beginner', why: 'A teacher names it as an early piece containing the dotted quarter + eighth rhythm; it is also a common, easy-to-follow starter piece.', sources: [SRC.dotted, SRC.alfred] },
  { title: 'Swanee River', composer: 'Stephen Foster', families: ['dotted'], why: 'Described as a classic example of dotted quarter and dotted eighth notes.', sources: [SRC.dotted] },
  { title: 'Morning Has Broken', composer: 'Traditional (Bunessan), popularised by Cat Stevens', families: ['waltz'], timeSignature: '3/4', level: 'beginner', why: 'Listed as a beginner arrangement in 3/4.', sources: [SRC.eightnotes] },
  { title: 'Minuet in C (Notebook for Maria Anna)', composer: 'Mozart', families: ['waltz'], timeSignature: '3/4', why: 'Listed in the 3/4 catalogue. Difficulty not stated by the source.', sources: [SRC.eightnotes] },
  { title: 'The Celebrated Waltz', composer: 'Traditional', families: ['waltz'], timeSignature: '3/4', why: 'Listed in the 3/4 catalogue. Difficulty not stated by the source.', sources: [SRC.eightnotes] },
  { title: 'Minuet in G', composer: 'Haydn', families: ['waltz', 'steady'], timeSignature: '3/4', level: 'beginner', why: 'On a beginner list; minuets are in 3/4.', sources: [SRC.pianist] },
  { title: 'Minuet in F', composer: 'Leopold Mozart', families: ['waltz', 'steady'], timeSignature: '3/4', level: 'beginner', why: 'On a beginner list; minuets are in 3/4.', sources: [SRC.pianist] },
];

export function familyOf(figure) {
  const f = String(figure || '');
  if (f.includes('off-beat')) return 'syncopation';
  if (f.startsWith('dotted')) return 'dotted';
  if (f.startsWith('sixteenth')) return 'sixteenths';
  if (f.startsWith('eighth')) return 'eighths';
  if (f) return 'steady';
  return null;
}

// Generic music words only: nothing about the user goes into the query.
export function searchQueryFor(family, timeSignature) {
  const words = { syncopation: 'syncopated off-beat eighth note rhythm', dotted: 'dotted quarter note followed by eighth note rhythm', waltz: 'waltz minuet', steady: 'steady quarter note rhythm', eighths: 'eighth note pairs rhythm', sixteenths: 'sixteenth note rhythm' }[family] || 'rhythm';
  return `easy piano pieces ${words}${timeSignature ? ` in ${timeSignature}` : ''} sheet music`;
}

export function findRepertoire({ family, figure, timeSignature }) {
  const fam = family || familyOf(figure);
  if (!fam) throw new ApiError(400, 'missing_rhythm', 'Say which rhythm to look for: pass family=<name> or figure=<rhythm figure>.', { hint: `Families: ${Object.keys(FAMILIES).join(', ')}. A figure looks like "eighth off-beat" (see an analysis).`, details: [{ field: 'family', problem: 'missing' }] });
  if (!FAMILIES[fam]) throw new ApiError(400, 'unknown_family', `"${fam}" is not a rhythm family I know.`, { hint: `Use one of: ${Object.keys(FAMILIES).join(', ')}.`, details: [{ field: 'family', problem: `got "${fam}"` }] });
  if (timeSignature !== undefined && !/^\d\/\d$/.test(timeSignature)) throw new ApiError(400, 'invalid_query', `timeSignature "${timeSignature}" should look like 3/4.`, { hint: 'Example: ?family=waltz&timeSignature=3/4' });
  const items = REPERTOIRE.filter((p) => p.families.includes(fam) && (!timeSignature || !p.timeSignature || p.timeSignature === timeSignature));
  const searchQuery = searchQueryFor(fam, timeSignature);
  return {
    family: fam, label: FAMILIES[fam], items, total: items.length,
    searchQuery, searchUrl: `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}`,
    note: items.length ? 'Suggestions gathered from web search results. Check the score of your edition: the exact rhythm can differ between arrangements.' : 'No curated pieces for this rhythm yet. Use the web search link.',
  };
}
