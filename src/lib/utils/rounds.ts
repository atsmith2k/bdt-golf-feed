// How many holes a posted score really covers.
//
// GHIN accepts a round of 10 to 17 holes. It still sends such a score with
// `number_of_holes: 18`, the full 18-hole rating and a to-par and net worked
// out against all 18, so a 45 over ten holes reads as 27 under. The holes that
// were played are in `number_of_played_holes`, which we store as `holesPlayed`.

import type { GhinHoleDetail } from '@/types/golf';
import { relativeToRating } from './format';

export interface RoundFields {
  adjustedGrossScore: number;
  /** 9 or 18: the length of the course the score was posted against. */
  numberOfHoles?: number | null;
  /** Holes actually played. */
  holesPlayed?: number | null;
}

export function holesPlayed(round: RoundFields): number {
  return (
    round.holesPlayed ??
    round.numberOfHoles ??
    // Legacy rows with neither: under 60 is almost always nine holes.
    (round.adjustedGrossScore < 60 ? 9 : 18)
  );
}

/** Neither a full 9 nor a full 18, so not comparable with either. */
export function isPartialRound(round: RoundFields): boolean {
  const holes = holesPlayed(round);
  return holes !== 9 && holes !== 18;
}

/** Holes with a score. GHIN lists unplayed ones too, with a score of 0. */
export function countPlayedHoles(details: GhinHoleDetail[] | null | undefined): number | undefined {
  return details?.filter((h) => h.adjustedGrossScore > 0).length || undefined;
}

/** To par over the holes played. Null when a partial round has no hole scores. */
export function toPar(
  round: RoundFields & { toParDisplay?: string | null; courseRating?: string | null },
  details: GhinHoleDetail[] | null | undefined,
): string | null {
  if (!isPartialRound(round)) {
    return round.toParDisplay ?? relativeToRating(round.adjustedGrossScore, round.courseRating);
  }
  const played = details?.filter((h) => h.adjustedGrossScore > 0) ?? [];
  if (played.length !== holesPlayed(round)) return null;
  const diff = played.reduce((sum, h) => sum + h.adjustedGrossScore - h.par, 0);
  return diff === 0 ? 'E' : diff > 0 ? `+${diff}` : String(diff);
}
