'use client';

import { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import clsx from 'clsx';
import { formatCupDate, type CupStateDTO, type PollAnswer, type PollDateDTO, type ViewerDTO } from '@/types/cup';
import { getJson, sendJson, useCup } from './useCup';

const URL = '/api/cup/dates';
const CHOICES: { value: PollAnswer; label: string; on: string }[] = [
  { value: 'YES', label: 'Yes', on: 'bg-emerald-400 text-black border-emerald-400' },
  { value: 'MAYBE', label: 'Maybe', on: 'bg-bdt-gold text-black border-bdt-gold' },
  { value: 'NO', label: 'No', on: 'bg-bdt-red text-white border-bdt-red' },
];
type Poll = { dates: PollDateDTO[] };

function DateCard({
  date,
  state,
  viewer,
  busy,
  act,
}: {
  date: PollDateDTO;
  state: CupStateDTO;
  viewer: ViewerDTO;
  busy: boolean;
  act: (body: unknown) => void;
}) {
  const members = state.teams.flatMap((t) => t.members);
  const plays = members.some((m) => m.golferId === viewer.golferId);
  const count = (answer: PollAnswer) => members.filter((m) => date.answers[m.golferId] === answer).length;
  const silent = members.filter((m) => !date.answers[m.golferId]).length;
  const chosen = state.season?.finalDate === date.date;
  const mine = viewer.golferId ? date.answers[viewer.golferId] : undefined;

  return (
    <li className={clsx('bdt-card p-4 flex flex-col gap-3', chosen && '!border-bdt-gold')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xl font-semibold text-white">
          {formatCupDate(date.date)}
          {chosen && <span className="ml-3 bdt-chip bg-bdt-gold text-black">Final day</span>}
        </h3>
        <p className="text-sm text-bdt-cream">
          <strong className="text-white">{count('YES')} yes</strong>, {count('MAYBE')} maybe, {count('NO')} no,{' '}
          {silent} not answered
        </p>
      </div>
      {plays && viewer.golferId && (
        <div className="grid grid-cols-3 gap-2" role="group" aria-label={`Can you make ${formatCupDate(date.date)}?`}>
          {CHOICES.map((c) => (
            <button
              key={c.value}
              type="button"
              disabled={busy}
              aria-pressed={mine === c.value}
              onClick={() =>
                act({ action: 'answer', dateId: date.id, golferId: viewer.golferId, answer: mine === c.value ? null : c.value })
              }
              className={clsx('min-h-12 rounded-sm border font-semibold', mine === c.value ? c.on : 'border-bdt-border text-bdt-cream')}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      <details>
        <summary className="cursor-pointer text-sm text-bdt-muted hover:text-bdt-cream">
          {viewer.canReport ? 'Everyone’s answers, and answer for someone' : 'Everyone’s answers'}
        </summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {state.teams.map((team) => (
            <ul key={team.id} className="pl-3 border-l-4" style={{ borderColor: team.color }}>
              {team.members.map((m) => {
                const answer = date.answers[m.golferId];
                return (
                  <li key={m.golferId} className="flex items-center justify-between gap-3 py-1">
                    <span className="text-bdt-cream">{m.fullName}</span>
                    {viewer.canReport ? (
                      <select
                        value={answer ?? ''}
                        disabled={busy}
                        aria-label={`${m.fullName} on ${formatCupDate(date.date)}`}
                        onChange={(e) =>
                          act({ action: 'answer', dateId: date.id, golferId: m.golferId, answer: e.target.value || null })
                        }
                        className="bg-bdt-bg border border-bdt-border rounded-sm px-2 py-1 text-white"
                      >
                        <option value="">No answer</option>
                        {CHOICES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className={answer ? 'text-white' : 'text-bdt-muted'}>
                        {CHOICES.find((c) => c.value === answer)?.label ?? 'No answer'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ))}
        </div>
      </details>
      {viewer.canReport && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (confirm(`Take ${formatCupDate(date.date)} out of the poll? Its answers go too.`)) {
              act({ action: 'remove', dateId: date.id });
            }
          }}
          className="self-start text-sm text-bdt-muted hover:text-bdt-red"
        >
          Remove this date
        </button>
      )}
    </li>
  );
}

export function DatesPoll() {
  const { state, viewer, error } = useCup();
  const allowed = Boolean(viewer?.canPost);
  const { data, error: pollError, mutate } = useSWR<Poll>(allowed ? URL : null, getJson);
  const [newDate, setNewDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function act(body: unknown) {
    setBusy(true);
    setProblem(null);
    try {
      await mutate(await sendJson<Poll>(URL, 'POST', body), { revalidate: false });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That did not save.');
    } finally {
      setBusy(false);
    }
  }

  if (!state || !viewer) {
    return <p className="bdt-card p-6 text-bdt-muted">{error ? error.message : 'Loading…'}</p>;
  }
  if (!allowed) {
    return (
      <div className="bdt-card p-6 text-bdt-cream">
        {viewer.awaitingApproval ? (
          'You can answer once an admin approves your sign-in email. Tell a captain your dates in the meantime.'
        ) : (
          <>
            This is for the season&apos;s players.{' '}
            <Link href="/signin?next=/ryder-cup/dates" className="text-white underline underline-offset-4">
              Sign in
            </Link>{' '}
            to say which dates you can make.
          </>
        )}
      </div>
    );
  }
  const message = problem ?? pollError?.message;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="font-display tracking-[0.08em] text-3xl text-white">Which dates can you make?</h2>
        <p className="text-bdt-muted">For the final day. Tap an answer again to clear it.</p>
      </div>
      {message && (
        <p role="alert" className="rounded-sm bg-bdt-red text-white px-3 py-2">
          {message}
        </p>
      )}
      {viewer.canReport && (
        <form
          className="bdt-card p-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (newDate) void act({ action: 'add', date: newDate });
          }}
        >
          <label className="flex flex-col gap-1 text-sm text-bdt-muted">
            Add a date to the poll
            <input
              type="date"
              required
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="bg-bdt-bg border border-bdt-border rounded-sm px-3 py-2 text-base text-white"
            />
          </label>
          <button type="submit" disabled={busy} className="bg-bdt-red text-white px-4 py-2 font-semibold rounded-sm disabled:opacity-50">
            Add date
          </button>
        </form>
      )}
      {!data ? (
        !message && <p className="text-bdt-muted">Loading…</p>
      ) : data.dates.length === 0 ? (
        <p className="bdt-card p-6 text-bdt-cream">
          {viewer.canReport ? 'No dates yet. Add the ones you are considering.' : 'The organisers have not put up any dates yet.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {data.dates.map((d) => (
            <DateCard key={d.id} date={d} state={state} viewer={viewer} busy={busy} act={act} />
          ))}
        </ul>
      )}
    </div>
  );
}
