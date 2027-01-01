'use client';

import { useEffect, useState } from 'react';
import clsx from 'clsx';
import type { DraftDTO, DraftGolferDTO, DraftTeamDTO } from '@/types/draft';

/** White on a team's colour, or dark where white would be too faint (3:1, large text). */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= 3 ? '#FFFFFF' : '#07142A';
}

export const inkStyle = (team: DraftTeamDTO) => ({ background: team.color, color: inkOn(team.color) });

/** "Kooper Falkenstein" -> first name small, the rest large. */
export function splitName(fullName: string): [string, string] {
  const i = fullName.indexOf(' ');
  return i < 0 ? ['', fullName] : [fullName.slice(0, i), fullName.slice(i + 1)];
}

/** "HCP 5.9 · Low round 74 · 31 rounds" */
export function golferFacts(g: DraftGolferDTO): string[] {
  const facts = [/\d/.test(g.handicapIndex) ? `HCP ${g.handicapIndex}` : 'No handicap yet'];
  if (g.lowRound !== null) facts.push(`Low round ${g.lowRound}`);
  if (g.rounds > 0) facts.push(`${g.rounds} round${g.rounds === 1 ? '' : 's'}`);
  return facts;
}

/** Everyone on a team in order: who started there, then the picks. */
export function rosterOf(draft: DraftDTO, team: DraftTeamDTO) {
  return [
    ...team.starters.map((g) => ({ golfer: g as DraftGolferDTO, label: g.isCaptain ? 'C' : '–' })),
    ...draft.picks
      .filter((p) => p.teamId === team.id)
      .map((p) => ({ golfer: p.golfer, label: String(p.pickNo) })),
  ];
}

export function teamOnClock(draft: DraftDTO): DraftTeamDTO | undefined {
  return draft.teams.find((t) => t.id === draft.upcoming[0]?.teamId);
}

/** Only the clock is stopped; picks can still be made. */
export function clockStopped(draft: DraftDTO): boolean {
  return draft.status === 'LIVE' && draft.stoppedRemainingMs !== null;
}

/** Time left on the pick. Nothing is picked automatically when it runs out. */
export function PickClock({
  draft,
  offset,
  className,
}: {
  draft: DraftDTO;
  offset: number;
  className?: string;
}) {
  const [now, setNow] = useState<number | null>(null);
  const running = draft.turnEndsAt !== null;
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 200);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [running]);

  const left =
    draft.turnEndsAt !== null
      ? now === null
        ? null
        : draft.turnEndsAt - (now + offset)
      : draft.stoppedRemainingMs;
  if (left === null) return null;
  // The estimate of the server's clock runs a little behind; don't show 2:01 for it.
  const seconds = Math.max(0, Math.ceil(left / 1000 - 0.3));
  return (
    <span
      role="timer"
      className={clsx(
        'font-display tabular-nums leading-none',
        running && seconds <= 10 && 'animate-flash',
        className,
      )}
    >
      {seconds === 0 ? "TIME'S UP" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
    </span>
  );
}

export function ConnectionDot({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span
        aria-hidden
        className={clsx('inline-block h-2.5 w-2.5 rounded-full', on ? 'bg-emerald-400' : 'bg-bdt-muted/50')}
      />
      {label}
    </span>
  );
}
