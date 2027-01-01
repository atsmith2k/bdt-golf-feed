// Every player of the season in one table, across both teams. Pure functions
// over the public cup state.

import type { CupMemberDTO, CupStateDTO, CupTeamDTO } from '@/types/cup';

export type Outcome = 'W' | 'L' | 'T';

export interface StandingRow {
  /** Shared by players level on net points and wins. */
  rank: number;
  member: CupMemberDTO;
  team: CupTeamDTO;
  /** Results in Key Matches, oldest first; empty while they still need one. */
  keyResults: Outcome[];
  /** Their last five results, oldest first. */
  form: Outcome[];
}

/** Net points, then wins, then the fewer matches it took. */
export function cupStandings(state: CupStateDTO): StandingRow[] {
  // The state lists results newest first.
  const finals = state.matches.filter((m) => m.status === 'FINAL').reverse();
  const rows = state.teams.flatMap((team) =>
    team.members.map((member) => {
      const results = finals
        .filter((m) => m.sides.some((s) => s.players.some((p) => p.golferId === member.golferId)))
        .map((m) => ({
          key: m.keyMatch,
          outcome: (m.winnerTeamId === null ? 'T' : m.winnerTeamId === team.id ? 'W' : 'L') as Outcome,
        }));
      return {
        rank: 0,
        member,
        team,
        keyResults: results.filter((r) => r.key).map((r) => r.outcome),
        form: results.slice(-5).map((r) => r.outcome),
      };
    }),
  );
  rows.sort(
    (x, y) =>
      y.member.record.net - x.member.record.net ||
      y.member.record.won - x.member.record.won ||
      x.member.record.played - y.member.record.played ||
      x.member.fullName.localeCompare(y.member.fullName),
  );
  rows.forEach((row, i) => {
    const above = rows[i - 1];
    const level =
      above &&
      above.member.record.net === row.member.record.net &&
      above.member.record.won === row.member.record.won;
    row.rank = level ? above.rank : i + 1;
  });
  return rows;
}
