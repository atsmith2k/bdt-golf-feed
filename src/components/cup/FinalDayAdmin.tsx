'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatCupPoints, type CupStateDTO } from '@/types/cup';
import { sendJson } from './useCup';

const INPUT = 'bg-bdt-bg border border-bdt-border rounded-sm px-3 py-2 text-white';
const PRIMARY = 'bg-bdt-red text-white px-4 py-2 font-semibold rounded-sm disabled:opacity-50';
const SECONDARY = 'border border-bdt-cream text-bdt-cream px-4 py-2 rounded-sm disabled:opacity-50';

/** The season's end: its dates, closing it to start the final day, and a playoff. */
export function FinalDayAdmin({ state, onChanged }: { state: CupStateDTO; onChanged: () => void }) {
  const season = state.season!;
  const score = state.score!;
  const [endsOn, setEndsOn] = useState(season.seasonEndsOn ?? '');
  const [finalDate, setFinalDate] = useState(season.finalDate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await sendJson('/api/cup/final', 'POST', body);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not save.');
    } finally {
      setBusy(false);
    }
  }

  function start() {
    const bonusTeam = score.headStart[0] ? 0 : score.headStart[1] ? 1 : null;
    const waiting = state.matches.filter((m) => m.stage === 'SEASON' && m.status === 'SCHEDULED').length;
    const planned = state.matches.filter((m) => m.stage === 'FINAL');
    const points = planned.reduce((t, m) => t + m.points, 0);
    const question = [
      'Close the regular season and start the final day?',
      bonusTeam === null
        ? 'Nobody gets a head start.'
        : `${state.teams[bonusTeam].name} start ${formatCupPoints(score.headStart[bonusTeam])} up.`,
      `${planned.length} matches worth ${formatCupPoints(points)} points are planned. Add any that are missing first: the site calls the cup as soon as the planned points cannot change it.`,
      ...(waiting ? [`${waiting} regular-season ${waiting === 1 ? 'match has' : 'matches have'} no result and will not count.`] : []),
    ].join('\n\n');
    if (confirm(question)) void act({ action: 'start' });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-bdt-cream max-w-prose">
        The regular-season leader starts the final day 1 point up for every full 3 points of their
        lead. The final day then decides the cup.
      </p>
      {error && (
        <p role="alert" className="rounded-sm bg-bdt-red text-white px-3 py-2">
          {error}
        </p>
      )}
      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void act({ action: 'dates', seasonEndsOn: endsOn || null, finalDate: finalDate || null });
        }}
      >
        <label className="flex flex-col gap-1 text-sm text-bdt-muted">
          Regular season ends on
          <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-bdt-muted">
          Final day
          <input type="date" value={finalDate} onChange={(e) => setFinalDate(e.target.value)} className={INPUT} />
        </label>
        <button type="submit" disabled={busy} className={SECONDARY}>
          Save dates
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3">
        {season.finalStarted ? (
          <button
            type="button"
            disabled={busy}
            className={SECONDARY}
            onClick={() => {
              if (confirm('Go back to the regular season? Final-day results are kept but stop counting until you start it again.')) {
                void act({ action: 'reopen' });
              }
            }}
          >
            Reopen the regular season
          </button>
        ) : (
          <button type="button" disabled={busy} className={PRIMARY} onClick={start}>
            Start the final day
          </button>
        )}
        <Link href="/ryder-cup/final-day" className="text-bdt-cream underline underline-offset-4">
          Plan the final day
        </Link>
      </div>
      {score.playoff && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-white">Who won the playoff?</span>
          {state.teams.map((t, i) => (
            <button
              key={t.id}
              type="button"
              disabled={busy}
              aria-pressed={score.winner === i}
              className={score.winner === i ? PRIMARY : SECONDARY}
              onClick={() => act({ action: 'playoff', winnerTeamId: t.id })}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
