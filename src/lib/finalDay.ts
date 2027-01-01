// The final day's plan: its matches in order, and what looks wrong with it.
// Pure functions. Problems are pointed out, never enforced: the captains know
// best, and the format changes every year.

import type { CupMatchDTO, CupStateDTO } from '@/types/cup';

export const DEFAULT_SESSION = 'Morning';

export interface PlannedSession {
  name: string;
  matches: CupMatchDTO[];
  points: number;
}

/** Final-day matches by session, in tee-time order. */
export function plannedSessions(state: CupStateDTO): PlannedSession[] {
  const matches = state.matches
    .filter((m) => m.stage === 'FINAL')
    .sort((x, y) => (x.teeTime ?? '99').localeCompare(y.teeTime ?? '99') || x.id.localeCompare(y.id));
  const sessions = new Map<string, CupMatchDTO[]>();
  for (const m of matches) {
    const name = m.sessionName ?? DEFAULT_SESSION;
    sessions.set(name, [...(sessions.get(name) ?? []), m]);
  }
  return [...sessions].map(([name, list]) => ({
    name,
    matches: list,
    points: list.reduce((t, m) => t + m.points, 0),
  }));
}

/** `away`: golfers who said they cannot make the final day. */
export function planWarnings(state: CupStateDTO, away: ReadonlySet<string>): string[] {
  const sessions = plannedSessions(state);
  if (!sessions.length) return [];
  const warnings: string[] = [];
  const sessionsOf = new Map<string, string[]>();
  for (const session of sessions) {
    const seen = new Set<string>();
    for (const match of session.matches) {
      const [a, b] = match.sides.map((s) => s.players.length);
      if (a && b && a !== b) {
        warnings.push(`${session.name} ${match.teeTime ?? ''} ${match.format}: uneven sides, ${a} against ${b}.`.replace('  ', ' '));
      }
      for (const p of match.sides.flatMap((s) => s.players)) {
        if (seen.has(p.golferId)) warnings.push(`${p.fullName} is in two ${session.name} matches.`);
        else sessionsOf.set(p.golferId, [...(sessionsOf.get(p.golferId) ?? []), session.name]);
        seen.add(p.golferId);
      }
    }
  }
  for (const team of state.teams) {
    const idle: string[] = [];
    for (const m of team.members) {
      const playing = sessionsOf.get(m.golferId) ?? [];
      if (away.has(m.golferId)) {
        if (playing.length) warnings.push(`${m.fullName} said they can't make that day.`);
      } else if (!playing.length) idle.push(m.fullName);
      if (m.oneSession && playing.length > 1) {
        warnings.push(`${m.fullName} is playing 18 only but is in ${playing.length} sessions.`);
      }
    }
    if (idle.length) warnings.push(`${team.name} not placed yet: ${idle.join(', ')}.`);
  }
  return [...new Set(warnings)];
}

/** "08:50" plus 10 minutes, for the next group. */
export function nextTeeTime(last: string | null | undefined): string {
  const [h, m] = (last ?? '08:50').split(':').map(Number);
  const t = (h * 60 + m + 10) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** "13:20" -> "1:20 PM" */
export function formatTeeTime(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
