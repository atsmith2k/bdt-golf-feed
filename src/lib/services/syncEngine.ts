import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import {
  db,
  golfers,
  scores as scoresTbl,
  handicapRevisions as revisionsTbl,
  feedEvents,
  type Score as ScoreRow,
} from '@/lib/db';
import {
  searchGolferByGhin,
  getGolferHolesPlayed,
  getGolferScores,
  getGolferHandicapRevisions,
} from '@/lib/api/ghin';
import { formatIndexMovement, parseHandicapIndex } from '@/lib/utils/format';
import { holesPlayed, isPartialRound } from '@/lib/utils/rounds';
import type { GhinHoleDetail, GhinScore } from '@/types/golf';
import {
  buildScorePostedEvent,
  buildHandicapChangedEvent,
  buildLowRoundEvent,
  buildRevisionFromHistoryEvent,
  type DraftFeedEvent,
} from './newsGenerator';

export interface SyncResult {
  ghinNumber: string;
  golferId: string;
  fullName: string;
  newScores: number;
  newRevisions: number;
  feedEventsCreated: number;
  isNewGolfer: boolean;
  /** Subset of feedEventsCreated attributable to historical-score backfill. */
  backfilledScoreEvents: number;
}

interface TimedDraft {
  draft: DraftFeedEvent;
  createdAt: Date;
}

const NOW = (): Date => new Date();

/**
 * Add a new golfer by GHIN number. Performs the initial data pull, seeds
 * Score / HandicapRevision caches, and emits backdated SCORE_POSTED +
 * LOW_ROUND_ALERT entries so the feed has immediate context. Idempotent:
 * re-adding an existing golfer just re-syncs.
 */
export async function addGolferByGhin(ghinNumber: string): Promise<SyncResult> {
  console.log(`[sync] addGolferByGhin: ${ghinNumber}`);
  const [existing] = await db
    .select({ id: golfers.id })
    .from(golfers)
    .where(eq(golfers.ghinNumber, ghinNumber))
    .limit(1);
  if (existing) {
    console.log(`[sync] ${ghinNumber} already on roster — falling through to syncGolfer`);
    return syncGolfer(ghinNumber);
  }

  const details = await searchGolferByGhin(ghinNumber);
  console.log(
    `[sync] ${ghinNumber}: GHIN profile fetched — ${details.fullName} • Index ${details.handicapIndex}`,
  );

  const [created] = await db
    .insert(golfers)
    .values({
      ghinNumber: details.ghinNumber,
      firstName: details.firstName,
      lastName: details.lastName,
      fullName: details.fullName,
      handicapIndex: details.handicapIndex,
      handicapIndexValue: details.handicapIndexValue,
      lowHandicapIndex: details.lowHandicapIndex ?? null,
      club: details.club ?? null,
      association: details.association ?? null,
      status: details.status ?? 'Active',
      revisionDate: details.revisionDate ?? null,
    })
    .onConflictDoNothing({ target: golfers.ghinNumber })
    .returning();
  if (!created) return syncGolfer(details.ghinNumber);
  console.log(`[sync] ${ghinNumber}: golfer row inserted (${created.id})`);

  // Persist the welcome MILESTONE first and on its own, so even if score
  // fetches fail later the feed has *something* about the new golfer.
  await persistDrafts(created.id, [
    {
      createdAt: NOW(),
      draft: {
        type: 'MILESTONE',
        headline: `${created.fullName} joins the BDT Golf Network roster`,
        details: `Tracking GHIN ${created.ghinNumber} • Index ${created.handicapIndex}`,
        importance: 'HIGH',
      },
    },
  ]);

  let scoresResp: GhinScore[] = [];
  try {
    scoresResp = await getGolferScores(ghinNumber);
    console.log(`[sync] ${ghinNumber}: GHIN scores fetched — ${scoresResp.length} rounds`);
  } catch (err) {
    console.error(
      `[sync] ${ghinNumber}: GHIN scores fetch FAILED:`,
      err instanceof Error ? err.message : err,
    );
  }

  let revisionsResp: Awaited<ReturnType<typeof getGolferHandicapRevisions>> = [];
  try {
    revisionsResp = await getGolferHandicapRevisions(ghinNumber);
    console.log(`[sync] ${ghinNumber}: GHIN revisions fetched — ${revisionsResp.length} entries`);
  } catch (err) {
    console.error(
      `[sync] ${ghinNumber}: GHIN revisions fetch FAILED:`,
      err instanceof Error ? err.message : err,
    );
  }

  if (scoresResp.length > 0) {
    if (scoresResp.some((s) => s.courseName === 'Unknown Course')) {
      const uniqueCourses = await buildUniqueCourseLookup();
      scoresResp = scoresResp.map((s) => resolveUnknownCourse(s, uniqueCourses));
    }
    try {
      // Existing score rows have stable ids (GHIN's score id is the PK).
      // Re-adding a golfer or sync'ing one we've already onboarded would
      // hit a PK conflict on those rows, so we no-op on conflict and only
      // persist genuinely new rounds. This also means historical course
      // names captured via the legacy /scores.json?golfer_id=… endpoint
      // are preserved across the new per-golfer endpoint switch.
      await db
        .insert(scoresTbl)
        .values(
          scoresResp.map((s) => ({
            id: s.id,
            golferId: created.id,
            datePlayed: s.date,
            courseName: s.courseName,
            score: s.score,
            adjustedGrossScore: s.adjustedGrossScore,
            netScore: s.netScore,
            courseRating: s.courseRating ?? null,
            courseSlope: s.courseSlope ?? null,
            teeColor: s.teeColor ?? null,
            numberOfHoles: s.numberOfHoles ?? null,
            holesPlayed: s.holesPlayed ?? null,
            toParDisplay: s.toParDisplay ?? null,
            handicapIndexAtTime: s.handicapIndexAtTime ?? null,
            holeDetails: s.holeDetails ? JSON.stringify(s.holeDetails) : null,
            roundStatistics: s.roundStatistics
              ? JSON.stringify(s.roundStatistics)
              : null,
          })),
        )
        .onConflictDoNothing();
      console.log(`[sync] ${ghinNumber}: persisted ${scoresResp.length} score rows`);
    } catch (err) {
      console.error(
        `[sync] ${ghinNumber}: score insert FAILED:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  if (revisionsResp.length > 0) {
    try {
      // Bare onConflictDoNothing (no target) matches any unique-violation
      // and skips the offending row. Specifying a target requires the
      // exact partial-index predicate, which the Neon HTTP driver
      // doesn't always serialize correctly — the unconditional form
      // lets us keep idempotency without that fragility.
      await db
        .insert(revisionsTbl)
        .values(
          revisionsResp.map((r) => ({
            golferId: created.id,
            ghinRevisionId: r.ghinRevisionId ?? null,
            revisionDate: r.date,
            handicapIndex: r.handicap,
            club: r.club ?? null,
            lowHandicapIndex: r.lowHandicapIndex ?? null,
            isSoftCap: r.isSoftCap === true ? 'Y' : r.isSoftCap === false ? 'N' : null,
            isHardCap: r.isHardCap === true ? 'Y' : r.isHardCap === false ? 'N' : null,
            hiBeforeSoftCap: r.hiBeforeSoftCap ?? null,
          })),
        )
        .onConflictDoNothing();
      console.log(
        `[sync] ${ghinNumber}: persisted ${revisionsResp.length} handicap revisions`,
      );
    } catch (err) {
      console.error(
        `[sync] ${ghinNumber}: revision insert FAILED:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  // Statistics endpoint dropped — `/golfers/{id}/statistics.json` is no
  // longer authorized for non-self GHINs. We aggregate the per-round
  // `statistics` blocks (now persisted on each Score row) at read time
  // in the profile API, which is fresher anyway.

  let scoreDrafts: TimedDraft[] = [];
  try {
    scoreDrafts = await emitMissingScoreFeedEvents(created.id, created.fullName);
    console.log(
      `[sync] ${ghinNumber}: emitted ${scoreDrafts.length} score-derived feed drafts`,
    );
  } catch (err) {
    console.error(
      `[sync] ${ghinNumber}: emitMissingScoreFeedEvents FAILED:`,
      err instanceof Error ? err.message : err,
    );
  }

  await persistDrafts(created.id, scoreDrafts);

  return {
    ghinNumber,
    golferId: created.id,
    fullName: created.fullName,
    newScores: scoresResp.length,
    newRevisions: revisionsResp.length,
    feedEventsCreated: 1 + scoreDrafts.length,
    backfilledScoreEvents: scoreDrafts.length,
    isNewGolfer: true,
  };
}

/**
 * Re-sync an existing golfer. Performs delta detection and emits feed events
 * for any genuinely new scores, low rounds, or handicap movements.
 */
export async function syncGolfer(ghinNumber: string): Promise<SyncResult> {
  console.log(`[sync] syncGolfer: ${ghinNumber}`);
  const [golfer] = await db
    .select()
    .from(golfers)
    .where(eq(golfers.ghinNumber, ghinNumber))
    .limit(1);
  if (!golfer) {
    throw new Error(`Golfer with GHIN ${ghinNumber} is not on the roster.`);
  }

  const [existingScores, existingRevisions] = await Promise.all([
    db.select().from(scoresTbl).where(eq(scoresTbl.golferId, golfer.id)),
    db.select().from(revisionsTbl).where(eq(revisionsTbl.golferId, golfer.id)),
  ]);
  console.log(
    `[sync] ${ghinNumber}: cached ${existingScores.length} scores, ${existingRevisions.length} revisions`,
  );

  const details = await searchGolferByGhin(ghinNumber);
  console.log(
    `[sync] ${ghinNumber}: GHIN profile fetched — index ${details.handicapIndex} (was ${golfer.handicapIndex})`,
  );

  let scoresResp: GhinScore[] = [];
  try {
    scoresResp = await getGolferScores(ghinNumber);
    console.log(`[sync] ${ghinNumber}: GHIN returned ${scoresResp.length} scores`);
  } catch (err) {
    console.error(
      `[sync] ${ghinNumber}: GHIN scores fetch FAILED:`,
      err instanceof Error ? err.message : err,
    );
  }

  let revisionsResp: Awaited<ReturnType<typeof getGolferHandicapRevisions>> = [];
  try {
    revisionsResp = await getGolferHandicapRevisions(ghinNumber);
    console.log(`[sync] ${ghinNumber}: GHIN returned ${revisionsResp.length} revisions`);
  } catch (err) {
    console.error(
      `[sync] ${ghinNumber}: GHIN revisions fetch FAILED:`,
      err instanceof Error ? err.message : err,
    );
  }

  // --- New scores + enrich existing placeholder rows ---
  const existingById = new Map(existingScores.map((s) => [s.id, s]));
  const needsCourseLookup =
    scoresResp.some((s) => s.courseName === 'Unknown Course') ||
    existingScores.some((s) => s.courseName === 'Unknown Course' || !s.courseName.trim());
  const uniqueCourses = needsCourseLookup ? await buildUniqueCourseLookup() : new Map<string, string>();

  const resolvedScoresResp = scoresResp.map((s) => {
    const authoritative = s.courseName !== 'Unknown Course';
    const resolved = authoritative ? s : resolveUnknownCourse(s, uniqueCourses);
    return { score: resolved, authoritative };
  });

  const sortedNewScores = resolvedScoresResp
    .filter(({ score }) => !existingById.has(score.id))
    .map(({ score }) => score)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  let newScoreCount = 0;
  if (sortedNewScores.length > 0) {
    try {
      // onConflictDoNothing keeps this idempotent — a sync that overlaps
      // with another in flight, or that re-fetches the same window after
      // a transient GHIN error, never explodes on the score id PK.
      await db
        .insert(scoresTbl)
        .values(
          sortedNewScores.map((s) => ({
            id: s.id,
            golferId: golfer.id,
            datePlayed: s.date,
            courseName: s.courseName,
            score: s.score,
            adjustedGrossScore: s.adjustedGrossScore,
            netScore: s.netScore,
            courseRating: s.courseRating ?? null,
            courseSlope: s.courseSlope ?? null,
            teeColor: s.teeColor ?? null,
            numberOfHoles: s.numberOfHoles ?? null,
            holesPlayed: s.holesPlayed ?? null,
            toParDisplay: s.toParDisplay ?? null,
            handicapIndexAtTime: s.handicapIndexAtTime ?? null,
            holeDetails: s.holeDetails ? JSON.stringify(s.holeDetails) : null,
            roundStatistics: s.roundStatistics
              ? JSON.stringify(s.roundStatistics)
              : null,
          })),
        )
        .onConflictDoNothing();
      newScoreCount = sortedNewScores.length;
      console.log(`[sync] ${ghinNumber}: inserted ${newScoreCount} new scores`);
    } catch (err) {
      console.error(
        `[sync] ${ghinNumber}: score insert FAILED:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  // Upgrade existing score rows that were previously stored with missing
  // course names ("Unknown Course"), month-only dates, or missing metadata.
  const enrichedById = new Map<string, ScoreRow>();
  for (const { score: s, authoritative } of resolvedScoresResp) {
    const existing = existingById.get(s.id);
    if (!existing) continue;
    const patch: Partial<typeof scoresTbl.$inferInsert> = {};
    const upgradingFromRestricted =
      authoritative && existing.datePlayed.length < 10 && s.date.length >= 10;
    if (
      ((existing.courseName === 'Unknown Course' || !existing.courseName.trim()) ||
        upgradingFromRestricted) &&
      s.courseName &&
      s.courseName !== 'Unknown Course' &&
      s.courseName !== existing.courseName
    ) {
      patch.courseName = s.courseName;
    }
    if (existing.datePlayed.length < 10 && s.date.length >= 10) {
      patch.datePlayed = s.date;
    }
    if (!existing.teeColor && s.teeColor) {
      patch.teeColor = s.teeColor;
    }
    if (!existing.toParDisplay && s.toParDisplay) {
      patch.toParDisplay = s.toParDisplay;
    }
    if (!existing.holeDetails && s.holeDetails) {
      patch.holeDetails = JSON.stringify(s.holeDetails);
    }
    if (!existing.roundStatistics && s.roundStatistics) {
      patch.roundStatistics = JSON.stringify(s.roundStatistics);
    }
    if (Object.keys(patch).length > 0) {
      try {
        await db.update(scoresTbl).set(patch).where(eq(scoresTbl.id, existing.id));
        enrichedById.set(existing.id, { ...existing, ...patch } as ScoreRow);
      } catch (err) {
        console.error(
          `[sync] ${ghinNumber}: score enrich FAILED for ${existing.id}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }
  // Also backfill older historical "Unknown Course" rows beyond the recent
  // GHIN window using unambiguous (holes, rating, slope) matches.
  if (uniqueCourses.size > 0) {
    for (const existing of existingScores) {
      if (enrichedById.has(existing.id)) continue;
      if (existing.courseName !== 'Unknown Course' && existing.courseName.trim()) continue;
      const sig = courseSignature(
        existing.numberOfHoles,
        existing.adjustedGrossScore,
        existing.courseRating,
        existing.courseSlope,
      );
      const inferred = sig ? uniqueCourses.get(sig) : undefined;
      if (!inferred) continue;
      try {
        await db
          .update(scoresTbl)
          .set({ courseName: inferred })
          .where(eq(scoresTbl.id, existing.id));
        enrichedById.set(existing.id, { ...existing, courseName: inferred });
      } catch (err) {
        console.error(
          `[sync] ${ghinNumber}: historical course infer FAILED for ${existing.id}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }
  if (enrichedById.size > 0) {
    console.log(`[sync] ${ghinNumber}: enriched ${enrichedById.size} existing score row(s)`);
    await repairUnknownCourseFeedEvents(golfer.id, golfer.fullName, enrichedById);
  }

  // --- Holes played, for rounds stored before we kept it ---
  const unconfirmed = existingScores.filter((s) => s.holesPlayed === null);
  if (unconfirmed.length > 0) {
    try {
      const played = await getGolferHolesPlayed(ghinNumber);
      for (const s of unconfirmed) {
        const holes = played.get(s.id);
        if (holes) await db.update(scoresTbl).set({ holesPlayed: holes }).where(eq(scoresTbl.id, s.id));
      }
    } catch (err) {
      console.error(
        `[sync] ${ghinNumber}: holes-played backfill FAILED:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  // --- New revisions + revision-history events ---
  const drafts: TimedDraft[] = [];
  // Dedupe key set built from existing rows. Prefer the stable GHIN ID;
  // fall back to a `date|index` composite for legacy rows persisted
  // before the ghinRevisionId column existed.
  const knownRevisionKeys = new Set<string>();
  for (const r of existingRevisions) {
    if (r.ghinRevisionId) knownRevisionKeys.add(`id:${r.ghinRevisionId}`);
    knownRevisionKeys.add(`dh:${r.revisionDate}|${r.handicapIndex}`);
  }
  const sortedRevisions = [...revisionsResp].sort((a, b) => (a.date < b.date ? -1 : 1));
  let previousRevisionValue: number | null = null;
  if (existingRevisions.length > 0) {
    const latestKnown = [...existingRevisions].sort((a, b) =>
      a.revisionDate < b.revisionDate ? 1 : -1,
    )[0];
    const parsed = parseHandicapIndex(latestKnown.handicapIndex);
    previousRevisionValue = Number.isNaN(parsed) ? null : parsed;
  }

  let newRevisionCount = 0;
  // First-time-after-migration safety: the new /handicap_history.json
  // endpoint returns the full season worth of revisions, while the old
  // /handicap_revisions.json typically 404'd. The very next sync after a
  // schema migration would otherwise fire 50+ HANDICAP_CHANGED events for
  // months-old movements. Only publish a feed event when the revision is
  // actually recent; older entries get inserted silently so the chart and
  // history table are populated.
  const RECENT_REVISION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  for (const r of sortedRevisions) {
    const idKey = r.ghinRevisionId ? `id:${r.ghinRevisionId}` : null;
    const compositeKey = `dh:${r.date}|${r.handicap}`;
    if (
      (idKey && knownRevisionKeys.has(idKey)) ||
      knownRevisionKeys.has(compositeKey)
    ) {
      const parsed = parseHandicapIndex(r.handicap);
      if (!Number.isNaN(parsed)) previousRevisionValue = parsed;
      continue;
    }
    try {
      // Bare onConflictDoNothing — see addGolferByGhin for why we don't
      // pass a target. Postgres rejects ON CONFLICT (col, col) when the
      // matching index is partial unless the WHERE predicate is provided
      // verbatim, which Drizzle/Neon doesn't reliably serialize.
      await db
        .insert(revisionsTbl)
        .values({
          golferId: golfer.id,
          ghinRevisionId: r.ghinRevisionId ?? null,
          revisionDate: r.date,
          handicapIndex: r.handicap,
          club: r.club ?? null,
          lowHandicapIndex: r.lowHandicapIndex ?? null,
          isSoftCap: r.isSoftCap === true ? 'Y' : r.isSoftCap === false ? 'N' : null,
          isHardCap: r.isHardCap === true ? 'Y' : r.isHardCap === false ? 'N' : null,
          hiBeforeSoftCap: r.hiBeforeSoftCap ?? null,
        })
        .onConflictDoNothing();
      newRevisionCount += 1;
      if (idKey) knownRevisionKeys.add(idKey);
      knownRevisionKeys.add(compositeKey);
    } catch (err) {
      console.error(
        `[sync] ${ghinNumber}: revision insert FAILED for ${r.date} (${r.handicap}):`,
        err instanceof Error ? err.message : err,
      );
      const parsed = parseHandicapIndex(r.handicap);
      if (!Number.isNaN(parsed)) previousRevisionValue = parsed;
      continue;
    }

    const revTs = Date.parse(r.date);
    const isRecent = Number.isFinite(revTs) && now - revTs <= RECENT_REVISION_WINDOW_MS;
    if (isRecent) {
      const draft = buildRevisionFromHistoryEvent(golfer, r, previousRevisionValue);
      if (draft) drafts.push({ draft, createdAt: NOW() });
    }
    const parsed = parseHandicapIndex(r.handicap);
    if (!Number.isNaN(parsed)) previousRevisionValue = parsed;
  }

  // Statistics endpoint dropped — see addGolferByGhin for context.

  // --- Score-derived events: idempotent backfill ---
  let scoreDrafts: TimedDraft[] = [];
  try {
    scoreDrafts = await emitMissingScoreFeedEvents(golfer.id, golfer.fullName);
    console.log(`[sync] ${ghinNumber}: emitted ${scoreDrafts.length} score-derived drafts`);
  } catch (err) {
    console.error(
      `[sync] ${ghinNumber}: emitMissingScoreFeedEvents FAILED:`,
      err instanceof Error ? err.message : err,
    );
  }
  drafts.push(...scoreDrafts);

  // --- Live handicap snapshot delta ---
  const handicapDraft = buildHandicapChangedEvent(
    golfer,
    {
      handicapIndexValue: golfer.handicapIndexValue,
      revisionDate: golfer.revisionDate,
    },
    {
      handicapIndexValue: details.handicapIndexValue,
      handicapIndex: details.handicapIndex,
      revisionDate: details.revisionDate,
    },
  );
  if (handicapDraft) {
    const alreadyFired = drafts.some(
      ({ draft }) =>
        draft.type === 'HANDICAP_CHANGED' &&
        draft.payload &&
        Math.round(((draft.payload.next as number) ?? 0) * 10) ===
          Math.round(details.handicapIndexValue * 10),
    );
    if (!alreadyFired) drafts.push({ draft: handicapDraft, createdAt: NOW() });
  }

  // --- Persist golfer-level updates ---
  await db
    .update(golfers)
    .set({
      firstName: details.firstName,
      lastName: details.lastName,
      fullName: details.fullName,
      handicapIndex: details.handicapIndex,
      handicapIndexValue: details.handicapIndexValue,
      lowHandicapIndex: details.lowHandicapIndex ?? golfer.lowHandicapIndex,
      club: details.club ?? golfer.club,
      association: details.association ?? golfer.association,
      status: details.status ?? golfer.status,
      revisionDate: details.revisionDate ?? golfer.revisionDate,
      lastSyncedAt: NOW(),
    })
    .where(eq(golfers.id, golfer.id));

  await persistDrafts(golfer.id, drafts);

  return {
    ghinNumber,
    golferId: golfer.id,
    fullName: golfer.fullName,
    newScores: newScoreCount,
    newRevisions: newRevisionCount,
    feedEventsCreated: drafts.length,
    backfilledScoreEvents: scoreDrafts.length,
    isNewGolfer: false,
  };
}

/**
 * Sync every golfer on the roster with bounded concurrency.
 */
export async function syncAllGolfers(concurrency = 3): Promise<SyncResult[]> {
  const all = await db
    .select({ ghinNumber: golfers.ghinNumber })
    .from(golfers)
    .where(and(isNotNull(golfers.ghinNumber), eq(golfers.active, true)));
  const results: SyncResult[] = [];
  let cursor = 0;

  async function worker() {
    while (cursor < all.length) {
      const idx = cursor++;
      const ghinNumber = all[idx].ghinNumber;
      if (!ghinNumber) continue;
      try {
        results.push(await syncGolfer(ghinNumber));
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[sync] failed for GHIN ${ghinNumber}`, err);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, all.length) }, worker));
  return results;
}

export interface BackfillResult {
  ghinNumber: string;
  fullName: string;
  feedEventsCreated: number;
}

export async function backfillGolferFeed(ghinNumber: string): Promise<BackfillResult> {
  const [golfer] = await db
    .select({ id: golfers.id, fullName: golfers.fullName })
    .from(golfers)
    .where(eq(golfers.ghinNumber, ghinNumber))
    .limit(1);
  if (!golfer) throw new Error(`Golfer with GHIN ${ghinNumber} is not on the roster.`);
  const drafts = await emitMissingScoreFeedEvents(golfer.id, golfer.fullName);
  await persistDrafts(golfer.id, drafts);
  return {
    ghinNumber,
    fullName: golfer.fullName,
    feedEventsCreated: drafts.length,
  };
}

export async function backfillRosterFeed(): Promise<BackfillResult[]> {
  const all = await db
    .select({ ghinNumber: golfers.ghinNumber })
    .from(golfers)
    .where(and(isNotNull(golfers.ghinNumber), eq(golfers.active, true)));
  const out: BackfillResult[] = [];
  for (const g of all) {
    if (!g.ghinNumber) continue;
    try {
      out.push(await backfillGolferFeed(g.ghinNumber));
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[backfill] failed for GHIN ${g.ghinNumber}`, err);
    }
  }
  return out;
}

export async function removeGolfer(ghinNumber: string): Promise<void> {
  await db.delete(golfers).where(eq(golfers.ghinNumber, ghinNumber));
}

export async function postAdminAnnouncement(input: {
  headline: string;
  details?: string | null;
  importance?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}): Promise<void> {
  await db.insert(feedEvents).values({
    type: 'ADMIN_ANNOUNCEMENT',
    headline: input.headline,
    details: input.details ?? null,
    importance: input.importance ?? 'HIGH',
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Put right feed stories written when partial rounds were taken for 18 holes:
 * a low-round alert for one is removed, and its score story is reworded to say
 * how many holes it was. Also labels older 9-hole alerts as 9-hole. Only
 * touches stories that are wrong, so it can run on every sync.
 */
async function repairRoundLengthFeedEvents(fullName: string, scoreRows: ScoreRow[]): Promise<void> {
  const rounds = new Map(scoreRows.filter((r) => holesPlayed(r) !== 18).map((r) => [r.id, r]));
  const golferId = scoreRows[0]?.golferId;
  if (!golferId || rounds.size === 0) return;
  const events = await db
    .select()
    .from(feedEvents)
    .where(
      and(
        eq(feedEvents.golferId, golferId),
        inArray(feedEvents.type, ['SCORE_POSTED', 'LOW_ROUND_ALERT']),
      ),
    );
  for (const event of events) {
    const row = rounds.get(scoreIdOf(event.payload) ?? '');
    if (!row) continue;
    const partial = isPartialRound(row);
    if (event.type === 'LOW_ROUND_ALERT') {
      if (partial) {
        await db.delete(feedEvents).where(eq(feedEvents.id, event.id));
      } else if (!event.headline.includes(' fires a 9-hole ')) {
        await db
          .update(feedEvents)
          .set({ headline: event.headline.replace(' fires a ', ' fires a 9-hole ') })
          .where(eq(feedEvents.id, event.id));
      }
    } else if (partial) {
      const { headline, details = null } = buildScorePostedEvent({ fullName }, scoreRowToGhinScore(row));
      if (headline !== event.headline || details !== event.details) {
        await db.update(feedEvents).set({ headline, details }).where(eq(feedEvents.id, event.id));
      }
    }
  }
}

/** The same repair for everyone, from the database alone. Run at server start. */
export async function repairRosterRoundLengthEvents(): Promise<void> {
  const roster = await db.select({ id: golfers.id, fullName: golfers.fullName }).from(golfers);
  for (const golfer of roster) {
    const rows = await db.select().from(scoresTbl).where(eq(scoresTbl.golferId, golfer.id));
    await repairRoundLengthFeedEvents(golfer.fullName, rows);
  }
}

function scoreIdOf(payload: string | null): string | null {
  try {
    const { scoreId } = JSON.parse(payload ?? '{}') as { scoreId?: unknown };
    return typeof scoreId === 'string' ? scoreId : null;
  } catch {
    return null;
  }
}

async function emitMissingScoreFeedEvents(
  golferId: string,
  fullName: string,
): Promise<TimedDraft[]> {
  const [scoreRows, publishedScorePosted, publishedLowRound, publishedHandicapKeys] =
    await Promise.all([
      db
        .select()
        .from(scoresTbl)
        .where(eq(scoresTbl.golferId, golferId))
        .orderBy(asc(scoresTbl.datePlayed)),
      getPublishedScoreIds(golferId, 'SCORE_POSTED'),
      getPublishedScoreIds(golferId, 'LOW_ROUND_ALERT'),
      getPublishedHandicapKeys(golferId),
    ]);

  await repairRoundLengthFeedEvents(fullName, scoreRows);

  const drafts: TimedDraft[] = [];
  let runningLowest9: number | null = null;
  let runningLowest18: number | null = null;
  let lastSeenIndex: number | null = null;

  for (const row of scoreRows) {
    const ghinScore = scoreRowToGhinScore(row);
    const createdAt = parseDateOrNow(row.datePlayed);
    const holes = holesPlayed(ghinScore);
    const peer = holes === 9 ? runningLowest9 : runningLowest18;

    if (!publishedScorePosted.has(row.id)) {
      drafts.push({ draft: buildScorePostedEvent({ fullName }, ghinScore), createdAt });
    }
    if (!publishedLowRound.has(row.id)) {
      const lowDraft = buildLowRoundEvent({ fullName }, ghinScore, peer);
      if (lowDraft) drafts.push({ draft: lowDraft, createdAt });
    }

    // Derive a HANDICAP_CHANGED event whenever the index recorded on this
    // score differs from the previous score's index. GHIN's
    // /handicap_revisions.json endpoint is unavailable for many accounts
    // (404), so we rebuild revision history from the score history instead.
    const currIndex = parseHandicapIndex(row.handicapIndexAtTime ?? '');
    if (Number.isFinite(currIndex)) {
      if (lastSeenIndex !== null && Number.isFinite(lastSeenIndex)) {
        const prevRounded = Math.round(lastSeenIndex * 10) / 10;
        const nextRounded = Math.round(currIndex * 10) / 10;
        if (prevRounded !== nextRounded) {
          const dedupeKey = `${row.id}:${nextRounded}`;
          if (!publishedHandicapKeys.has(dedupeKey)) {
            const draft = buildIndexMovementFromScores(
              { fullName },
              prevRounded,
              nextRounded,
              row.datePlayed,
              row.id,
            );
            drafts.push({ draft, createdAt });
          }
        }
      }
      lastSeenIndex = currIndex;
    }

    if (holes === 9) {
      if (runningLowest9 == null || row.adjustedGrossScore < runningLowest9) {
        runningLowest9 = row.adjustedGrossScore;
      }
    } else if (holes === 18) {
      if (runningLowest18 == null || row.adjustedGrossScore < runningLowest18) {
        runningLowest18 = row.adjustedGrossScore;
      }
    }
  }

  return drafts;
}

/**
 * Build a HANDICAP_CHANGED draft from a score-to-score index movement.
 */
function buildIndexMovementFromScores(
  golfer: { fullName: string },
  prevRounded: number,
  nextRounded: number,
  scoreDate: string,
  scoreId: string,
): DraftFeedEvent {
  const delta = Math.round((nextRounded - prevRounded) * 10) / 10;
  const movement = formatIndexMovement(delta);
  const importance: DraftFeedEvent['importance'] =
    Math.abs(delta) >= 1 ? 'HIGH' : Math.abs(delta) >= 0.3 ? 'MEDIUM' : 'LOW';
  return {
    type: 'HANDICAP_CHANGED',
    headline: `${golfer.fullName}'s handicap index ${movement.verb} by ${movement.magnitude} to ${formatHandicapForHeadline(nextRounded)}`,
    details: `Previous ${formatHandicapForHeadline(prevRounded)} • after round on ${scoreDate}`,
    importance,
    payload: { previous: prevRounded, next: nextRounded, delta, scoreId },
  };
}

function formatHandicapForHeadline(value: number): string {
  if (value < 0) return `+${Math.abs(value).toFixed(1)}`;
  return value.toFixed(1);
}

/**
 * Set of "scoreId:nextRoundedIndex" keys for HANDICAP_CHANGED events we've
 * already published — used to dedupe the score-derived index movements.
 */
async function getPublishedHandicapKeys(golferId: string): Promise<Set<string>> {
  const events = await db
    .select({ payload: feedEvents.payload })
    .from(feedEvents)
    .where(and(eq(feedEvents.golferId, golferId), eq(feedEvents.type, 'HANDICAP_CHANGED')));
  const out = new Set<string>();
  for (const e of events) {
    if (!e.payload) continue;
    try {
      const parsed = JSON.parse(e.payload) as { scoreId?: unknown; next?: unknown };
      if (typeof parsed.scoreId === 'string' && typeof parsed.next === 'number') {
        out.add(`${parsed.scoreId}:${parsed.next}`);
      }
    } catch {
      /* malformed payload — ignore */
    }
  }
  return out;
}

function courseSignature(
  numberOfHoles: number | null | undefined,
  adjustedGrossScore: number,
  courseRating: string | null | undefined,
  courseSlope: string | null | undefined,
): string | null {
  if (!courseRating || !courseSlope) return null;
  const rating = Number(courseRating);
  const slope = Number(courseSlope);
  if (!Number.isFinite(rating) || !Number.isFinite(slope)) return null;
  const holes =
    numberOfHoles === 9 || numberOfHoles === 18
      ? numberOfHoles
      : adjustedGrossScore < 60
        ? 9
        : 18;
  return `${holes}|${rating.toFixed(1)}|${Math.round(slope)}`;
}

async function buildUniqueCourseLookup(): Promise<Map<string, string>> {
  const rows = await db
    .select({
      courseName: scoresTbl.courseName,
      courseRating: scoresTbl.courseRating,
      courseSlope: scoresTbl.courseSlope,
      numberOfHoles: scoresTbl.numberOfHoles,
      adjustedGrossScore: scoresTbl.adjustedGrossScore,
    })
    .from(scoresTbl)
    .where(
      and(
        ne(scoresTbl.courseName, 'Unknown Course'),
        isNotNull(scoresTbl.courseRating),
        isNotNull(scoresTbl.courseSlope),
      ),
    );
  const candidates = new Map<string, Set<string>>();
  for (const r of rows) {
    const name = r.courseName.trim();
    if (!name || name === 'Unknown Course') continue;
    const sig = courseSignature(r.numberOfHoles, r.adjustedGrossScore, r.courseRating, r.courseSlope);
    if (!sig) continue;
    let set = candidates.get(sig);
    if (!set) {
      set = new Set();
      candidates.set(sig, set);
    }
    set.add(name);
  }
  const unique = new Map<string, string>();
  for (const [sig, names] of candidates) {
    if (names.size === 1) unique.set(sig, names.values().next().value!);
  }
  return unique;
}

function resolveUnknownCourse(score: GhinScore, uniqueCourses: Map<string, string>): GhinScore {
  if (score.courseName !== 'Unknown Course' || uniqueCourses.size === 0) return score;
  const sig = courseSignature(
    score.numberOfHoles,
    score.adjustedGrossScore,
    score.courseRating,
    score.courseSlope,
  );
  const inferred = sig ? uniqueCourses.get(sig) : undefined;
  return inferred ? { ...score, courseName: inferred } : score;
}

async function repairUnknownCourseFeedEvents(
  golferId: string,
  fullName: string,
  enrichedById: Map<string, ScoreRow>,
): Promise<void> {
  try {
    const events = await db
      .select({
        id: feedEvents.id,
        type: feedEvents.type,
        headline: feedEvents.headline,
        payload: feedEvents.payload,
      })
      .from(feedEvents)
      .where(
        and(
          eq(feedEvents.golferId, golferId),
          inArray(feedEvents.type, ['SCORE_POSTED', 'LOW_ROUND_ALERT']),
        ),
      );
    let repaired = 0;
    for (const ev of events) {
      if (!ev.headline.includes('Unknown Course') || !ev.payload) continue;
      let scoreId: string | null = null;
      try {
        const parsed = JSON.parse(ev.payload) as { scoreId?: unknown };
        if (typeof parsed.scoreId === 'string') scoreId = parsed.scoreId;
      } catch {
        continue;
      }
      if (!scoreId) continue;
      const updated = enrichedById.get(scoreId);
      if (!updated || updated.courseName === 'Unknown Course') continue;

      if (ev.type === 'SCORE_POSTED') {
        const rebuilt = buildScorePostedEvent({ fullName }, scoreRowToGhinScore(updated));
        await db
          .update(feedEvents)
          .set({
            headline: rebuilt.headline,
            details: rebuilt.details ?? null,
            payload: rebuilt.payload ? JSON.stringify(rebuilt.payload) : ev.payload,
            createdAt: parseDateOrNow(updated.datePlayed),
          })
          .where(eq(feedEvents.id, ev.id));
        repaired += 1;
      } else if (ev.type === 'LOW_ROUND_ALERT') {
        await db
          .update(feedEvents)
          .set({
            headline: ev.headline.replace('at Unknown Course', `at ${updated.courseName}`),
            createdAt: parseDateOrNow(updated.datePlayed),
          })
          .where(eq(feedEvents.id, ev.id));
        repaired += 1;
      }
    }
    if (repaired > 0) {
      console.log(`[sync] repaired ${repaired} Unknown Course feed event(s) for golfer ${golferId}`);
    }
  } catch (err) {
    console.error(
      `[sync] repairUnknownCourseFeedEvents FAILED for golfer ${golferId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

async function getPublishedScoreIds(
  golferId: string,
  type: 'SCORE_POSTED' | 'LOW_ROUND_ALERT',
): Promise<Set<string>> {
  const events = await db
    .select({ payload: feedEvents.payload })
    .from(feedEvents)
    .where(and(eq(feedEvents.golferId, golferId), eq(feedEvents.type, type)));
  const out = new Set<string>();
  for (const e of events) {
    if (!e.payload) continue;
    try {
      const parsed = JSON.parse(e.payload) as { scoreId?: unknown };
      if (typeof parsed.scoreId === 'string') out.add(parsed.scoreId);
    } catch {
      /* malformed payload — ignore */
    }
  }
  return out;
}

function scoreRowToGhinScore(row: ScoreRow): GhinScore {
  return {
    id: row.id,
    date: row.datePlayed,
    courseName: row.courseName,
    score: row.score,
    adjustedGrossScore: row.adjustedGrossScore,
    netScore: row.netScore,
    courseRating: row.courseRating ?? undefined,
    courseSlope: row.courseSlope ?? undefined,
    teeColor: row.teeColor ?? undefined,
    numberOfHoles: row.numberOfHoles ?? undefined,
    holesPlayed: row.holesPlayed ?? undefined,
    holeDetails: row.holeDetails ? (JSON.parse(row.holeDetails) as GhinHoleDetail[]) : undefined,
    toParDisplay: row.toParDisplay ?? undefined,
    handicapIndexAtTime: row.handicapIndexAtTime ?? undefined,
  };
}

function parseDateOrNow(iso: string): Date {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return NOW();
  return new Date(t + 12 * 60 * 60 * 1000);
}

async function persistDrafts(
  golferId: string | null,
  drafts: TimedDraft[],
): Promise<void> {
  if (drafts.length === 0) return;
  try {
    await db.insert(feedEvents).values(
      drafts.map(({ draft, createdAt }) => ({
        golferId,
        type: draft.type,
        headline: draft.headline,
        details: draft.details ?? null,
        importance: draft.importance,
        payload: draft.payload ? JSON.stringify(draft.payload) : null,
        createdAt,
      })),
    );
    console.log(
      `[sync] persisted ${drafts.length} feed event(s)${golferId ? ` for golfer ${golferId}` : ''}`,
    );
  } catch (err) {
    console.error(
      `[sync] feed event insert FAILED${golferId ? ` for golfer ${golferId}` : ''}:`,
      err instanceof Error ? err.message : err,
    );
    // Re-throw so callers can include the failure in their HTTP response.
    throw err;
  }
}

/**
 * Statistics endpoint deprecation note: the dedicated
 * `/golfers/{id}/statistics.json` endpoint stopped being authorized for
 * non-self GHINs. Stats are now aggregated on read from the per-round
 * `roundStatistics` blocks persisted on each Score row, which is fresher
 * (no separate sync needed) and works for every roster member.
 */
