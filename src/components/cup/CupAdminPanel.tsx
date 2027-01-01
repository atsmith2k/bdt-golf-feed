'use client';

import { useCallback, useState } from 'react';
import useSWR from 'swr';
import {
  DEFAULT_TEAM_COLORS,
  type CupAdminGolferDTO,
  type CupStateDTO,
} from '@/types/cup';
import { DraftBoard } from './DraftBoard';
import { DuesPanel } from './DuesPanel';
import { FinalDayAdmin } from './FinalDayAdmin';
import { LiveDraftPanel } from './LiveDraftPanel';

const fetcher = async (url: string) => {
  const res = await fetch(url);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
};

const INPUT =
  'bg-bdt-bg border border-bdt-border rounded-sm px-3 py-2 text-white focus:border-bdt-red outline-none';
const LABEL = 'text-[10px] font-mono uppercase tracking-widest text-bdt-muted';
const OUTLINE_BUTTON =
  'border border-bdt-cream text-bdt-cream px-2 py-1 text-xs font-mono rounded-sm disabled:opacity-50 hover:bg-bdt-cream hover:text-bdt-bg transition-colors';

type Message = { kind: 'ok' | 'err'; text: string };

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

interface TeamDraft {
  name: string;
  color: string;
  /** Two slots; an empty string is "nobody". */
  captainIds: [string, string];
}

function SeasonForm({
  state,
  golfers,
  onSaved,
}: {
  state: CupStateDTO;
  golfers: CupAdminGolferDTO[];
  onSaved: (message: Message) => void;
}) {
  const [name, setName] = useState(state.season?.name ?? `${new Date().getFullYear()} BDT Ryder Cup`);
  const [teams, setTeams] = useState<TeamDraft[]>(() =>
    [0, 1].map((i) => ({
      // A team without a name shows a stand-in; the field stays empty.
      name: state.teams[i] && !state.teams[i].nameTbd ? state.teams[i].name : '',
      color: state.teams[i]?.color ?? DEFAULT_TEAM_COLORS[i],
      captainIds: [state.teams[i]?.captainIds[0] ?? '', state.teams[i]?.captainIds[1] ?? ''],
    })),
  );
  const [busy, setBusy] = useState(false);

  function patchTeam(i: number, patch: Partial<TeamDraft>) {
    setTeams((prev) => prev.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  }

  async function save(startNew: boolean) {
    if (
      startNew &&
      !confirm(
        'Start a new season? The current season is closed and kept; the new one starts at 0–0 with no players.',
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await send('/api/cup/admin/season', 'PUT', {
        name,
        teams: teams.map((t) => ({
          name: t.name,
          color: t.color,
          captainIds: t.captainIds.filter(Boolean),
        })),
        startNew,
      });
      onSaved({ kind: 'ok', text: startNew ? 'New season started.' : 'Season saved.' });
    } catch (err) {
      onSaved({ kind: 'err', text: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setBusy(false);
    }
  }

  const incomplete = !name.trim();
  const chosen = teams.flatMap((t) => t.captainIds).filter(Boolean);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
      className="flex flex-col gap-4"
    >
      <div>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Season name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={INPUT} />
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {teams.map((team, i) => (
          <fieldset key={i} className="flex flex-col gap-2 border border-bdt-border rounded-sm p-3 min-w-0">
            <legend className={`${LABEL} px-1`}>Team {i + 1}</legend>
            <div className="flex gap-2">
              <input
                value={team.name}
                onChange={(e) => patchTeam(i, { name: e.target.value })}
                placeholder="Name to be decided"
                aria-label={`Team ${i + 1} name`}
                maxLength={40}
                className={`${INPUT} flex-1 min-w-0`}
              />
              <input
                type="color"
                value={team.color}
                onChange={(e) => patchTeam(i, { color: e.target.value })}
                aria-label={`Team ${i + 1} colour`}
                className="h-10 w-12 shrink-0 bg-bdt-bg border border-bdt-border rounded-sm p-1"
              />
            </div>
            <p className="text-xs text-bdt-muted">
              Leave the name empty until it is decided. The team is called after its captains in
              the meantime, and a captain can name it from the Ryder Cup page.
            </p>
            {[0, 1].map((slot) => (
              <label key={slot} className="flex flex-col gap-1">
                <span className={LABEL}>{slot === 0 ? 'Captain' : 'Second captain (optional)'}</span>
                <select
                  value={team.captainIds[slot]}
                  onChange={(e) => {
                    const next: [string, string] = [...team.captainIds];
                    next[slot] = e.target.value;
                    patchTeam(i, { captainIds: next });
                  }}
                  className={INPUT}
                >
                  <option value="">{slot === 0 ? 'No captain yet' : 'None'}</option>
                  {golfers
                    .filter((g) => g.active || team.captainIds[slot] === g.id)
                    .map((g) => (
                      <option
                        key={g.id}
                        value={g.id}
                        // One captaincy each: taken everywhere but in this slot.
                        disabled={chosen.includes(g.id) && team.captainIds[slot] !== g.id}
                      >
                        {g.fullName}{!g.active ? ' (Inactive)' : ''}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          </fieldset>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy || incomplete}
          className="bg-bdt-red text-white px-4 py-2 font-display tracking-[0.2em] text-sm rounded-sm disabled:opacity-50 hover:bg-bdt-redDeep transition-colors"
        >
          {busy ? 'Saving…' : state.season ? 'Save season' : 'Create season'}
        </button>
        {state.season && (
          <button
            type="button"
            onClick={() => save(true)}
            disabled={busy || incomplete}
            className={OUTLINE_BUTTON}
          >
            Start a new season with these teams
          </button>
        )}
      </div>
    </form>
  );
}

function GolferRow({
  golfer,
  teams,
  onChanged,
}: {
  golfer: CupAdminGolferDTO;
  teams: CupStateDTO['teams'];
  onChanged: (message: Message) => void;
}) {
  const [email, setEmail] = useState(golfer.email ?? '');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    try {
      onChanged({ kind: 'ok', text: await action() });
    } catch (err) {
      onChanged({ kind: 'err', text: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }

  const access = (body: unknown) => send(`/api/cup/admin/golfers/${golfer.id}`, 'PATCH', body);
  const isCaptain = teams.some((t) => t.captainIds.includes(golfer.id));
  const role = golfer.role !== 'ADMIN' && isCaptain ? 'CAPTAIN' : golfer.role;

  function changeRole(next: string) {
    const ends = isCaptain && (next === 'PLAYER' || next === 'COMMITTEE');
    if (ends && !confirm(`${golfer.fullName} will no longer be a captain, but stays on the team. Continue?`)) return;
    void run(async () => {
      await access({ role: next });
      return `${golfer.fullName}: role updated.`;
    });
  }

  const emailChanged = email.trim().toLowerCase() !== (golfer.email ?? '');

  return (
    <tr className="border-t border-bdt-border/60 align-top">
      <td className="py-2 pr-3">
        <div className="font-display text-base text-white">
          {golfer.fullName}
          {golfer.role === 'ADMIN' && isCaptain && (
            <span className="ml-2 bdt-chip bg-bdt-gold text-black">Captain</span>
          )}
          {!golfer.active && (
            <span className="ml-2 rounded bg-bdt-border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-bdt-muted">
              Inactive
            </span>
          )}
        </div>
        <div className="font-mono text-xs text-bdt-muted">
          {golfer.ghinNumber ? 'GHIN ' + golfer.ghinNumber : 'Manual'} · {golfer.handicapIndex}
        </div>
      </td>
      <td className="py-2 pr-3">
        <select
          value={golfer.teamId ?? ''}
          disabled={busy || teams.length !== 2 || (!golfer.active && !golfer.teamId)}
          aria-label={`Team for ${golfer.fullName}`}
          onChange={(e) =>
            run(async () => {
              await send('/api/cup/admin/members', 'PUT', {
                golferId: golfer.id,
                teamId: e.target.value || null,
              });
              return `${golfer.fullName}: team updated.`;
            })
          }
          className={`${INPUT} py-1 text-sm`}
        >
          <option value="">Not playing</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </td>
      <td className="py-2 pr-3">
        <select
          value={role}
          disabled={busy}
          aria-label={`Role for ${golfer.fullName}`}
          onChange={(e) => changeRole(e.target.value)}
          className={`${INPUT} py-1 text-sm w-32`}
        >
          <option value="PLAYER">Player</option>
          <option value="CAPTAIN" disabled={!golfer.teamId}>
            {golfer.teamId ? 'Captain' : 'Captain (pick a team first)'}
          </option>
          <option value="COMMITTEE">Committee</option>
          <option value="ADMIN">Admin</option>
        </select>
      </td>
      <td className="py-2">
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="No email yet"
              aria-label={`Email for ${golfer.fullName}`}
              className={`${INPUT} py-1 text-sm flex-1 min-w-40`}
            />
            {emailChanged && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await access({ email: email.trim() });
                    return `${golfer.fullName}: email ${email.trim() ? 'saved' : 'removed'}.`;
                  })
                }
                className={OUTLINE_BUTTON}
              >
                Save
              </button>
            )}
            {golfer.email && !golfer.emailApproved && !emailChanged && (
              <button
                type="button"
                disabled={busy}
                title="They claimed this address themselves. Approve it to let them post results."
                onClick={() =>
                  run(async () => {
                    await access({ email: golfer.email });
                    return `${golfer.fullName}: email approved. They can post their own results.`;
                  })
                }
                className={OUTLINE_BUTTON}
              >
                Approve
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              title="Create a one-time sign-in link to send to this golfer yourself"
              onClick={() =>
                run(async () => {
                  const { url } = await send(`/api/cup/admin/golfers/${golfer.id}/signin-link`, 'POST');
                  setLink(url);
                  try {
                    await navigator.clipboard.writeText(url);
                    return `Sign-in link for ${golfer.fullName} copied. It works once, for 24 hours.`;
                  } catch {
                    return `Sign-in link for ${golfer.fullName} is ready below. It works once, for 24 hours.`;
                  }
                })
              }
              className={`${OUTLINE_BUTTON} border-bdt-muted text-bdt-muted whitespace-nowrap`}
            >
              Get link
            </button>
          </div>
          {link && (
            <input
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={`Sign-in link for ${golfer.fullName}`}
              className={`${INPUT} py-1 text-xs font-mono`}
            />
          )}
          {golfer.pendingEmail && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="bdt-chip bg-bdt-gold text-black">Needs approval</span>
              <span className="text-bdt-cream break-all">{golfer.pendingEmail}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await access({ approvePending: true });
                    return `${golfer.fullName}: email approved.`;
                  })
                }
                className={OUTLINE_BUTTON}
              >
                Approve
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await access({ rejectPending: true });
                    return `${golfer.fullName}: claim rejected.`;
                  })
                }
                className={`${OUTLINE_BUTTON} border-bdt-red text-bdt-red hover:bg-bdt-red hover:text-white`}
              >
                Reject
              </button>
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}

interface RecapPreview {
  headline: string;
  details: string;
  text: string;
  hasNews: boolean;
}

/** Preview the recap of the last seven days and publish it on demand. */
function RecapPanel({ onSent }: { onSent: (message: Message) => void }) {
  const { data, error, mutate } = useSWR<{ recap: RecapPreview | null }>(
    '/api/cup/admin/recap',
    fetcher,
    { revalidateOnFocus: false },
  );
  const [busy, setBusy] = useState(false);

  async function sendNow() {
    if (!confirm('Publish this recap now? It goes to the feed, to push subscribers and to everyone who gets the weekly email.')) {
      return;
    }
    setBusy(true);
    try {
      await send('/api/cup/admin/recap', 'POST');
      onSent({ kind: 'ok', text: 'Recap published.' });
      mutate();
    } catch (err) {
      onSent({ kind: 'err', text: err instanceof Error ? err.message : 'Could not publish' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="bdt-card p-5 flex flex-col gap-4">
      <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
        <span className="bdt-rule" />
        WEEKLY RECAP
      </h2>
      <p className="text-xs font-mono text-bdt-muted">
        Goes out by itself every Monday at 8 AM Eastern for the week that ended on Sunday, when
        there was a result or a match is coming up. This is what a recap of the last seven days
        would say.
      </p>
      {error ? (
        <p className="text-sm font-mono text-bdt-red">Couldn&apos;t load the preview.</p>
      ) : !data ? (
        <p className="text-sm font-mono text-bdt-muted">Loading…</p>
      ) : !data.recap ? (
        <p className="text-sm text-bdt-muted">Create the season to see a recap.</p>
      ) : (
        <>
          <pre className="whitespace-pre-wrap break-words text-sm text-bdt-cream font-mono bg-bdt-bg border border-bdt-border rounded-sm p-3">
            {data.recap.text}
          </pre>
          <button
            type="button"
            onClick={sendNow}
            disabled={busy}
            className={`${OUTLINE_BUTTON} self-start px-3 py-2`}
          >
            {busy ? 'Publishing…' : 'Publish this recap now'}
          </button>
        </>
      )}
    </section>
  );
}

/** Season set-up, the draft, team membership, roles, emails and the recap. Admins only. */
export function CupAdminPanel() {
  const cup = useSWR<CupStateDTO>('/api/cup', fetcher);
  const access = useSWR<{ golfers: CupAdminGolferDTO[]; emailConfigured: boolean }>(
    '/api/cup/admin/golfers',
    fetcher,
  );
  const [message, setMessage] = useState<Message | null>(null);

  const { mutate: reloadCup } = cup;
  const { mutate: reloadAccess } = access;
  const reload = useCallback(() => {
    void reloadCup();
    void reloadAccess();
  }, [reloadCup, reloadAccess]);

  function changed(next: Message) {
    setMessage(next);
    reload();
  }

  // Only when there is nothing to show: a failed background refresh must not
  // replace the panel and throw away what is being typed.
  const loadError = cup.error ?? access.error;
  if (loadError && (!cup.data || !access.data)) {
    return (
      <section className="bdt-card p-5 text-sm font-mono text-bdt-red">
        Couldn&apos;t load the Ryder Cup settings: {loadError.message}
      </section>
    );
  }
  if (!cup.data || !access.data) {
    return <section className="bdt-card p-5 text-sm font-mono text-bdt-muted">Loading…</section>;
  }

  const golfers = access.data.golfers;
  const pending = golfers.filter((g) => g.pendingEmail).length;

  return (
    <div className="flex flex-col gap-6">
      <section className="bdt-card p-5 flex flex-col gap-4">
        <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
          <span className="bdt-rule" />
          RYDER CUP · SEASON
        </h2>
        <SeasonForm
          // Reset the form when a different season loads, or when captains were
          // changed in the table below: saving the old ones would undo that.
          key={[cup.data.season?.id, ...cup.data.teams.map((t) => t.captainIds.join('+'))].join(':')}
          state={cup.data}
          golfers={golfers}
          onSaved={changed}
        />
      </section>

      {cup.data.season && (
        <section className="bdt-card p-5 flex flex-col gap-4">
          <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
            <span className="bdt-rule" />
            DRAFT
          </h2>
          <LiveDraftPanel teams={cup.data.teams} onChanged={reload}>
            <DraftBoard
              seasonId={cup.data.season.id}
              teams={cup.data.teams}
              golfers={golfers}
              assign={async (golferId, teamId, draftPick) => {
                await send('/api/cup/admin/members', 'PUT', { golferId, teamId, draftPick });
                await Promise.all([cup.mutate(), access.mutate()]);
              }}
            />
          </LiveDraftPanel>
        </section>
      )}

      {cup.data.season && cup.data.score && (
        <section className="bdt-card p-5 flex flex-col gap-4">
          <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
            <span className="bdt-rule" />
            FINAL DAY
          </h2>
          <FinalDayAdmin
            key={`${cup.data.season.seasonEndsOn}:${cup.data.season.finalDate}`}
            state={cup.data}
            onChanged={reload}
          />
        </section>
      )}

      <section className="bdt-card p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
            <span className="bdt-rule" />
            TEAMS · ROLES · SIGN-IN
          </h2>
          {pending > 0 && (
            <span className="bdt-chip bg-bdt-gold text-black">
              {pending} email{pending === 1 ? '' : 's'} to approve
            </span>
          )}
        </div>
        <p className="text-xs font-mono text-bdt-muted">
          Players can post their own results once their sign-in email is approved. Captains,
          committee members and admins can post or fix any. Each team can have two captains, set
          here or in the season above.{' '}
          {access.data.emailConfigured
            ? 'Sign-in links are sent by email.'
            : 'Email is not configured on this server, so sign-in links are not sent: use “Get link” and send it to the golfer yourself.'}
        </p>

        {message && (
          <p
            role="status"
            className={`text-sm font-mono ${message.kind === 'ok' ? 'text-bdt-cream' : 'text-bdt-red'}`}
          >
            {message.text}
          </p>
        )}

        {cup.data.teams.length !== 2 && (
          <p className="text-sm text-bdt-muted">Create the season above to assign teams.</p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead className="text-[10px] uppercase tracking-widest text-bdt-muted">
              <tr>
                <th className="text-left py-2 font-normal">Golfer</th>
                <th className="text-left py-2 font-normal">Team</th>
                <th className="text-left py-2 font-normal">Role</th>
                <th className="text-left py-2 font-normal">Sign-in email</th>
              </tr>
            </thead>
            <tbody>
              {golfers.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-bdt-muted">
                    No golfers yet. Add them to the roster first.
                  </td>
                </tr>
              )}
              {golfers.map((g) => (
                <GolferRow
                  // Remount when the saved email changes so the input follows it.
                  key={`${g.id}:${g.email ?? ''}`}
                  golfer={g}
                  teams={cup.data!.teams}
                  onChanged={changed}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {cup.data.season && (
        <section className="bdt-card p-5 flex flex-col gap-4">
          <h2 className="font-display tracking-[0.25em] text-xl text-bdt-cream">
            <span className="bdt-rule" />
            DUES · POT
          </h2>
          <DuesPanel key={cup.data.season.id} />
        </section>
      )}

      <RecapPanel onSent={setMessage} />
    </div>
  );
}
