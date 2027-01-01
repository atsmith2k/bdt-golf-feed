// Which clip announces which draft pick. The files are in public/draft-sounds;
// CREDITS.md there says where each one came from.

/** The moments with a clip of their own. */
const FIRST = 'holy-shit';
const SECOND = 'fah';
const SECOND_TO_LAST = 'snoring';
const LAST = 'damn';

/** The picks in between, in order, starting again if there are more of them. */
const MIDDLE = [
  'crowd-cheer',
  'huh',
  'air-horn',
  'sad-trombone',
  'wilhelm-scream',
  'rooster',
  'rimshot',
  'evil-laugh',
  'boing',
  'explosion',
  'dun-dun-dun',
  'applause',
  'slide-whistle',
  'ghost',
  'wrong-buzzer',
  'owl',
  'record-scratch',
  'crickets',
];

export const DRAFT_SOUNDS = [FIRST, SECOND, ...MIDDLE, SECOND_TO_LAST, LAST];

export const soundUrl = (name: string) => `/draft-sounds/${name}.mp3`;

/** "holy-shit" -> "Holy shit" */
export const soundTitle = (name: string) => (name[0].toUpperCase() + name.slice(1)).replaceAll('-', ' ');

/**
 * `left` is how many picks remain after this one. The end of the draft is
 * counted from the end, so it is right however many golfers there are.
 */
export function soundForPick(pickNo: number, left: number): string {
  if (left === 0) return LAST;
  if (left === 1) return SECOND_TO_LAST;
  if (pickNo === 1) return FIRST;
  if (pickNo === 2) return SECOND;
  return MIDDLE[(pickNo - 3) % MIDDLE.length];
}
