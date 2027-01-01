// The cup's score and who has won it. The rules, as the league set them:
//
//   - The regular season gives its leader a head start on the final day: 1
//     point for every full 3 of the lead.
//   - The final day's points, head start included, decide the cup.
//   - Level at the end, it goes to the regular season's leader. If that was
//     level too, they play off and an admin records the winner.
//
// Pure functions. Every pair is in scoreboard order.

import { pointsWon, type CupScoreDTO, type MatchStage } from '@/types/cup';

const LEAD_PER_POINT = 3;

type Pair = [number, number];

interface ScoreMatch {
  stage: MatchStage;
  status: string;
  winnerTeamId: string | null;
  points: number;
}

interface ScoreInput {
  teamIds: [string, string];
  matches: ScoreMatch[];
  finalStarted: boolean;
  playoffWinnerTeamId: string | null;
}

function leaderOf([a, b]: Pair): 0 | 1 | null {
  return a === b ? null : a > b ? 0 : 1;
}

export function headStart(season: Pair): Pair {
  const bonus = Math.floor(Math.abs(season[0] - season[1]) / LEAD_PER_POINT);
  const leader = leaderOf(season);
  return [leader === 0 ? bonus : 0, leader === 1 ? bonus : 0];
}

export function cupScore({ teamIds, matches, finalStarted, playoffWinnerTeamId }: ScoreInput): CupScoreDTO {
  const sum = (stage: MatchStage) =>
    teamIds.map((id) =>
      matches.filter((m) => m.stage === stage).reduce((t, m) => t + pointsWon(m, id), 0),
    ) as Pair;
  const season = sum('SEASON');
  const final = sum('FINAL');
  const start = headStart(season);
  const total: Pair = finalStarted ? [start[0] + final[0], start[1] + final[1]] : season;
  const finals = matches.filter((m) => m.stage === 'FINAL');
  const remaining = finals
    .filter((m) => m.status !== 'FINAL')
    .reduce((t, m) => t + m.points, 0);

  let winner: 0 | 1 | null = null;
  let playoff = false;
  if (finalStarted && finals.some((m) => m.status === 'FINAL')) {
    const seasonLeader = leaderOf(season);
    const leader = leaderOf(total) ?? seasonLeader;
    if (leader !== null) {
      // Out of reach: ahead of everything left, or level with it and ahead on the tiebreak.
      const spare = total[leader] - total[leader === 0 ? 1 : 0] - remaining;
      if (spare > 0 || (spare === 0 && seasonLeader === leader)) winner = leader;
    }
    if (remaining === 0 && winner === null) {
      // Not null only when the day ended level after a level season.
      playoff = true;
      const i = teamIds.findIndex((id) => id === playoffWinnerTeamId);
      if (i >= 0) winner = i as 0 | 1;
    }
  }
  return { season, headStart: start, final, total, remaining, winner, playoff };
}
