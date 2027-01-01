'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import clsx from 'clsx';
import { BdtLogo } from '@/components/BdtLogo';
import type { CaptainAction } from '@/lib/services/draft';
import type { CaptainDraftResponse } from '@/types/draft';
import { clockStopped, golferFacts, inkStyle, PickClock, rosterOf, teamOnClock } from './parts';
import { requestJson, useDraft, useWakeLock } from './useDraft';

const DEVICE_KEY = 'bdt-draft-device';
let memoryDevice = '';

/** A random id this browser keeps, so a refresh is still the same device. */
function deviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
  } catch {
    // No storage: the id lasts until the page is closed.
  }
  if (!memoryDevice) {
    memoryDevice = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    try {
      localStorage.setItem(DEVICE_KEY, memoryDevice);
    } catch {
      // As above.
    }
  }
  return memoryDevice;
}

function watchHash(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative z-10 min-h-dvh flex flex-col items-center justify-center gap-5 p-6 text-center max-w-md mx-auto">
      <BdtLogo className="h-32 w-auto" />
      {children}
    </main>
  );
}

/** The join link's token is after the "#", which browsers never send to a server. */
export function CaptainDevice() {
  const token = useSyncExternalStore(
    watchHash,
    () => window.location.hash.slice(1),
    () => null,
  );
  if (token === null) return <Shell>Loading…</Shell>;
  if (!token) {
    return (
      <Shell>
        <h1 className="font-display tracking-[0.08em] text-3xl text-bdt-cream">Captains only</h1>
        <p>Open the join link you were sent, or scan your team&apos;s code in the control room.</p>
      </Shell>
    );
  }
  return <Seat key={token} token={token} />;
}

type Tab = 'POOL' | 'MINE' | 'THEIRS';

function Seat({ token }: { token: string }) {
  const [tab, setTab] = useState<Tab>('POOL');
  const [search, setSearch] = useState('');
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    (action?: CaptainAction) =>
      requestJson<CaptainDraftResponse>('/api/draft/captain', {
        method: action ? 'POST' : 'GET',
        headers: {
          'x-draft-token': token,
          'x-draft-device': deviceId(),
          ...(action ? { 'Content-Type': 'application/json' } : {}),
        },
        body: action ? JSON.stringify(action) : undefined,
      }),
    [token],
  );
  const load = useCallback(() => call(), [call]);

  const onChange = useCallback((next: CaptainDraftResponse, previous: CaptainDraftResponse | null) => {
    const myTurn = (r: CaptainDraftResponse | null) =>
      r?.seat === 'THIS' && r.draft?.status === 'LIVE' && r.draft.upcoming[0]?.teamId === r.teamId;
    if (myTurn(next) && !myTurn(previous)) {
      setTab('POOL');
      navigator.vibrate?.([200, 100, 200]);
    }
  }, []);

  const { data, offset, offline, refused, send } = useDraft(load, onChange);
  useWakeLock();

  async function act(action: CaptainAction) {
    setBusy(true);
    setError(null);
    try {
      await send(() => call(action));
      setChoice(null);
      setSearch('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (refused) {
    return (
      <Shell>
        <p role="alert" className="text-lg">
          {refused}
        </p>
      </Shell>
    );
  }
  if (!data?.draft) {
    return <Shell>{data ? 'The draft is closed.' : offline ? 'Trying to connect…' : 'Loading…'}</Shell>;
  }

  const { draft, teamId, seat } = data;
  const mine = draft.teams.find((t) => t.id === teamId)!;
  const theirs = draft.teams.find((t) => t.id !== teamId)!;

  if (seat !== 'THIS') {
    return (
      <Shell>
        {draft.mode === 'TEST' && <p className="text-bdt-gold font-bold">Rehearsal: nothing is saved</p>}
        <h1 className="font-display tracking-[0.05em] text-4xl text-white">{mine.name}</h1>
        <p>
          {seat === 'OTHER'
            ? 'Another device is picking for this team. You can move the picks to this one.'
            : 'This device will make your team’s picks. Only one device per team can.'}
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => act({ action: 'join', takeOver: seat === 'OTHER' })}
          className="w-full rounded-md py-5 font-display tracking-[0.08em] text-2xl disabled:opacity-60"
          style={inkStyle(mine)}
        >
          {seat === 'OTHER' ? 'Use this device instead' : 'Join the draft'}
        </button>
        {error && (
          <p role="alert" className="text-white bg-bdt-red rounded-sm px-3 py-2">
            {error}
          </p>
        )}
      </Shell>
    );
  }

  const onClock = teamOnClock(draft);
  const myTurn = draft.status === 'LIVE' && onClock?.id === teamId;
  const nextPick = draft.upcoming[0]?.pickNo;
  const myNext = draft.upcoming.find((u) => u.teamId === teamId)?.pickNo;
  const wait = myNext !== undefined && nextPick !== undefined ? myNext - nextPick : 0;
  const newest = draft.picks[draft.picks.length - 1];
  // Gone from the pool (taken, or the turn passed): the question closes itself.
  const chosen = myTurn ? draft.pool.find((g) => g.id === choice) : undefined;
  const pool = draft.pool.filter((g) => g.fullName.toLowerCase().includes(search.trim().toLowerCase()));

  const heading =
    draft.status === 'LOBBY'
      ? 'You’re in. Waiting to start.'
      : draft.status === 'PAUSED'
        ? 'Draft paused'
        : draft.status === 'COMPLETE'
          ? 'The teams are set'
          : myTurn
            ? 'You’re on the clock'
            : `${onClock?.name ?? 'The other team'} picking`;
  const detail =
    draft.status === 'LIVE'
      ? myTurn
        ? `Pick ${nextPick}. Tap a golfer.`
        : myNext === undefined
          ? 'You have no picks left.'
          : wait === 1
            ? 'You pick next.'
            : `You pick in ${wait} picks.`
      : mine.name;

  const tabs: { id: Tab; label: string }[] = [
    { id: 'POOL', label: `Available ${draft.pool.length}` },
    { id: 'MINE', label: mine.name },
    { id: 'THEIRS', label: theirs.name },
  ];

  return (
    <div className="relative z-10 min-h-dvh max-w-xl mx-auto flex flex-col pb-10">
      <header className="sticky top-0 z-20 shadow-lg">
        {draft.mode === 'TEST' && (
          <p className="bg-bdt-gold text-black text-center text-sm font-bold py-1">
            Rehearsal: nothing is saved
          </p>
        )}
        {offline && (
          <p role="alert" className="bg-white text-black text-center text-sm font-bold py-1">
            Connection lost, retrying…
          </p>
        )}
        <div
          aria-live="polite"
          className={clsx('px-4 py-3 flex items-center justify-between gap-3', !myTurn && 'bg-bdt-panelAlt')}
          style={myTurn ? inkStyle(mine) : undefined}
        >
          <div className="min-w-0">
            <h1 className="font-display tracking-[0.04em] text-3xl leading-none">{heading}</h1>
            <p className="text-sm mt-1">{detail}</p>
          </div>
          <div className="shrink-0 text-right">
            <PickClock key={nextPick} draft={draft} offset={offset} className="text-4xl" />
            {clockStopped(draft) && <p className="text-xs">Clock stopped</p>}
          </div>
        </div>
        <div role="tablist" className="grid grid-cols-3 bg-bdt-panel border-b border-bdt-border">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={clsx(
                'py-3 px-2 text-sm font-semibold truncate border-b-4',
                tab === t.id ? 'text-white border-bdt-cream' : 'text-bdt-muted border-transparent',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {error && !chosen && (
        <p role="alert" className="m-3 rounded-sm bg-bdt-red text-white px-3 py-2">
          {error}
        </p>
      )}

      {tab === 'POOL' ? (
        <section className="p-3 flex flex-col gap-3">
          {newest && (
            <p className="text-sm text-bdt-muted">
              Last pick: <span className="text-bdt-cream">{newest.golfer.fullName}</span> to{' '}
              {newest.teamId === teamId ? 'your team' : theirs.name}
            </p>
          )}
          {draft.pool.length > 0 && (
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a golfer"
              aria-label="Find a golfer"
              // 16px: iOS zooms the page into anything smaller.
              className="w-full text-base bg-bdt-bg border border-bdt-border rounded-md px-4 py-3 text-white outline-none focus:border-bdt-cream"
            />
          )}
          <ul className="flex flex-col gap-2">
            {pool.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  disabled={!myTurn || busy}
                  onClick={() => {
                    setError(null);
                    setChoice(g.id);
                  }}
                  className={clsx(
                    'w-full min-h-16 text-left rounded-md border px-4 py-3 bg-bdt-panel',
                    myTurn ? 'border-bdt-cream active:bg-bdt-panelAlt' : 'border-bdt-border',
                  )}
                >
                  <span className="block text-lg font-semibold text-white">{g.fullName}</span>
                  <span className="block text-sm text-bdt-cream/80">{golferFacts(g).join(' · ')}</span>
                </button>
              </li>
            ))}
            {pool.length === 0 && (
              <li className="text-center text-bdt-muted py-8">
                {draft.pool.length ? 'Nobody by that name is available.' : 'Everyone has been drafted.'}
              </li>
            )}
          </ul>
        </section>
      ) : (
        <ol className="p-3 flex flex-col">
          {rosterOf(draft, tab === 'MINE' ? mine : theirs).map(({ golfer, label }) => (
            <li key={golfer.id} className="flex items-center gap-3 py-3 border-b border-bdt-border/60">
              <span
                className={clsx(
                  'w-8 text-center font-mono text-sm shrink-0',
                  label === 'C' ? 'rounded-sm bg-bdt-gold text-black font-bold' : 'text-bdt-muted',
                )}
              >
                {label}
              </span>
              <span className="flex-1 text-white font-semibold">{golfer.fullName}</span>
              <span className="font-mono text-bdt-cream">{golfer.handicapIndex}</span>
            </li>
          ))}
        </ol>
      )}

      {chosen && nextPick !== undefined && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Draft ${chosen.fullName}?`}
          className="fixed inset-0 z-30 flex items-end bg-black/70"
        >
          <div className="w-full max-w-xl mx-auto rounded-t-xl bg-bdt-panel border-t border-bdt-borderStrong p-5 pb-8 flex flex-col gap-4">
            <div className="text-center">
              <p className="text-bdt-cream/80">Pick {nextPick}</p>
              <p className="font-display tracking-[0.03em] text-5xl leading-none text-white my-2">
                {chosen.fullName}
              </p>
              <p className="text-sm text-bdt-cream">{golferFacts(chosen).join(' · ')}</p>
            </div>
            {error && (
              <p role="alert" className="rounded-sm bg-bdt-red text-white px-3 py-2 text-center">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => act({ action: 'pick', pickNo: nextPick, golferId: chosen.id })}
              className="rounded-md py-5 font-display tracking-[0.06em] text-2xl disabled:opacity-60"
              style={inkStyle(mine)}
            >
              {busy ? 'Sending…' : 'Confirm pick'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setChoice(null)}
              className="py-3 text-bdt-cream disabled:opacity-60"
            >
              Go back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
