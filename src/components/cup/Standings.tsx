'use client';

import { useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { cupStandings, type Outcome, type StandingRow } from '@/lib/cupStandings';
import { formatNet } from '@/types/cup';
import { useCup } from './useCup';

const RESULT = { W: 'Won', L: 'Lost', T: 'Tied' } as const;

function Dots({ results }: { results: Outcome[] }) {
  return (
    <span className="inline-flex gap-1">
      {results.map((r, i) => (
        <span
          key={i}
          title={RESULT[r]}
          className={clsx(
            'inline-flex h-5 w-5 items-center justify-center rounded-sm text-[11px] font-bold',
            r === 'W' ? 'bg-emerald-400 text-black' : r === 'L' ? 'bg-bdt-red text-white' : 'bg-bdt-muted text-black',
          )}
        >
          {r}
        </span>
      ))}
    </span>
  );
}

function StillTo({ title, done, rows }: { title: string; done: string; rows: StandingRow[] }) {
  const teams = [...new Map(rows.map((r) => [r.team.id, r.team])).values()];
  return (
    <section className="bdt-card p-4 min-w-0">
      <h3 className="text-lg font-semibold text-white">
        {title}
        {rows.length > 0 && <span className="ml-2 text-bdt-gold">{rows.length}</span>}
      </h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-bdt-cream">{done}</p>
      ) : (
        teams.map((team) => (
          <p key={team.id} className="mt-3 pl-3 border-l-4 text-bdt-cream" style={{ borderColor: team.color }}>
            <span className="block text-sm text-bdt-muted">{team.name}</span>
            {rows
              .filter((r) => r.team.id === team.id)
              .map((r) => r.member.fullName)
              .join(', ')}
          </p>
        ))
      )}
    </section>
  );
}

export function Standings() {
  const { state, error } = useCup();
  const [teamId, setTeamId] = useState<string | null>(null);
  if (!state) {
    return <p className="bdt-card p-6 text-bdt-muted">{error ? error.message : 'Loading…'}</p>;
  }
  const all = cupStandings(state);
  if (!all.length) {
    return <p className="bdt-card p-6 text-bdt-muted">Standings start once the teams are drafted.</p>;
  }
  const rows = teamId ? all.filter((r) => r.team.id === teamId) : all;

  return (
    <div className="flex flex-col gap-6">
      <section className="bdt-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="font-display tracking-[0.1em] text-2xl text-bdt-cream">Player standings</h2>
          <div className="flex flex-wrap gap-2">
            {[null, ...state.teams].map((t) => (
              <button
                key={t?.id ?? 'all'}
                type="button"
                aria-pressed={teamId === (t?.id ?? null)}
                onClick={() => setTeamId(t?.id ?? null)}
                className={clsx(
                  'px-3 py-1.5 rounded-sm border text-sm',
                  teamId === (t?.id ?? null)
                    ? 'bg-bdt-cream text-bdt-bg border-bdt-cream font-semibold'
                    : 'border-bdt-border text-bdt-cream',
                )}
              >
                {t?.name ?? 'Everyone'}
              </button>
            ))}
          </div>
        </div>
        <table className="w-full text-sm">
          <thead className="text-xs text-bdt-muted">
            <tr>
              <th className="w-8 py-2 text-left font-normal">#</th>
              <th className="py-2 text-left font-normal">Player</th>
              <th className="py-2 pl-3 text-right font-normal">Played</th>
              <th className="py-2 pl-3 text-right font-normal">W-L-T</th>
              <th className="py-2 pl-3 text-right font-normal hidden sm:table-cell">Last five</th>
              <th className="py-2 pl-3 text-right font-normal hidden sm:table-cell">Key Match</th>
              <th className="py-2 pl-3 text-right font-normal">Net</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ rank, member, team, keyResults, form }) => (
              <tr key={member.golferId} className="border-t border-bdt-border/60">
                <td className="py-2.5 font-mono text-bdt-muted">{rank}</td>
                <td className="py-2.5">
                  <Link
                    href={`/roster/${encodeURIComponent(member.ghinNumber ?? `manual-${member.golferId}`)}`}
                    className="block pl-2 border-l-4 font-semibold text-white hover:underline"
                    style={{ borderColor: team.color }}
                  >
                    {member.fullName}
                  </Link>
                </td>
                <td className="py-2.5 pl-3 text-right font-mono text-bdt-cream">{member.record.played}</td>
                <td className="py-2.5 pl-3 text-right font-mono text-bdt-cream whitespace-nowrap">
                  {member.record.won}-{member.record.lost}-{member.record.halved}
                </td>
                <td className="py-2.5 pl-3 text-right hidden sm:table-cell">
                  <Dots results={form} />
                </td>
                <td className="py-2.5 pl-3 text-right hidden sm:table-cell">
                  {keyResults.length ? <Dots results={keyResults} /> : <span className="text-bdt-muted">To play</span>}
                </td>
                <td className="py-2.5 pl-3 text-right font-mono text-base font-bold text-white whitespace-nowrap">
                  {formatNet(member.record.net)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-sm text-bdt-muted">
          Net is points won less points lost. Level players are split by wins.
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <StillTo
          title="Yet to play a match"
          done="Everyone has played."
          rows={all.filter((r) => r.member.record.played === 0)}
        />
        <StillTo
          title="Yet to play a Key Match"
          done="Everyone has had their Key Match."
          rows={all.filter((r) => r.keyResults.length === 0)}
        />
      </div>
    </div>
  );
}
