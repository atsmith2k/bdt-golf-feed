'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { BdtLogo } from '@/components/BdtLogo';
import type { DraftDTO, DraftPickDTO, DraftResponse, DraftTeamDTO } from '@/types/draft';
import {
  clockStopped,
  ConnectionDot,
  golferFacts,
  inkOn,
  inkStyle,
  PickClock,
  rosterOf,
  splitName,
  teamOnClock,
} from './parts';
import { requestJson, useDraft, useWakeLock } from './useDraft';

const REVEAL_MS = 6500;
const load = () => requestJson<DraftResponse>('/api/draft');
const pickKey = (p: DraftPickDTO) => `${p.pickNo}:${p.pickedAt}`;

/** Three rising notes. Browsers only allow sound after a click, hence the button. */
function playChime(audio: AudioContext) {
  [392, 523.25, 783.99].forEach((frequency, i) => {
    const at = audio.currentTime + i * 0.16;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = 'triangle';
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 1);
  });
}

/** The whole screen announces a pick for a few seconds. */
function Reveal({ pick, team }: { pick: DraftPickDTO; team: DraftTeamDTO }) {
  const [first, last] = splitName(pick.golfer.fullName);
  return (
    <div
      role="status"
      className="draft-reveal fixed inset-0 z-50 flex flex-col items-center justify-center gap-[2vh] p-6 text-center overflow-hidden"
      style={inkStyle(team)}
    >
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ background: 'radial-gradient(circle at 50% 40%, rgba(255,255,255,.16), rgba(0,0,0,.38))' }}
      />
      <div
        aria-hidden
        className="absolute font-display leading-none opacity-10 select-none"
        style={{ fontSize: '95vh' }}
      >
        {pick.pickNo}
      </div>
      <p
        className="draft-rise relative font-display tracking-[0.2em]"
        style={{ fontSize: 'clamp(1.25rem, 5vh, 4rem)' }}
      >
        PICK {pick.pickNo} · {team.name}
      </p>
      <p className="draft-slam relative font-display leading-[0.85]">
        <span className="block" style={{ fontSize: 'clamp(2rem, min(12vh, 10vw), 9rem)' }}>
          {first}
        </span>
        <span
          className="block"
          style={{ fontSize: `clamp(3rem, min(30vh, ${Math.min(24, 190 / last.length)}vw), 24rem)` }}
        >
          {last}
        </span>
      </p>
      <p
        className="draft-rise relative font-mono font-bold"
        style={{ fontSize: 'clamp(1rem, 3.2vh, 2.5rem)', animationDelay: '.5s' }}
      >
        {golferFacts(pick.golfer).join('  ·  ')}
      </p>
    </div>
  );
}

function TeamColumn({ draft, team, onClock }: { draft: DraftDTO; team: DraftTeamDTO; onClock: boolean }) {
  const roster = rosterOf(draft, team);
  const open = draft.upcoming.filter((u) => u.teamId === team.id);
  const newest = draft.picks[draft.picks.length - 1];
  return (
    <section
      aria-label={team.name}
      className={clsx(
        'flex flex-col min-h-0 rounded-md overflow-hidden border-2 bg-bdt-bg/70 transition-shadow duration-500',
      )}
      style={{
        borderColor: team.color,
        boxShadow: onClock ? `0 0 0 3px ${team.color}, 0 0 48px ${team.color}` : undefined,
      }}
    >
      <header className="px-4 py-[1.2vh] flex items-baseline justify-between gap-3" style={inkStyle(team)}>
        <h2
          className="font-display tracking-[0.06em] leading-none truncate"
          style={{ fontSize: 'clamp(1.5rem, min(5vh, 2.6vw), 4rem)' }}
        >
          {team.name}
        </h2>
        <span className="font-mono font-bold shrink-0" style={{ fontSize: 'clamp(.8rem, 2vh, 1.5rem)' }}>
          {roster.length}
        </span>
      </header>
      <ol className="draft-rows flex-1 min-h-0 px-3 py-[0.8vh]">
        {roster.map(({ golfer, label }) => (
          <li
            key={golfer.id}
            className={clsx(
              'flex items-center gap-3 min-h-0 px-1 border-b border-bdt-border/50',
              newest?.golfer.id === golfer.id && 'draft-newest',
            )}
            style={{ fontSize: 'clamp(1rem, min(2.9vh, 1.55vw), 2.4rem)' }}
          >
            <span
              className={clsx(
                'font-mono text-[0.68em] w-[2em] shrink-0 text-center',
                label === 'C' ? 'rounded-sm bg-bdt-gold text-black font-bold' : 'text-bdt-muted',
              )}
              title={label === 'C' ? 'Captain' : undefined}
            >
              {label}
            </span>
            <span className="font-semibold text-white truncate flex-1 leading-tight">{golfer.fullName}</span>
            <span className="font-mono text-[0.72em] text-bdt-cream shrink-0">{golfer.handicapIndex}</span>
          </li>
        ))}
        {open.map((u) => (
          <li
            key={u.pickNo}
            className="flex items-center gap-3 min-h-0 px-1 border-b border-bdt-border/30"
            style={{ fontSize: 'clamp(1rem, min(2.9vh, 1.55vw), 2.4rem)' }}
          >
            <span className="font-mono text-[0.68em] w-[2em] shrink-0 text-center text-bdt-muted/70">
              {u.pickNo}
            </span>
            <span aria-hidden className="flex-1 border-t border-dashed border-bdt-border" />
          </li>
        ))}
      </ol>
    </section>
  );
}

function Pool({ draft }: { draft: DraftDTO }) {
  return (
    <ul
      aria-label="Draft pool"
      className="draft-pool flex-1 min-h-0"
      style={{ '--pool-cols': draft.pool.length > 30 ? 4 : draft.pool.length > 8 ? 3 : 2 } as React.CSSProperties}
    >
      {draft.pool.map((g) => {
        const [first, last] = splitName(g.fullName);
        return (
          <li
            key={g.id}
            className="min-h-0 flex items-center justify-between gap-2 rounded-sm border border-bdt-borderStrong bg-gradient-to-b from-bdt-panelAlt to-bdt-panel px-3 py-1"
          >
            <span className="min-w-0 leading-none">
              <span
                className="block text-bdt-cream/80 truncate"
                style={{ fontSize: 'clamp(.75rem, min(1.7vh, .9vw), 1.2rem)' }}
              >
                {first}
              </span>
              <span
                className="block font-display tracking-wide text-white truncate"
                style={{ fontSize: 'clamp(1.35rem, min(4vh, 1.9vw), 2.9rem)' }}
              >
                {last}
              </span>
            </span>
            <span
              className="font-mono font-bold text-bdt-gold shrink-0"
              style={{ fontSize: 'clamp(.9rem, min(2.5vh, 1.25vw), 1.8rem)' }}
            >
              {g.handicapIndex}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Once it is over: every pick in order, in place of the empty pool. */
function PickList({ draft }: { draft: DraftDTO }) {
  return (
    <ol className="draft-pool flex-1 min-h-0" style={{ '--pool-cols': 2 } as React.CSSProperties}>
      {draft.picks.map((p) => {
        const team = draft.teams.find((t) => t.id === p.teamId)!;
        return (
          <li
            key={p.pickNo}
            className="min-h-0 flex items-center gap-3 rounded-sm px-3 font-semibold"
            style={{ ...inkStyle(team), fontSize: 'clamp(1rem, min(2.5vh, 1.3vw), 2rem)' }}
          >
            <span className="font-mono text-[0.8em] w-[1.6em]">{p.pickNo}</span>
            <span className="truncate">{p.golfer.fullName}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The strip under the header: who is picking, the clock and who is next. */
function ClockBar({ draft, offset }: { draft: DraftDTO; offset: number }) {
  const team = teamOnClock(draft);
  const big = { fontSize: 'clamp(1.6rem, min(7vh, 4vw), 6rem)' };

  if (draft.status === 'COMPLETE' || !team) {
    return (
      <div className="rounded-md bg-bdt-gold text-black text-center py-[1.5vh] font-display tracking-[0.12em]" style={big}>
        The teams are set
      </div>
    );
  }
  const lobby = draft.status === 'LOBBY';
  return (
    <div
      aria-live="polite"
      className="rounded-md px-5 py-[1.2vh] flex flex-wrap items-center justify-between gap-x-8 gap-y-2"
      style={inkStyle(team)}
    >
      <div className="min-w-0 leading-none">
        <p className="font-mono font-bold" style={{ fontSize: 'clamp(.85rem, 2.2vh, 1.6rem)' }}>
          {lobby
            ? 'Starting soon. First pick:'
            : `Round ${Math.ceil(draft.upcoming[0].pickNo / 2)} · Pick ${draft.upcoming[0].pickNo} of ${draft.upcoming[draft.upcoming.length - 1].pickNo}`}
        </p>
        <p className="font-display tracking-[0.04em] mt-[0.6vh]" style={big}>
          {lobby ? team.name : draft.status === 'PAUSED' ? 'Draft paused' : `${team.name} on the clock`}
        </p>
      </div>
      <div className="flex items-center gap-8">
        {draft.upcoming.length > 1 && (
          <div className="hidden md:block">
            <p className="font-mono font-bold mb-1" style={{ fontSize: 'clamp(.75rem, 1.7vh, 1.2rem)' }}>
              Up next
            </p>
            <ol className="flex gap-1.5">
              {draft.upcoming.slice(1, 6).map((u) => {
                const next = draft.teams.find((t) => t.id === u.teamId)!;
                return (
                  <li
                    key={u.pickNo}
                    title={next.name}
                    className="font-mono font-bold rounded-sm border-2 border-white/80 text-center"
                    style={{
                      background: next.color,
                      color: inkOn(next.color),
                      fontSize: 'clamp(.9rem, 2.4vh, 1.7rem)',
                      minWidth: '2.2em',
                      padding: '.15em .3em',
                    }}
                  >
                    {u.pickNo}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        {draft.secondsPerPick !== null && !lobby && (
          <div className="text-right">
            <span style={{ fontSize: 'clamp(2.25rem, 10vh, 8rem)' }}>
              <PickClock key={draft.upcoming[0].pickNo} draft={draft} offset={offset} />
            </span>
            {clockStopped(draft) && (
              <p className="font-mono font-bold" style={{ fontSize: 'clamp(.75rem, 1.7vh, 1.2rem)' }}>
                Clock stopped
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const TOOL =
  'text-xs font-mono text-bdt-muted hover:text-bdt-cream border border-bdt-border rounded-sm px-2 py-1 transition-colors';

export function PresentationScreen() {
  const [reveal, setReveal] = useState<DraftPickDTO | null>(null);
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const onChange = useCallback((next: DraftResponse, previous: DraftResponse | null) => {
    const before = previous?.draft;
    const latest = next.draft?.picks.at(-1);
    // Only a pick made while this screen was watching: not on first load, and
    // not the older pick that is on top again after an undo.
    if (!before || before.id !== next.draft?.id) return;
    const isNew = latest && !before.picks.some((p) => pickKey(p) === pickKey(latest));
    if (isNew) {
      setReveal(latest);
      if (audio.current) playChime(audio.current);
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setReveal(null), REVEAL_MS);
    }
  }, []);
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const { data, offset, offline } = useDraft(load, onChange);
  useWakeLock();

  function toggleSound() {
    if (audio.current) {
      void audio.current.close();
      audio.current = null;
      setSound(false);
    } else {
      audio.current = new AudioContext();
      playChime(audio.current);
      setSound(true);
    }
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  const draft = data?.draft ?? null;
  const onClock = draft && draft.status !== 'LOBBY' ? teamOnClock(draft) : undefined;
  // An undone pick must not stay announced.
  const shown = reveal && draft?.picks.some((p) => pickKey(p) === pickKey(reveal)) ? reveal : null;

  return (
    <div className="relative z-10 min-h-dvh lg:h-dvh lg:overflow-hidden flex flex-col gap-[1.4vh] p-3 lg:p-[1.6vh]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 min-w-0">
          <BdtLogo className="h-[7vh] min-h-10 w-auto" />
          <h1
            className="font-display tracking-[0.1em] leading-none text-bdt-cream"
            style={{ fontSize: 'clamp(1.5rem, 5vh, 4rem)' }}
          >
            {draft ? `${draft.seasonName} draft` : 'BDT Ryder Cup draft'}
          </h1>
          {draft?.mode === 'TEST' && (
            <span className="rounded-sm bg-bdt-gold text-black font-bold px-3 py-1 text-sm">
              Rehearsal: nothing is saved
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {offline && (
            <span role="alert" className="rounded-sm bg-bdt-red text-white font-bold px-3 py-1 text-sm">
              Connection lost, retrying…
            </span>
          )}
          {draft &&
            draft.status !== 'COMPLETE' &&
            draft.teams.map((t) => (
              <span key={t.id} className="text-xs font-mono text-bdt-cream">
                <ConnectionDot on={t.connected} label={t.name} />
                <span className="sr-only">{t.connected ? ' connected' : ' not connected'}</span>
              </span>
            ))}
          <button type="button" onClick={toggleSound} className={TOOL} aria-pressed={sound}>
            {sound ? 'Sound on' : 'Sound off'}
          </button>
          <button type="button" onClick={toggleFullscreen} className={clsx(TOOL, 'hidden md:block')}>
            Full screen
          </button>
        </div>
      </header>

      {!draft ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-6 text-center">
          <BdtLogo className="h-[35vh] w-auto" />
          <p className="font-display tracking-[0.1em] text-bdt-cream" style={{ fontSize: 'clamp(1.75rem, 6vh, 5rem)' }}>
            {data ? 'The draft has not opened yet' : offline ? 'Trying to connect…' : 'Loading…'}
          </p>
          {data && <p className="text-bdt-muted">Leave this open. It appears here by itself.</p>}
        </div>
      ) : (
        <>
          <ClockBar draft={draft} offset={offset} />
          <main className="flex-1 min-h-0 grid gap-[1.4vh] lg:grid-cols-[1fr_1.55fr_1fr] lg:grid-rows-[minmax(0,1fr)]">
            <TeamColumn draft={draft} team={draft.teams[0]} onClock={onClock?.id === draft.teams[0].id} />
            <section className="order-first lg:order-none flex flex-col min-h-0 gap-[1vh]">
              <h2
                className="font-display tracking-[0.1em] text-bdt-cream leading-none"
                style={{ fontSize: 'clamp(1.25rem, 3.4vh, 2.5rem)' }}
              >
                {draft.status === 'COMPLETE' ? 'Every pick' : `Available · ${draft.pool.length}`}
              </h2>
              {draft.status === 'COMPLETE' ? <PickList draft={draft} /> : <Pool draft={draft} />}
            </section>
            <TeamColumn draft={draft} team={draft.teams[1]} onClock={onClock?.id === draft.teams[1].id} />
          </main>
          {shown && (
            <Reveal
              key={pickKey(shown)}
              pick={shown}
              team={draft.teams.find((t) => t.id === shown.teamId)!}
            />
          )}
        </>
      )}
    </div>
  );
}
