'use client';

import { useState } from 'react';
import useSWR from 'swr';
import clsx from 'clsx';
import { canEditMatch } from '@/lib/cupAccess';
import { describeStrokes } from '@/lib/cupStrokes';
import { formatTeeTime, nextTeeTime, plannedSessions, planWarnings } from '@/lib/finalDay';
import {
  formatCupDate,
  formatCupPoints,
  isCaptainsMatch,
  type CupMatchDTO,
  type CupStateDTO,
  type PollDateDTO,
} from '@/types/cup';
import { CupScoreboard } from './CupScoreboard';
import { MatchForm, type MatchPreset } from './MatchForm';
import { getJson, sendJson, useCup } from './useCup';

const BUTTON =
  'border border-bdt-border text-bdt-cream px-3 py-2 text-sm rounded-sm hover:bg-bdt-border/40 transition-colors disabled:opacity-50';

function TeeSheetRow({
  match,
  state,
  onEdit,
}: {
  match: CupMatchDTO;
  state: CupStateDTO;
  onEdit: (() => void) | null;
}) {
  const done = match.status === 'FINAL';
  const label = isCaptainsMatch(match, state.teams) ? 'Captains’ Match' : match.keyMatch ? 'Key Match' : null;
  const strokes = done ? null : describeStrokes(match);
  return (
    <li className="py-4 border-t border-bdt-border/60 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2">
        {match.teeTime && (
          <span className="font-display tracking-[0.04em] text-2xl text-white">{formatTeeTime(match.teeTime)}</span>
        )}
        <span className="text-bdt-cream">{match.format}</span>
        {label && <span className="bdt-chip bg-bdt-gold text-black">{label}</span>}
        <span className="text-sm text-bdt-muted">
          {formatCupPoints(match.points)} {match.points === 1 ? 'point' : 'points'}
        </span>
        {done && match.winnerTeamId === null && <span className="bdt-chip bg-bdt-cream text-bdt-bg">Tied</span>}
        {onEdit && (
          <button type="button" onClick={onEdit} className={clsx(BUTTON, 'ml-auto !py-1')}>
            {done ? 'Edit' : state.season?.finalStarted ? 'Post result' : 'Edit'}
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {state.teams.map((team, i) => {
          const players = match.sides.find((s) => s.teamId === team.id)?.players ?? [];
          const won = done && match.winnerTeamId === team.id;
          const lost = done && match.winnerTeamId !== null && !won;
          return (
            <div
              key={team.id}
              className={clsx('px-3 py-2 rounded-sm min-w-0', i === 1 && 'text-right', lost && 'opacity-50')}
              style={won ? { backgroundColor: team.color } : { boxShadow: `inset 0 0 0 2px ${team.color}` }}
            >
              {players.length ? (
                players.map((p) => (
                  <span key={p.golferId} className="block text-base md:text-lg font-semibold text-white leading-snug">
                    {p.fullName}
                  </span>
                ))
              ) : (
                <span className="text-bdt-muted">To be named</span>
              )}
              {won && <span className="block text-sm text-white">Won{match.margin ? ` ${match.margin}` : ''}</span>}
            </div>
          );
        })}
      </div>
      {strokes && <p className="mt-2 text-sm text-bdt-muted">Strokes: {strokes}</p>}
    </li>
  );
}

function OneSessionPicker({ state, onChanged }: { state: CupStateDTO; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function toggle(golferId: string, oneSession: boolean) {
    setBusy(true);
    setError(null);
    try {
      await sendJson('/api/cup/final/one-session', 'PUT', { golferId, oneSession });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not save.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="bdt-card p-4">
      <summary className="cursor-pointer font-semibold text-white">Who is playing 18 only</summary>
      <p className="mt-2 text-sm text-bdt-muted">Tap anyone who is there for one session, not both.</p>
      {error && <p role="alert" className="mt-2 text-white bg-bdt-red px-3 py-2 rounded-sm">{error}</p>}
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {state.teams.map((team) => (
          <div key={team.id} className="flex flex-wrap gap-2 content-start pl-3 border-l-4" style={{ borderColor: team.color }}>
            {team.members.map((m) => (
              <button
                key={m.golferId}
                type="button"
                disabled={busy}
                aria-pressed={m.oneSession}
                onClick={() => toggle(m.golferId, !m.oneSession)}
                className={clsx(BUTTON, m.oneSession && '!bg-bdt-gold !text-black font-semibold')}
              >
                {m.fullName}
                {m.oneSession ? ' (18)' : ''}
              </button>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}

/** The final day's tee sheet and score: planned by the captains, filled in as groups finish. */
export function FinalDay() {
  const { state, viewer, error, reload } = useCup(15_000);
  // Who said they cannot make it, to check the plan against.
  const poll = useSWR<{ dates: PollDateDTO[] }>(viewer?.canReport ? '/api/cup/dates' : null, getJson);
  const [form, setForm] = useState<{ match?: CupMatchDTO; preset?: MatchPreset } | null>(null);

  if (!state || !viewer) {
    return <p className="bdt-card p-6 text-bdt-muted">{error ? error.message : 'Loading…'}</p>;
  }
  const { season } = state;
  if (!season || state.teams.length !== 2) {
    return <p className="bdt-card p-6 text-bdt-muted">The season has not been set up yet.</p>;
  }
  const sessions = plannedSessions(state);
  const plans = viewer.canReport && season.status === 'ACTIVE';
  const finalDate = poll.data?.dates.find((d) => d.date === season.finalDate);
  const away = new Set(
    Object.entries(finalDate?.answers ?? {}).flatMap(([id, answer]) => (answer === 'NO' ? [id] : [])),
  );
  const warnings = plans ? planWarnings(state, away) : [];

  function open(next: { match?: CupMatchDTO; preset?: MatchPreset }) {
    setForm(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="flex flex-col gap-6">
      {form ? (
        <MatchForm
          key={form.match?.id ?? 'new'}
          state={state}
          viewer={viewer}
          stage="FINAL"
          match={form.match}
          preset={form.preset}
          onCancel={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            void reload();
          }}
        />
      ) : (
        <CupScoreboard state={state} />
      )}

      <div>
        <h2 className="font-display tracking-[0.08em] text-3xl text-white">
          {season.finalDate ? formatCupDate(season.finalDate) : 'Final day, date to be decided'}
        </h2>
        {!season.finalStarted && (
          <p className="text-bdt-muted">Results open when an admin starts the final day.</p>
        )}
      </div>

      {warnings.length > 0 && (
        <section className="bdt-card p-4 border-bdt-gold" aria-label="Check the plan">
          <h3 className="font-semibold text-bdt-gold">Check the plan</h3>
          <ul className="mt-2 flex flex-col gap-1 text-bdt-cream">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      {sessions.length === 0 && (
        <p className="bdt-card p-6 text-bdt-cream">
          {plans ? 'Nothing is planned yet. Add the first tee time below.' : 'The captains have not posted the tee sheet yet.'}
        </p>
      )}
      {sessions.map((session) => (
        <section key={session.name} className="bdt-card p-4 md:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h3 className="font-display tracking-[0.08em] text-2xl text-bdt-cream">{session.name}</h3>
            <span className="text-bdt-muted">
              {formatCupPoints(session.points)} {session.points === 1 ? 'point' : 'points'}
            </span>
          </div>
          <ol>
            {session.matches.map((m) => (
              <TeeSheetRow
                key={m.id}
                match={m}
                state={state}
                onEdit={canEditMatch(m, viewer, state) ? () => open({ match: m }) : null}
              />
            ))}
          </ol>
          {plans && (
            <button
              type="button"
              className={clsx(BUTTON, 'mt-2')}
              onClick={() =>
                open({
                  preset: {
                    sessionName: session.name,
                    teeTime: nextTeeTime(session.matches[session.matches.length - 1].teeTime),
                  },
                })
              }
            >
              Add a tee time to {session.name}
            </button>
          )}
        </section>
      ))}

      {plans && (
        <>
          <div className="flex flex-wrap gap-3">
            {[
              { sessionName: 'Morning', teeTime: '08:50' },
              { sessionName: 'Afternoon', teeTime: '13:20' },
            ]
              .filter((p) => !sessions.some((s) => s.name === p.sessionName))
              .map((preset) => (
                <button key={preset.sessionName} type="button" className={BUTTON} onClick={() => open({ preset })}>
                  Start the {preset.sessionName.toLowerCase()} session
                </button>
              ))}
          </div>
          <OneSessionPicker state={state} onChanged={() => void reload()} />
        </>
      )}
    </div>
  );
}
