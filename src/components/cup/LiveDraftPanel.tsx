'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import qrcode from 'qrcode-generator';
import { clockStopped, ConnectionDot, PickClock, teamOnClock } from '@/components/draft/parts';
import { requestJson, useDraft } from '@/components/draft/useDraft';
import type { DraftOrder } from '@/lib/draftOrder';
import { soundForPick, soundTitle, soundUrl } from '@/lib/draftSounds';
import type { DraftAction } from '@/lib/services/draft';
import type { AdminDraftResponse, DraftDTO, DraftMode, DraftTeamDTO } from '@/types/draft';
import type { CupTeamDTO } from '@/types/cup';

const URL = '/api/cup/admin/draft';
const load = () => requestJson<AdminDraftResponse>(URL);

const LABEL = 'text-[10px] font-mono uppercase tracking-widest text-bdt-muted';
const SELECT =
  'bg-bdt-bg border border-bdt-border rounded-sm px-3 py-2 text-white text-sm disabled:opacity-60';
const PRIMARY =
  'bg-bdt-red text-white px-4 py-2 font-semibold rounded-sm hover:bg-bdt-redDeep disabled:opacity-50 transition-colors';
const SECONDARY =
  'border border-bdt-cream text-bdt-cream px-4 py-2 rounded-sm hover:bg-bdt-cream hover:text-bdt-bg disabled:opacity-50 transition-colors';
const QUIET =
  'border border-bdt-border text-bdt-cream px-3 py-1.5 text-sm rounded-sm hover:bg-bdt-border/40 disabled:opacity-50 transition-colors';

const CLOCKS = [
  [null, 'No clock'],
  [30, '30 seconds'],
  [60, '1 minute'],
  [90, '90 seconds'],
  [120, '2 minutes'],
  [180, '3 minutes'],
  [300, '5 minutes'],
] as const;

interface Settings {
  firstTeamId: string;
  order: DraftOrder;
  secondsPerPick: number | null;
}

function SettingsFields({
  teams,
  value,
  orderLocked,
  disabled,
  onChange,
}: {
  teams: { id: string; name: string }[];
  value: Settings;
  orderLocked: boolean;
  disabled: boolean;
  onChange: (next: Settings) => void;
}) {
  return (
    <div className="flex flex-wrap gap-4">
      <label className="flex flex-col gap-1">
        <span className={LABEL}>First pick</span>
        <select
          value={value.firstTeamId}
          disabled={orderLocked || disabled}
          onChange={(e) => onChange({ ...value, firstTeamId: e.target.value })}
          className={SELECT}
        >
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>Order</span>
        <select
          value={value.order}
          disabled={orderLocked || disabled}
          onChange={(e) => onChange({ ...value, order: e.target.value as DraftOrder })}
          className={SELECT}
        >
          <option value="SNAKE">Snake (1-2, 2-1)</option>
          <option value="ALTERNATE">Alternating (1-2, 1-2)</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>Time per pick</span>
        <select
          value={value.secondsPerPick ?? ''}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...value, secondsPerPick: e.target.value ? Number(e.target.value) : null })
          }
          className={SELECT}
        >
          {CLOCKS.map(([seconds, label]) => (
            <option key={label} value={seconds ?? ''}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(text);
    code.make();
    const n = code.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (code.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    }
    return { size: n + 8, path: d };
  }, [text]);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="Join code"
      shapeRendering="crispEdges"
      className="w-40 h-40 bg-white rounded-sm shrink-0"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

function TeamLink({
  team,
  token,
  claimed,
  busy,
  onNewLink,
}: {
  team: DraftTeamDTO;
  token: string;
  claimed: boolean;
  busy: boolean;
  onNewLink: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/draft/captain#${token}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('Copy this link:', link);
    }
  }
  return (
    <div className="flex flex-wrap gap-4 border-l-4 pl-4" style={{ borderColor: team.color }}>
      <QrCode text={link} />
      <div className="flex flex-col items-start gap-2 min-w-0">
        <h4 className="text-lg font-semibold text-white">{team.name}</h4>
        <p className="text-sm text-bdt-cream">
          <ConnectionDot
            on={team.connected}
            label={team.connected ? 'Connected' : claimed ? 'Joined, not connected now' : 'Nobody has joined'}
          />
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={copy} className={QUIET}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <button type="button" onClick={onNewLink} disabled={busy} className={QUIET}>
            New link
          </button>
        </div>
      </div>
    </div>
  );
}

/** What each pick will sound like, to check before the day. Plays on this device only. */
function PickSoundList({ total }: { total: number }) {
  const player = useRef<HTMLAudioElement | null>(null);
  return (
    <details>
      <summary className="cursor-pointer text-sm text-bdt-cream">Pick sounds: hear them here</summary>
      <p className="mt-2 text-sm text-bdt-muted">
        They play on the presentation screen once someone clicks “Turn on sound” there.
      </p>
      <ol className="mt-3 flex flex-wrap gap-2">
        {Array.from({ length: total }, (_, i) => {
          const name = soundForPick(i + 1, total - i - 1);
          return (
            <li key={i}>
              <button
                type="button"
                className={QUIET}
                onClick={() => {
                  player.current?.pause();
                  player.current = new Audio(soundUrl(name));
                  void player.current.play().catch(() => {});
                }}
              >
                {i + 1}. {soundTitle(name)}
              </button>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/** "1:30" or "90" -> 90, or null when it is not a time. */
function parseClock(text: string): number | null {
  const match = /^(?:(\d{1,2}):([0-5]\d)|(\d{1,4}))$/.exec(text.trim());
  if (!match) return null;
  const seconds = match[3] !== undefined ? Number(match[3]) : Number(match[1]) * 60 + Number(match[2]);
  return seconds <= 3600 ? seconds : null;
}

const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Run the pick clock by hand. Picks are never blocked by it. */
function ClockControls({
  draft,
  pickNo,
  offset,
  busy,
  act,
}: {
  draft: DraftDTO;
  pickNo: number;
  offset: number;
  busy: boolean;
  act: (action: DraftAction) => void;
}) {
  const [text, setText] = useState('');
  const draftId = draft.id;
  const full = draft.secondsPerPick;
  if (full === null) {
    return (
      <p className="text-sm text-bdt-muted">This draft has no clock. Choose a time per pick below to use one.</p>
    );
  }
  const stopped = clockStopped(draft);
  const paused = draft.status === 'PAUSED';
  const typed = parseClock(text);
  return (
    <section aria-label="Pick clock" className="rounded-sm border border-bdt-border p-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <span className="min-w-28 text-5xl text-white">
          <PickClock key={pickNo} draft={draft} offset={offset} />
        </span>
        {paused ? (
          <span className="text-bdt-cream">Stopped while the draft is paused</span>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => act({ action: 'runClock', draftId, running: stopped })}
            className={stopped ? PRIMARY : SECONDARY}
          >
            {stopped ? 'Start clock' : 'Stop clock'}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => act({ action: 'setClock', draftId, pickNo, change: 'set', seconds: full })}
          className={SECONDARY}
        >
          Rewind to {clockText(full)}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {[-30, -10, 10, 30, 60].map((seconds) => (
          <button
            key={seconds}
            type="button"
            disabled={busy}
            aria-label={`${seconds < 0 ? 'Take off' : 'Add'} ${Math.abs(seconds)} seconds`}
            onClick={() => act({ action: 'setClock', draftId, pickNo, change: 'add', seconds })}
            className={QUIET}
          >
            {seconds < 0 ? '−' : '+'}
            {clockText(Math.abs(seconds))}
          </button>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed === null) return;
            act({ action: 'setClock', draftId, pickNo, change: 'set', seconds: typed });
            setText('');
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="1:30"
            aria-label="Set the clock to (minutes:seconds)"
            className={`${SELECT} w-20`}
          />
          <button type="submit" disabled={busy || typed === null} className={QUIET}>
            Set clock
          </button>
        </form>
      </div>
      <p className="text-sm text-bdt-muted">
        Captains can still pick while the clock is stopped, and it stays stopped for the next pick until
        you start it. To stop picks as well, pause the draft.
      </p>
    </section>
  );
}

function OpenForm({
  teams,
  busy,
  onOpen,
}: {
  teams: CupTeamDTO[];
  busy: boolean;
  onOpen: (mode: DraftMode, settings: Settings) => void;
}) {
  const [settings, setSettings] = useState<Settings>({
    firstTeamId: teams[0].id,
    order: 'SNAKE',
    secondsPerPick: 120,
  });
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-bdt-cream max-w-prose">
        Each team joins from one phone with its own link, and the picks show on the presentation
        screen as they are made. Run a rehearsal first: it works the same way with the same golfers,
        but saves nothing to the teams.
      </p>
      <SettingsFields teams={teams} value={settings} orderLocked={false} disabled={busy} onChange={setSettings} />
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => onOpen('TEST', settings)} className={SECONDARY}>
          Open a rehearsal
        </button>
        <button type="button" disabled={busy} onClick={() => onOpen('REAL', settings)} className={PRIMARY}>
          Open the real draft
        </button>
      </div>
    </div>
  );
}

const STATUS = {
  LOBBY: 'Waiting to start',
  LIVE: 'Running',
  PAUSED: 'Paused',
  COMPLETE: 'Finished',
} as const;

function Controls({
  draft,
  seats,
  offset,
  busy,
  act,
}: {
  draft: DraftDTO;
  seats: AdminDraftResponse['seats'];
  offset: number;
  busy: boolean;
  act: (action: DraftAction) => void;
}) {
  const [pickFor, setPickFor] = useState('');
  const [autoPick, setAutoPick] = useState(false);
  const draftId = draft.id;
  const isTest = draft.mode === 'TEST';
  const onClock = teamOnClock(draft);
  const nextPick = draft.upcoming[0]?.pickNo;
  const lastPick = draft.picks[draft.picks.length - 1];
  const live = draft.status === 'LIVE';
  const chosen = draft.pool.find((g) => g.id === pickFor);

  // Lets one person with one phone rehearse against somebody.
  const standIn = isTest && autoPick && live && onClock !== undefined && !onClock.connected;
  useEffect(() => {
    if (!standIn || nextPick === undefined) return;
    const timer = setTimeout(() => act({ action: 'randomPick', draftId, pickNo: nextPick }), 2500);
    return () => clearTimeout(timer);
  }, [standIn, nextPick, draftId, act]);

  function start() {
    const missing = draft.teams.filter((t) => !t.connected).map((t) => t.name);
    if (
      !isTest &&
      !confirm(
        missing.length
          ? `${missing.join(' and ')} not connected yet. Start the real draft anyway?`
          : 'Start the real draft? Each pick puts the golfer on the team.',
      )
    )
      return;
    act({ action: 'start', draftId });
  }
  function reset() {
    if (
      draft.picks.length &&
      !confirm(
        isTest
          ? 'Clear the rehearsal picks and go back to the start?'
          : `Undo all ${draft.picks.length} picks and take those golfers off their teams?`,
      )
    )
      return;
    act({ action: 'reset', draftId });
  }
  function close() {
    const question = isTest
      ? 'End the rehearsal? Its links stop working.'
      : draft.status === 'COMPLETE'
        ? 'Close the draft? The teams stay as they are, and the presentation screen goes blank.'
        : draft.picks.length
          ? 'Close the draft before it is finished? The picks so far stand, and you carry on by hand on the manual board.'
          : 'Close the draft? Its links stop working.';
    if (confirm(question)) act({ action: 'close', draftId });
  }

  return (
    <div className="flex flex-col gap-6">
      <div
        className={clsx(
          'flex flex-wrap items-center justify-between gap-4 rounded-sm border px-4 py-3',
          isTest ? 'border-bdt-gold' : 'border-bdt-red',
        )}
      >
        <div>
          <p className="font-semibold text-white text-lg">
            {isTest ? 'Rehearsal' : 'Real draft'}: {STATUS[draft.status]}
          </p>
          <p className="text-sm text-bdt-cream">
            {draft.status === 'COMPLETE' || !onClock
              ? `${draft.picks.length} picks made`
              : `Pick ${nextPick}: ${onClock.name}`}
          </p>
        </div>
        <a href="/draft" target="_blank" rel="noreferrer" className={SECONDARY}>
          Open presentation screen
        </a>
      </div>

      <div className="flex flex-wrap gap-3">
        {draft.status === 'LOBBY' && (
          <button type="button" disabled={busy} onClick={start} className={PRIMARY}>
            Start the {isTest ? 'rehearsal' : 'draft'}
          </button>
        )}
        {live && (
          <button type="button" disabled={busy} onClick={() => act({ action: 'pause', draftId })} className={SECONDARY}>
            Pause draft
          </button>
        )}
        {draft.status === 'PAUSED' && (
          <button type="button" disabled={busy} onClick={() => act({ action: 'resume', draftId })} className={PRIMARY}>
            Resume draft
          </button>
        )}
        {lastPick && (
          <button
            type="button"
            disabled={busy}
            onClick={() => act({ action: 'undo', draftId, pickNo: lastPick.pickNo })}
            className={SECONDARY}
          >
            Undo pick {lastPick.pickNo} ({lastPick.golfer.fullName})
          </button>
        )}
        {draft.status !== 'LOBBY' && (
          <button type="button" disabled={busy} onClick={reset} className={QUIET}>
            Start over
          </button>
        )}
        {!live && (
          <button type="button" disabled={busy} onClick={close} className={QUIET}>
            {isTest ? 'End rehearsal' : 'Close draft'}
          </button>
        )}
      </div>

      {(live || draft.status === 'PAUSED') && nextPick !== undefined && (
        <ClockControls draft={draft} pickNo={nextPick} offset={offset} busy={busy} act={act} />
      )}

      {live && onClock && nextPick !== undefined && (
        <div className="flex flex-col gap-3">
          <h3 className="font-semibold text-white">Pick for {onClock.name}</h3>
          <p className="text-sm text-bdt-muted">
            For a captain whose phone has died, or who calls the pick out.
          </p>
          <div className="flex flex-wrap gap-3">
            <select
              value={chosen ? pickFor : ''}
              onChange={(e) => setPickFor(e.target.value)}
              aria-label="Golfer"
              className={SELECT}
            >
              <option value="">Choose a golfer</option>
              {draft.pool.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.fullName} ({g.handicapIndex})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || !chosen}
              onClick={() => act({ action: 'pick', draftId, pickNo: nextPick, golferId: pickFor })}
              className={SECONDARY}
            >
              Make pick {nextPick}
            </button>
            {isTest && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act({ action: 'randomPick', draftId, pickNo: nextPick })}
                className={QUIET}
              >
                Random pick
              </button>
            )}
          </div>
        </div>
      )}

      {isTest && draft.status !== 'COMPLETE' && (
        <label className="flex items-center gap-2 text-sm text-bdt-cream">
          <input type="checkbox" checked={autoPick} onChange={(e) => setAutoPick(e.target.checked)} />
          Pick at random for a team with no phone connected (keep this page open)
        </label>
      )}

      <PickSoundList total={draft.picks.length + draft.pool.length} />

      {draft.status !== 'COMPLETE' && (
        <>
          <div className="flex flex-col gap-3">
            <h3 className="font-semibold text-white">Join links</h3>
            <p className="text-sm text-bdt-muted max-w-prose">
              Private to each team: whoever has the link can pick for it. One phone holds the seat
              at a time, and opening the link on another phone can move it there.
            </p>
            <div className="grid gap-6 lg:grid-cols-2">
              {draft.teams.map((team) => {
                const seat = seats.find((s) => s.teamId === team.id);
                return (
                  seat && (
                    <TeamLink
                      key={team.id}
                      team={team}
                      token={seat.token}
                      claimed={seat.claimed}
                      busy={busy}
                      onNewLink={() => {
                        if (confirm(`Make a new link for ${team.name}? The old one stops working.`)) {
                          act({ action: 'newLink', draftId, teamId: team.id });
                        }
                      }}
                    />
                  )
                );
              })}
            </div>
          </div>
          <SettingsFields
            teams={draft.teams}
            value={draft}
            orderLocked={draft.picks.length > 0}
            disabled={busy}
            onChange={({ firstTeamId, order, secondsPerPick }) =>
              act({ action: 'settings', draftId, firstTeamId, order, secondsPerPick })
            }
          />
        </>
      )}
    </div>
  );
}

/**
 * Run the live draft: rehearse it, hand out the join links, start it and step
 * in when something goes wrong. `children` is the manual board, offered only
 * while no live draft could disagree with it.
 */
export function LiveDraftPanel({
  teams,
  onChanged,
  children,
}: {
  teams: CupTeamDTO[];
  /** The draft changed, so team lists elsewhere on the page are out of date. */
  onChanged: () => void;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onChange = useCallback(
    (next: AdminDraftResponse, previous: AdminDraftResponse | null) => {
      const stamp = (r: AdminDraftResponse) => `${r.draft?.id}:${r.draft?.version}`;
      if (previous && stamp(next) !== stamp(previous)) onChanged();
    },
    [onChanged],
  );
  const { data, offset, offline, refused, send } = useDraft(load, onChange);

  const act = useCallback(
    async (action: DraftAction) => {
      setBusy(true);
      setError(null);
      try {
        await send(() =>
          requestJson<AdminDraftResponse>(URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(action),
          }),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'That did not save.');
      } finally {
        setBusy(false);
      }
    },
    [send],
  );

  if (teams.length !== 2) {
    return <p className="text-sm text-bdt-muted">Create the season and its teams first.</p>;
  }
  const problem = error ?? refused ?? (offline ? 'Connection lost, retrying…' : null);

  return (
    <div className="flex flex-col gap-4">
      {problem && (
        <p role="alert" className="rounded-sm bg-bdt-red text-white px-3 py-2 text-sm">
          {problem}
        </p>
      )}
      {!data ? (
        !problem && <p className="text-sm text-bdt-muted">Loading…</p>
      ) : data.draft ? (
        <Controls
          key={data.draft.id}
          draft={data.draft}
          seats={data.seats}
          offset={offset}
          busy={busy}
          act={act}
        />
      ) : (
        <OpenForm
          teams={teams}
          busy={busy}
          onOpen={(mode, settings) => act({ action: 'create', mode, ...settings })}
        />
      )}
      {data && data.draft?.mode !== 'REAL' && (
        <details className="border-t border-bdt-border pt-4">
          <summary className="cursor-pointer text-sm text-bdt-cream">
            Manual board: record real picks from this page only
          </summary>
          <div className="mt-4">{children}</div>
        </details>
      )}
    </div>
  );
}
