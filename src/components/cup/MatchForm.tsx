'use client';

import { useState } from 'react';
import useSWR from 'swr';
import clsx from 'clsx';
import {
  CUP_FORMATS,
  KEY_MATCH_POINTS,
  MATCH_POINTS,
  formatCupDate,
  formatCupPoints,
  type CupMatchDTO,
  type MatchStage,
  type CupStateDTO,
  type RecentRoundDTO,
  type ViewerDTO,
} from '@/types/cup';

const INPUT =
  'w-full bg-bdt-bg border border-bdt-border rounded-sm px-3 py-2 text-white focus:border-bdt-red outline-none';
const LABEL = 'text-[10px] font-mono uppercase tracking-widest text-bdt-muted';
const OTHER = 'OTHER';

function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const loadRounds = async (url: string): Promise<RecentRoundDTO[]> => {
  const res = await fetch(url);
  // Only a shortcut for filling in the date and course; do without it.
  return res.ok ? (await res.json()).rounds : [];
};

export interface MatchPreset {
  sessionName: string;
  teeTime: string;
}

interface Props {
  state: CupStateDTO;
  viewer: ViewerDTO;
  stage: MatchStage;
  /** Where a new final-day match goes on the tee sheet. */
  preset?: MatchPreset;
  /** The match being reported or edited; omit to add a new one. */
  match?: CupMatchDTO;
  onSaved: () => void;
  onCancel: () => void;
}

/**
 * One form for a match, filled in after the round: who played, what, who won.
 * A player posts and corrects their own matches. Captains, the committee and
 * admins (`viewer.canReport`) can also schedule, set unusual points and delete.
 */
export function MatchForm({ state, viewer, stage, preset, match, onSaved, onCancel }: Props) {
  const { teams } = state;
  const full = viewer.canReport;
  const isFinalDay = stage === 'FINAL';
  // The final day is planned before it can be played.
  const canResult = !isFinalDay || Boolean(state.season?.finalStarted);
  const names = CUP_FORMATS.map((f) => f.label);
  const [game, setGame] = useState(
    !match ? (isFinalDay ? 'Shamble' : 'Singles') : names.includes(match.format) ? match.format : OTHER,
  );
  const [otherGame, setOtherGame] = useState(match && !names.includes(match.format) ? match.format : '');
  const [keyMatch, setKeyMatch] = useState(match?.keyMatch ?? false);
  const [points, setPoints] = useState(String(match?.points ?? MATCH_POINTS));
  const [selected, setSelected] = useState<Record<string, string>>(() => {
    if (match) {
      return Object.fromEntries(
        match.sides.flatMap((s) => s.players.map((p) => [p.golferId, s.teamId])),
      );
    }
    const own = teams.find((t) => t.members.some((m) => m.golferId === viewer.golferId));
    return own && viewer.golferId && !full ? { [viewer.golferId]: own.id } : {};
  });
  // A team id, 'HALVED' (tied), or null for "not played yet".
  const [result, setResult] = useState<string | null>(
    match?.status === 'FINAL' ? (match.winnerTeamId ?? 'HALVED') : null,
  );
  const [margin, setMargin] = useState(match?.margin ?? '');
  const [playDate, setPlayDate] = useState(
    match ? (match.playDate ?? '') : isFinalDay ? (state.season?.finalDate ?? '') : full ? '' : today(),
  );
  const [course, setCourse] = useState(match?.course ?? '');
  const [sessionName, setSessionName] = useState(match?.sessionName ?? preset?.sessionName ?? '');
  const [teeTime, setTeeTime] = useState(match?.teeTime ?? preset?.teeTime ?? '');
  const [notes, setNotes] = useState(match?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: rounds = [] } = useSWR('/api/cup/rounds', loadRounds, { revalidateOnFocus: false });

  const format = game === OTHER ? otherGame.trim() : game;
  const countFor = (teamId: string) => Object.values(selected).filter((id) => id === teamId).length;
  const hadKeyMatch = new Set(
    state.matches
      .filter((m) => m.keyMatch && m.id !== match?.id)
      .flatMap((m) => m.sides.flatMap((s) => s.players.map((p) => p.golferId))),
  );
  const nameOf = new Map(teams.flatMap((t) => t.members.map((m) => [m.golferId, m.fullName])));
  const suggestions = rounds
    .map((r) => ({ ...r, players: r.golferIds.filter((id) => selected[id]) }))
    .filter((r) => r.players.length > 0)
    .sort((x, y) => y.players.length - x.players.length || y.date.localeCompare(x.date))
    .slice(0, 3);
  const courses = [
    ...new Set([...rounds.map((r) => r.courseName), ...state.matches.map((m) => m.course ?? '')]),
  ].filter(Boolean);

  function togglePlayer(golferId: string, teamId: string) {
    if (!full && golferId === viewer.golferId) return; // Players post matches they were in.
    setSelected((prev) => {
      const next = { ...prev };
      if (next[golferId]) delete next[golferId];
      else next[golferId] = teamId;
      return next;
    });
  }

  function chooseKey(on: boolean) {
    setKeyMatch(on);
    setPoints(String(on ? KEY_MATCH_POINTS : MATCH_POINTS));
  }

  const pointsValue = Number(points);
  const missingSide = teams.find((t) => countFor(t.id) === 0);
  const problem = !format
    ? 'Name the game.'
    : !(pointsValue > 0)
      ? 'Points must be more than zero.'
      : result === null && !full
        ? 'Pick who won, or that it was tied.'
        : result !== null && missingSide
          ? `Pick who played for ${missingSide.name}.`
          : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (problem) {
      setError(problem);
      return;
    }
    const [a, b] = teams.map((t) => countFor(t.id));
    if (result !== null && a !== b && !confirm(`The sides are uneven (${a} against ${b}). Post it anyway?`)) return;

    setBusy(true);
    setError(null);
    const body = {
      format,
      keyMatch,
      points: pointsValue,
      players: Object.entries(selected).map(([golferId, teamId]) => ({ golferId, teamId })),
      result,
      margin: result && result !== 'HALVED' ? margin : null,
      // A result with no date was played today.
      playDate: playDate || (result !== null ? today() : null),
      course,
      sessionName,
      notes,
      ...(isFinalDay && full ? { teeTime: teeTime || null } : {}),
    };
    const send = async (allowRepeat: boolean) => {
      const res = await fetch(match ? `/api/cup/matches/${match.id}` : '/api/cup/matches', {
        method: match ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(match ? body : { ...body, stage, allowRepeat }),
      });
      return { res, json: await res.json().catch(() => ({})) };
    };
    try {
      let { res, json } = await send(false);
      if (json.code === 'ALREADY_POSTED') {
        if (!confirm(`${json.error} Was this a second match?`)) return;
        ({ res, json } = await send(true));
      }
      if (!res.ok) throw new Error(json.error ?? 'Could not save the match.');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the match.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!match) return;
    const what =
      match.status === 'FINAL'
        ? 'This removes the match and its points.'
        : 'This removes the match from the schedule.';
    if (!confirm(`Delete this match? ${what}`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/cup/matches/${match.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'Could not delete the match.');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the match.');
      setBusy(false);
    }
  }

  const choice = (on: boolean) =>
    clsx(
      'min-h-12 px-3 py-2 rounded-sm border font-semibold text-sm leading-tight',
      on ? 'bg-bdt-cream text-bdt-bg border-bdt-cream' : 'border-bdt-border text-bdt-cream hover:border-bdt-borderStrong',
    );
  // What a match is worth was settled when it was arranged.
  const worthLocked = !full && match !== undefined;

  return (
    <form onSubmit={save} className="bdt-card p-4 md:p-5 flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display tracking-[0.1em] text-2xl text-bdt-cream">
          {match ? (match.status === 'FINAL' ? 'Edit result' : canResult ? 'Post result' : 'Edit match') : isFinalDay ? 'Add to the final day' : full ? 'Add a match' : 'Post a result'}
        </h3>
        <button type="button" onClick={onCancel} className="text-sm text-bdt-muted hover:text-bdt-cream">
          Cancel
        </button>
      </div>

      {isFinalDay && full && (
        <div className="grid grid-cols-2 gap-4">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Session</span>
            <input
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="Morning"
              maxLength={40}
              className={`${INPUT} text-base`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Tee time</span>
            <input
              type="time"
              value={teeTime}
              onChange={(e) => setTeeTime(e.target.value)}
              className={`${INPUT} text-base`}
            />
          </label>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className={LABEL}>{canResult ? 'Who played' : 'Who is playing'}</span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {teams.map((team) => (
            <fieldset key={team.id} className="min-w-0">
              <legend
                className="font-display tracking-[0.08em] text-lg text-white pl-2 border-l-4 mb-2"
                style={{ borderColor: team.color }}
              >
                {team.name}
                <span className="ml-2 text-xs font-mono text-bdt-muted">{countFor(team.id)}</span>
              </legend>
              {team.members.length === 0 ? (
                <p className="text-sm text-bdt-muted">No players on this team yet.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {team.members.map((m) => {
                    const on = selected[m.golferId] === team.id;
                    return (
                      <button
                        key={m.golferId}
                        type="button"
                        aria-pressed={on}
                        onClick={() => togglePlayer(m.golferId, team.id)}
                        className={clsx(
                          'min-h-11 px-3 py-2 rounded-sm border text-sm text-left',
                          on ? 'text-white font-semibold' : 'border-bdt-border text-bdt-cream hover:border-bdt-borderStrong',
                        )}
                        style={on ? { backgroundColor: team.color, borderColor: team.color } : undefined}
                      >
                        {m.fullName}
                        {keyMatch && hadKeyMatch.has(m.golferId) && (
                          <span className="block text-xs opacity-80">Already had a Key Match</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </fieldset>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="flex flex-col gap-2">
          <span className={LABEL}>Game</span>
          <select value={game} onChange={(e) => setGame(e.target.value)} className={`${INPUT} min-h-12 text-base`}>
            {names.map((name) => (
              <option key={name}>{name}</option>
            ))}
            <option value={OTHER}>Something else…</option>
          </select>
          {game === OTHER && (
            <input
              value={otherGame}
              onChange={(e) => setOtherGame(e.target.value)}
              placeholder="Name of the game"
              maxLength={40}
              aria-label="Name of the game"
              className={`${INPUT} text-base`}
            />
          )}
        </label>
        <div className="flex flex-col gap-2">
          <span className={LABEL}>Worth</span>
          {worthLocked ? (
            <p className="text-bdt-cream">
              {keyMatch ? 'Key Match, ' : ''}
              {formatCupPoints(pointsValue)} {pointsValue === 1 ? 'point' : 'points'}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" aria-pressed={!keyMatch} onClick={() => chooseKey(false)} className={choice(!keyMatch)}>
                Regular, {MATCH_POINTS} point
              </button>
              <button type="button" aria-pressed={keyMatch} onClick={() => chooseKey(true)} className={choice(keyMatch)}>
                Key Match, {KEY_MATCH_POINTS} points
              </button>
            </div>
          )}
        </div>
      </div>

      {canResult && <div className="flex flex-col gap-2">
        <span className={LABEL}>Who won{full ? ' · leave unpicked to put it on the schedule' : ''}</span>
        <div className="grid grid-cols-3 gap-2">
          {[teams[0], null, teams[1]].map((team) => {
            const value = team ? team.id : 'HALVED';
            const on = result === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={on}
                onClick={() => setResult(on ? null : value)}
                className={clsx(choice(on), 'min-h-14', on && team && '!text-white')}
                style={on && team ? { backgroundColor: team.color, borderColor: team.color } : undefined}
              >
                {team ? team.name : 'Tied'}
              </button>
            );
          })}
        </div>
        {result !== null && result !== 'HALVED' && (
          <input
            value={margin}
            onChange={(e) => setMargin(e.target.value)}
            placeholder="Margin, e.g. 3&2 or 1 up (optional)"
            maxLength={20}
            aria-label="Margin (optional)"
            className={`${INPUT} text-base`}
          />
        )}
      </div>}

      {!isFinalDay && <div className="flex flex-col gap-3">
        {suggestions.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className={LABEL}>From their GHIN rounds</span>
            <div className="flex flex-wrap gap-2">
              {suggestions.map((r) => (
                <button
                  key={`${r.date}|${r.courseName}`}
                  type="button"
                  onClick={() => {
                    setPlayDate(r.date);
                    setCourse(r.courseName);
                  }}
                  className={clsx(choice(playDate === r.date && course === r.courseName), 'text-left')}
                >
                  {formatCupDate(r.date)}, {r.courseName}
                  <span className="block text-xs font-normal opacity-80">
                    {r.players.map((id) => nameOf.get(id)).join(', ')}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Date</span>
            <input
              type="date"
              value={playDate}
              onChange={(e) => setPlayDate(e.target.value)}
              className={`${INPUT} text-base`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Course</span>
            <input
              value={course}
              onChange={(e) => setCourse(e.target.value)}
              list="cup-courses"
              maxLength={80}
              className={`${INPUT} text-base`}
            />
            <datalist id="cup-courses">
              {courses.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
      </div>}

      <details open={Boolean(match && ((!isFinalDay && match.sessionName) || match.notes))}>
        <summary className="cursor-pointer text-sm text-bdt-muted hover:text-bdt-cream">
          {[full && 'points', !isFinalDay && 'session', 'notes'].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}
        </summary>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {full && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Points, if not the usual</span>
              <input
                type="number"
                inputMode="decimal"
                min="0.5"
                step="0.5"
                value={points}
                onChange={(e) => setPoints(e.target.value)}
                className={`${INPUT} text-base`}
              />
            </label>
          )}
          {!isFinalDay && <label className="flex flex-col gap-1">
            <span className={LABEL}>Session</span>
            <input
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="e.g. Member-guest"
              maxLength={40}
              className={`${INPUT} text-base`}
            />
          </label>}
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={LABEL}>Notes</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              rows={2}
              className={`${INPUT} text-base`}
            />
          </label>
        </div>
      </details>

      {error && (
        <p role="alert" className="rounded-sm bg-bdt-red text-white px-3 py-2">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="submit"
          disabled={busy}
          className="bg-bdt-red text-white px-6 py-3 font-semibold text-lg rounded-sm disabled:opacity-50 hover:bg-bdt-redDeep transition-colors"
        >
          {busy ? 'Saving…' : result !== null || !full ? 'Post result' : isFinalDay ? 'Save to the tee sheet' : 'Save to schedule'}
        </button>
        {match && full && (
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            className="text-sm text-bdt-muted hover:text-bdt-red disabled:opacity-50"
          >
            Delete match
          </button>
        )}
      </div>
    </form>
  );
}
