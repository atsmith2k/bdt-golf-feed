// src/lib/services/draft.ts
//
// The live draft. An admin opens it in the control room and gives each team a
// private link; one device per team claims its link and makes the picks; the
// public /draft page shows it all on the big screen.
//
// Postgres holds the draft, so a server restart in the middle loses nothing.
// Every change locks the draft row first, which puts simultaneous picks, undos
// and pauses in order. Screens poll: a phone that locks, changes network or
// misses a beat is right again on its next request.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, asc, count, eq, min, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  db,
  cupDraftPicks,
  cupDrafts,
  cupDraftSeats,
  cupMatches,
  cupMatchPlayers,
  cupTeamMembers,
  golfers,
  scores,
  type CupDraft,
} from '@/lib/db';
import { teamOnTheClock, type DraftOrder } from '@/lib/draftOrder';
import { captainIdsOf, getCurrentSeason, getTeams, lockSeason, type Tx } from '@/lib/services/cup';
import { createNotFoundError, createValidationError } from '@/lib/utils/error';
import type {
  AdminDraftResponse,
  CaptainDraftResponse,
  DraftDTO,
  DraftGolferDTO,
  DraftMode,
  DraftResponse,
  DraftStatus,
} from '@/types/draft';

// ---------------------------------------------------------------------------
// Per-process state. The site runs as one process; all of this rebuilds itself
// within a second or two of a restart.
// ---------------------------------------------------------------------------

/** How long one built state answers polls, so a room of phones costs one read. */
const STATE_TTL_MS = 400;
const STATS_TTL_MS = 60_000;
/** Devices poll every second or so; miss this long and the team shows offline. */
const PRESENCE_MS = 6_000;

interface DraftRuntime {
  state: { at: number; value: Promise<DraftDTO | null> } | null;
  stats: { at: number; value: Promise<Map<string, { rounds: number; lowRound: number | null }>> } | null;
  /** Seat token -> when its device last checked in. */
  seen: Map<string, number>;
}

declare global {
  // On globalThis because route handlers can be bundled separately.
  var __draftRuntime: DraftRuntime | undefined;
}

function runtime(): DraftRuntime {
  return (global.__draftRuntime ??= { state: null, stats: null, seen: new Map() });
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function newToken(): string {
  return randomBytes(24).toString('base64url');
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function findOpenDraft(ex: typeof db | Tx = db): Promise<CupDraft | null> {
  const season = await getCurrentSeason(ex);
  if (!season) return null;
  const [row] = await ex
    .select()
    .from(cupDrafts)
    .where(and(eq(cupDrafts.seasonId, season.id), ne(cupDrafts.status, 'CLOSED')))
    .limit(1);
  return row ?? null;
}

function scoringStats() {
  const rt = runtime();
  if (!rt.stats || Date.now() - rt.stats.at > STATS_TTL_MS) {
    const value = db
      .select({
        golferId: scores.golferId,
        rounds: count(),
        lowRound: min(sql<number | null>`case when coalesce(${scores.holesPlayed}, ${scores.numberOfHoles}) = 18 then ${scores.score} end`),
      })
      .from(scores)
      .groupBy(scores.golferId)
      .then(
        (rows) =>
          new Map(
            rows.map((r) => [
              r.golferId,
              { rounds: r.rounds, lowRound: r.lowRound === null ? null : Number(r.lowRound) },
            ]),
          ),
      );
    const entry = { at: Date.now(), value };
    rt.stats = entry;
    value.catch(() => {
      if (rt.stats === entry) rt.stats = null;
    });
  }
  return rt.stats.value;
}

/** Everything about the open draft, read in one snapshot when given a transaction. */
async function loadBoard(ex: typeof db | Tx, draft: CupDraft) {
  // One after another: inside a transaction they share a single connection.
  const teams = await getTeams(draft.seasonId, ex);
  const roster = await ex
    .select({
      id: golfers.id,
      fullName: golfers.fullName,
      handicapIndex: golfers.handicapIndex,
      club: golfers.club,
      active: golfers.active,
    })
    .from(golfers)
    // Golfers without a handicap ("NH") go last, whatever value is stored.
    .orderBy(
      sql`case when ${golfers.handicapIndex} ~ '[0-9]' then 0 else 1 end`,
      asc(golfers.handicapIndexValue),
      asc(golfers.fullName),
    );
  const members = await ex
    .select({ golferId: cupTeamMembers.golferId, teamId: cupTeamMembers.teamId })
    .from(cupTeamMembers)
    .where(eq(cupTeamMembers.seasonId, draft.seasonId));
  const picks = await ex
    .select()
    .from(cupDraftPicks)
    .where(eq(cupDraftPicks.draftId, draft.id))
    .orderBy(asc(cupDraftPicks.pickNo));

  const captains = new Set(teams.flatMap(captainIdsOf));
  const picked = new Set(picks.map((p) => p.golferId));
  const memberTeam = new Map(members.map((m) => [m.golferId, m.teamId]));
  const isTest = draft.mode === 'TEST';
  // A rehearsal runs as if only the captains were placed, so it can still be
  // tried out after the real teams are set.
  const starterTeam = (id: string) =>
    picked.has(id) || (isTest && !captains.has(id)) ? undefined : memberTeam.get(id);
  const pool = roster.filter(
    (g) => g.active && !captains.has(g.id) && !picked.has(g.id) && (isTest || !memberTeam.has(g.id)),
  );

  const order = {
    first: Math.max(0, teams.findIndex((t) => t.id === draft.firstTeamId)),
    order: draft.pickOrder as DraftOrder,
  };
  const nextPick = (picks[picks.length - 1]?.pickNo ?? 0) + 1;
  const teamFor = (pickNo: number) => teams[teamOnTheClock(pickNo, order)].id;
  return { teams, roster, picks, captains, starterTeam, pool, nextPick, teamFor };
}

async function buildDraft(): Promise<DraftDTO | null> {
  const stats = await scoringStats();
  return db.transaction(
    async (tx) => {
      const draft = await findOpenDraft(tx);
      if (!draft) return null;
      const season = await getCurrentSeason(tx);
      const board = await loadBoard(tx, draft);
      const seats = await tx.select().from(cupDraftSeats).where(eq(cupDraftSeats.draftId, draft.id));
      const { seen } = runtime();
      const now = Date.now();

      const golfer = (g: (typeof board.roster)[number]): DraftGolferDTO => ({
        id: g.id,
        fullName: g.fullName,
        handicapIndex: g.handicapIndex,
        club: g.club,
        rounds: stats.get(g.id)?.rounds ?? 0,
        lowRound: stats.get(g.id)?.lowRound ?? null,
      });
      const byId = new Map(board.roster.map((g) => [g.id, golfer(g)]));
      const limit = draft.secondsPerPick === null ? null : draft.secondsPerPick * 1000;

      return {
        id: draft.id,
        version: draft.version,
        seasonName: season?.name ?? 'BDT Ryder Cup',
        mode: draft.mode as DraftMode,
        status: draft.status as DraftStatus,
        order: draft.pickOrder as DraftOrder,
        firstTeamId: draft.firstTeamId,
        secondsPerPick: draft.secondsPerPick,
        turnEndsAt:
          draft.status === 'LIVE' && limit !== null && draft.turnStartedAt && draft.pausedElapsedMs === null
            ? draft.turnStartedAt.getTime() + limit
            : null,
        stoppedRemainingMs:
          (draft.status === 'PAUSED' || draft.status === 'LIVE') &&
          limit !== null &&
          draft.pausedElapsedMs !== null
            ? limit - draft.pausedElapsedMs
            : null,
        teams: board.teams.map((team) => {
          const token = seats.find((s) => s.teamId === team.id)?.token ?? '';
          return {
            id: team.id,
            name: team.name,
            color: team.color,
            connected: now - (seen.get(token) ?? 0) < PRESENCE_MS,
            starters: board.roster
              .filter((g) => board.starterTeam(g.id) === team.id)
              .map((g) => ({ ...golfer(g), isCaptain: board.captains.has(g.id) }))
              .sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain)),
          };
        }),
        picks: board.picks.map((p) => ({
          pickNo: p.pickNo,
          teamId: p.teamId,
          golfer: byId.get(p.golferId)!,
          pickedAt: p.pickedAt.toISOString(),
        })),
        pool: board.pool.map((g) => byId.get(g.id)!),
        upcoming:
          draft.status === 'COMPLETE'
            ? []
            : board.pool.map((_, i) => ({
                pickNo: board.nextPick + i,
                teamId: board.teamFor(board.nextPick + i),
              })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

function forgetState() {
  runtime().state = null;
}

/** What anyone may see: no links or tokens. */
export async function getDraft(): Promise<DraftResponse> {
  const rt = runtime();
  if (!rt.state || Date.now() - rt.state.at > STATE_TTL_MS) {
    const entry = { at: Date.now(), value: buildDraft() };
    rt.state = entry;
    entry.value.catch(() => {
      if (rt.state === entry) rt.state = null;
    });
  }
  const draft = await rt.state.value;
  return { draft, serverNow: Date.now() };
}

export async function getAdminDraft(): Promise<AdminDraftResponse> {
  const state = await getDraft();
  const seats = state.draft
    ? await db.select().from(cupDraftSeats).where(eq(cupDraftSeats.draftId, state.draft.id))
    : [];
  return {
    ...state,
    seats: seats.map((s) => ({ teamId: s.teamId, token: s.token, claimed: s.deviceHash !== null })),
  };
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

type Patch = Partial<typeof cupDrafts.$inferInsert>;

/** Change the open draft with its row locked. `change` returns the columns to set. */
async function changeDraft(
  draftId: string,
  change: (tx: Tx, draft: CupDraft) => Promise<Patch | null>,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [draft] = await tx.select().from(cupDrafts).where(eq(cupDrafts.id, draftId)).for('update');
    if (!draft || draft.status === 'CLOSED') throw createNotFoundError('That draft is over.');
    const patch = await change(tx, draft);
    if (patch) {
      await tx
        .update(cupDrafts)
        .set({ ...patch, version: draft.version + 1 })
        .where(eq(cupDrafts.id, draft.id));
    }
  });
  forgetState();
}

/** Full time for the next pick. A clock the admin stopped stays stopped until they start it. */
const freshTurn = (draft: CupDraft): Patch => ({
  turnStartedAt: new Date(),
  pausedElapsedMs: draft.pausedElapsedMs === null ? null : 0,
});

/** How much of the turn has gone. */
function elapsedMs(draft: CupDraft): number {
  if (draft.pausedElapsedMs !== null) return draft.pausedElapsedMs;
  const elapsed = Date.now() - (draft.turnStartedAt?.getTime() ?? Date.now());
  // An integer column: a draft left running for weeks must still stop.
  return Math.min(elapsed, 2_000_000_000);
}

const MAX_CLOCK_SECONDS = 3600;

/**
 * Make pick number `pickNo`. `teamId` is the team the caller may pick for, or
 * null for an admin, who picks for whoever is on the clock; `golferId` null
 * takes someone at random (rehearsals only). Sending the same pick twice, as a
 * phone does when it never heard the first answer, is not an error.
 */
async function makePick(
  tx: Tx,
  draft: CupDraft,
  { pickNo, golferId, teamId }: { pickNo: number; golferId: string | null; teamId: string | null },
): Promise<Patch | null> {
  const board = await loadBoard(tx, draft);
  const made = board.picks.find((p) => p.pickNo === pickNo);
  if (made) {
    if (made.golferId === golferId && (teamId === null || made.teamId === teamId)) return null;
    throw createValidationError(`Pick ${pickNo} has already been made.`);
  }
  if (draft.status === 'LOBBY') throw createValidationError('The draft has not started yet.');
  if (draft.status === 'PAUSED') throw createValidationError('The draft is paused.');
  if (draft.status !== 'LIVE') throw createValidationError('The draft is over.');
  if (pickNo !== board.nextPick) throw createValidationError('The draft has moved on. Try again.');
  const onClock = board.teamFor(pickNo);
  if (teamId !== null && teamId !== onClock) throw createValidationError('It is not your pick.');

  const golfer =
    golferId === null
      ? board.pool[board.pool.length ? randomInt(board.pool.length) : 0]
      : board.pool.find((g) => g.id === golferId);
  if (!golfer) throw createValidationError('That golfer is not available.');

  await tx
    .insert(cupDraftPicks)
    .values({ draftId: draft.id, pickNo, teamId: onClock, golferId: golfer.id });
  if (draft.mode === 'REAL') {
    const added = await tx
      .insert(cupTeamMembers)
      .values({ seasonId: draft.seasonId, golferId: golfer.id, teamId: onClock, draftPick: pickNo })
      .onConflictDoNothing()
      .returning({ golferId: cupTeamMembers.golferId });
    if (!added.length) throw createValidationError(`${golfer.fullName} is already on a team.`);
  }
  return board.pool.length === 1
    ? { status: 'COMPLETE', turnStartedAt: null, pausedElapsedMs: null }
    : freshTurn(draft);
}

/** Take back every pick from number `from` on. */
async function removePicks(tx: Tx, draft: CupDraft, from: number): Promise<void> {
  const removed = await tx
    .delete(cupDraftPicks)
    .where(and(eq(cupDraftPicks.draftId, draft.id), sql`${cupDraftPicks.pickNo} >= ${from}`))
    .returning();
  if (draft.mode !== 'REAL') return;
  for (const pick of removed) {
    const played = await tx
      .select({ matchId: cupMatchPlayers.matchId })
      .from(cupMatchPlayers)
      .innerJoin(cupMatches, eq(cupMatches.id, cupMatchPlayers.matchId))
      .where(and(eq(cupMatches.seasonId, draft.seasonId), eq(cupMatchPlayers.golferId, pick.golferId)))
      .limit(1);
    if (played.length) {
      throw createValidationError('A drafted golfer is already in a match. Remove them from it first.');
    }
    await tx
      .delete(cupTeamMembers)
      .where(
        and(
          eq(cupTeamMembers.seasonId, draft.seasonId),
          eq(cupTeamMembers.golferId, pick.golferId),
          eq(cupTeamMembers.teamId, pick.teamId),
        ),
      );
  }
}

async function requireNoEarlierPicks(tx: Tx, seasonId: string): Promise<void> {
  const [{ n }] = await tx
    .select({ n: count(cupTeamMembers.draftPick) })
    .from(cupTeamMembers)
    .where(eq(cupTeamMembers.seasonId, seasonId));
  if (n > 0) {
    throw createValidationError(
      `${n} golfer${n === 1 ? ' has' : 's have'} already been drafted this season. Undo those picks on the manual board first.`,
    );
  }
}

const settings = {
  firstTeamId: z.string().min(1),
  order: z.enum(['SNAKE', 'ALTERNATE']),
  secondsPerPick: z.number().int().min(10).max(3600).nullable(),
};
const draftId = z.string().min(1);
const pickNo = z.number().int().positive();

export const draftActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), mode: z.enum(['REAL', 'TEST']), ...settings }),
  z.object({ action: z.literal('settings'), draftId, ...settings }),
  z.object({ action: z.literal('start'), draftId }),
  /** Stop or start the pick clock alone; picks go on. */
  z.object({ action: z.literal('runClock'), draftId, running: z.boolean() }),
  /**
   * Change the time left. `pickNo` is the pick it was meant for, so time added
   * as a pick lands does not go to the other team.
   */
  z.object({
    action: z.literal('setClock'),
    draftId,
    pickNo,
    change: z.enum(['add', 'set']),
    /** To add (negative takes time off), or what the clock should now read. */
    seconds: z.number().int().min(-MAX_CLOCK_SECONDS).max(MAX_CLOCK_SECONDS),
  }),
  z.object({ action: z.literal('pause'), draftId }),
  z.object({ action: z.literal('resume'), draftId }),
  z.object({ action: z.literal('pick'), draftId, pickNo, golferId: z.string().min(1) }),
  z.object({ action: z.literal('randomPick'), draftId, pickNo }),
  /** `pickNo` is the pick to take back, so a double click undoes one, not two. */
  z.object({ action: z.literal('undo'), draftId, pickNo }),
  z.object({ action: z.literal('reset'), draftId }),
  z.object({ action: z.literal('newLink'), draftId, teamId: z.string().min(1) }),
  z.object({ action: z.literal('close'), draftId }),
]);
export type DraftAction = z.infer<typeof draftActionSchema>;

async function createDraft(input: Extract<DraftAction, { action: 'create' }>): Promise<void> {
  const season = await getCurrentSeason();
  if (!season) throw createValidationError('Set up the season first.');
  await db.transaction(async (tx) => {
    await lockSeason(tx, season.id);
    if (await findOpenDraft(tx)) throw createValidationError('A draft is already open.');
    const teams = await getTeams(season.id, tx);
    if (teams.length !== 2) throw createValidationError('Set up the two teams first.');
    if (!teams.some((t) => t.id === input.firstTeamId)) throw createValidationError('Unknown team.');
    if (input.mode === 'REAL') await requireNoEarlierPicks(tx, season.id);
    const [draft] = await tx
      .insert(cupDrafts)
      .values({
        seasonId: season.id,
        mode: input.mode,
        firstTeamId: input.firstTeamId,
        pickOrder: input.order,
        secondsPerPick: input.secondsPerPick,
      })
      .returning({ id: cupDrafts.id });
    await tx
      .insert(cupDraftSeats)
      .values(teams.map((t) => ({ draftId: draft.id, teamId: t.id, token: newToken() })));
  });
  forgetState();
}

/** Everything the control room can do. The route has checked it is an admin. */
export async function runDraftAction(input: DraftAction): Promise<void> {
  if (input.action === 'create') return createDraft(input);

  await changeDraft(input.draftId, async (tx, draft) => {
    switch (input.action) {
      case 'settings': {
        const orderChanged =
          input.firstTeamId !== draft.firstTeamId || input.order !== draft.pickOrder;
        if (orderChanged) {
          const [{ n }] = await tx
            .select({ n: count() })
            .from(cupDraftPicks)
            .where(eq(cupDraftPicks.draftId, draft.id));
          if (n > 0) throw createValidationError('The order is fixed once a pick has been made.');
          const teams = await getTeams(draft.seasonId, tx);
          if (!teams.some((t) => t.id === input.firstTeamId)) {
            throw createValidationError('Unknown team.');
          }
        }
        // Turning the clock on mid-turn starts it full, not already run out.
        const turnedOn =
          draft.status === 'LIVE' && draft.secondsPerPick === null && input.secondsPerPick !== null;
        return {
          ...(turnedOn ? freshTurn(draft) : {}),
          firstTeamId: input.firstTeamId,
          pickOrder: input.order,
          secondsPerPick: input.secondsPerPick,
        };
      }
      case 'start': {
        if (draft.status !== 'LOBBY') throw createValidationError('The draft has already started.');
        if (draft.mode === 'REAL') await requireNoEarlierPicks(tx, draft.seasonId);
        const { pool } = await loadBoard(tx, draft);
        if (!pool.length) throw createValidationError('There is nobody left to draft.');
        return { status: 'LIVE', ...freshTurn(draft) };
      }
      case 'runClock':
      case 'setClock': {
        if (draft.status !== 'LIVE' && draft.status !== 'PAUSED') {
          throw createValidationError('The draft is not running.');
        }
        if (draft.secondsPerPick === null) {
          throw createValidationError('This draft has no clock. Choose a time per pick first.');
        }
        const elapsed = elapsedMs(draft);
        if (input.action === 'runClock') {
          if (!input.running) return { pausedElapsedMs: elapsed };
          if (draft.status === 'PAUSED') throw createValidationError('Resume the draft to start its clock.');
          return { turnStartedAt: new Date(Date.now() - elapsed), pausedElapsedMs: null };
        }
        const { nextPick } = await loadBoard(tx, draft);
        if (input.pickNo !== nextPick) throw createValidationError('The draft has moved on. Try again.');
        const limit = draft.secondsPerPick * 1000;
        // From nothing, not from below it, when the time had already run out.
        const from = input.change === 'add' ? Math.max(0, limit - elapsed) : 0;
        const left = Math.min(MAX_CLOCK_SECONDS * 1000, Math.max(0, from + input.seconds * 1000));
        return draft.pausedElapsedMs === null
          ? { turnStartedAt: new Date(Date.now() - (limit - left)) }
          : { pausedElapsedMs: Math.round(limit - left) };
      }
      case 'pause':
        if (draft.status !== 'LIVE') throw createValidationError('The draft is not running.');
        return { status: 'PAUSED', pausedElapsedMs: elapsedMs(draft) };
      case 'resume':
        if (draft.status !== 'PAUSED') throw createValidationError('The draft is not paused.');
        return {
          status: 'LIVE',
          turnStartedAt: new Date(Date.now() - (draft.pausedElapsedMs ?? 0)),
          pausedElapsedMs: null,
        };
      case 'pick':
        return makePick(tx, draft, { pickNo: input.pickNo, golferId: input.golferId, teamId: null });
      case 'randomPick':
        if (draft.mode !== 'TEST') {
          throw createValidationError('Random picks are only for rehearsals.');
        }
        return makePick(tx, draft, { pickNo: input.pickNo, golferId: null, teamId: null });
      case 'undo': {
        const { nextPick } = await loadBoard(tx, draft);
        if (input.pickNo !== nextPick - 1) {
          throw createValidationError('Only the latest pick can be undone.');
        }
        await removePicks(tx, draft, input.pickNo);
        // The team gets its full time again. A paused draft stays paused.
        return draft.status === 'PAUSED'
          ? { pausedElapsedMs: 0 }
          : { status: 'LIVE', ...freshTurn(draft) };
      }
      case 'reset':
        await removePicks(tx, draft, 1);
        return { status: 'LOBBY', turnStartedAt: null, pausedElapsedMs: null };
      case 'newLink': {
        const changed = await tx
          .update(cupDraftSeats)
          .set({ token: newToken(), deviceHash: null })
          .where(and(eq(cupDraftSeats.draftId, draft.id), eq(cupDraftSeats.teamId, input.teamId)))
          .returning({ teamId: cupDraftSeats.teamId });
        if (!changed.length) throw createNotFoundError('Team not found.');
        return {};
      }
      case 'close': {
        if (draft.mode === 'TEST') {
          await tx.delete(cupDrafts).where(eq(cupDrafts.id, draft.id));
          return null;
        }
        // Picks made so far stand, and the manual board can carry on from them.
        if (draft.status === 'LIVE') throw createValidationError('Pause the draft before closing it.');
        return { status: 'CLOSED' };
      }
    }
  });
}

// ---------------------------------------------------------------------------
// A captain's device
// ---------------------------------------------------------------------------

export interface CaptainKey {
  /** From the join link: proves the team. */
  token: string;
  /** Made up by the device: proves it is the one holding the seat. */
  device: string;
}

async function findSeat(ex: typeof db | Tx, token: string) {
  const [row] = token
    ? await ex
        .select({
          draftId: cupDraftSeats.draftId,
          teamId: cupDraftSeats.teamId,
          deviceHash: cupDraftSeats.deviceHash,
          status: cupDrafts.status,
        })
        .from(cupDraftSeats)
        .innerJoin(cupDrafts, eq(cupDrafts.id, cupDraftSeats.draftId))
        .where(eq(cupDraftSeats.token, token))
        .limit(1)
    : [];
  if (!row || row.status === 'CLOSED') {
    throw createNotFoundError('This link no longer works. Ask the organiser for a new one.');
  }
  return row;
}

export async function getCaptainDraft({ token, device }: CaptainKey): Promise<CaptainDraftResponse> {
  const seat = await findSeat(db, token);
  const mine = device !== '' && seat.deviceHash === hash(device);
  if (mine) runtime().seen.set(token, Date.now());
  const state = await getDraft();
  return {
    ...state,
    teamId: seat.teamId,
    seat: mine ? 'THIS' : seat.deviceHash === null ? 'NONE' : 'OTHER',
  };
}

export const captainActionSchema = z.discriminatedUnion('action', [
  /** `takeOver` moves the seat here from whichever device holds it. */
  z.object({ action: z.literal('join'), takeOver: z.boolean().default(false) }),
  z.object({ action: z.literal('pick'), pickNo, golferId: z.string().min(1) }),
]);
export type CaptainAction = z.infer<typeof captainActionSchema>;

export async function runCaptainAction(key: CaptainKey, input: CaptainAction): Promise<void> {
  if (key.device.length < 16) throw createValidationError('This device could not be identified.');
  const { draftId: id } = await findSeat(db, key.token);
  const device = hash(key.device);

  await changeDraft(id, async (tx, draft) => {
    // Read again under the lock: the seat may have just moved.
    const seat = await findSeat(tx, key.token);
    if (input.action === 'join') {
      if (seat.deviceHash === device) return null;
      if (seat.deviceHash !== null && !input.takeOver) {
        throw createValidationError('Another device is already picking for this team.');
      }
      await tx
        .update(cupDraftSeats)
        .set({ deviceHash: device })
        .where(eq(cupDraftSeats.token, key.token));
      return {};
    }
    if (seat.deviceHash !== device) {
      throw createValidationError('Another device is picking for this team now.');
    }
    return makePick(tx, draft, { ...input, teamId: seat.teamId });
  });
  runtime().seen.set(key.token, Date.now());
  forgetState();
}
