// src/lib/services/cupFinal.ts
//
// The end of the season: its last day, starting the final day (which closes
// the regular season and fixes the head start) and a playoff's winner.

import { and, count, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, cupMatches, cupSeasons, cupTeamMembers } from '@/lib/db';
import { getCurrentSeason, getTeams, lockSeason, syncSeasonFeed } from '@/lib/services/cup';
import { createNotFoundError, createValidationError } from '@/lib/utils/error';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .nullable();

export const finalActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('dates'), seasonEndsOn: day, finalDate: day }),
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('reopen') }),
  z.object({ action: z.literal('playoff'), winnerTeamId: z.string().min(1).nullable() }),
]);
export type FinalAction = z.infer<typeof finalActionSchema>;

export async function runFinalAction(input: FinalAction): Promise<void> {
  const season = await getCurrentSeason();
  if (!season) throw createValidationError('Set up the season first.');
  if (season.status === 'COMPLETE') throw createValidationError('This season is complete.');

  await db.transaction(async (tx) => {
    await lockSeason(tx, season.id);
    const set = (patch: Partial<typeof cupSeasons.$inferInsert>) =>
      tx.update(cupSeasons).set(patch).where(eq(cupSeasons.id, season.id));
    switch (input.action) {
      case 'dates':
        if (input.seasonEndsOn && input.finalDate && input.finalDate <= input.seasonEndsOn) {
          throw createValidationError('The final day has to be after the regular season ends.');
        }
        await set({ seasonEndsOn: input.seasonEndsOn, finalDate: input.finalDate });
        await tx
          .update(cupMatches)
          .set({ playDate: input.finalDate })
          .where(and(eq(cupMatches.seasonId, season.id), eq(cupMatches.stage, 'FINAL')));
        break;
      case 'start': {
        const [{ n }] = await tx
          .select({ n: count() })
          .from(cupMatches)
          .where(and(eq(cupMatches.seasonId, season.id), eq(cupMatches.stage, 'FINAL')));
        if (n === 0) throw createValidationError('Plan the final day first: it has no matches yet.');
        await set({ finalStartedAt: new Date() });
        break;
      }
      case 'reopen':
        await set({ finalStartedAt: null, playoffWinnerTeamId: null });
        break;
      case 'playoff': {
        const teams = await getTeams(season.id, tx);
        if (input.winnerTeamId && !teams.some((t) => t.id === input.winnerTeamId)) {
          throw createValidationError('Unknown team.');
        }
        await set({ playoffWinnerTeamId: input.winnerTeamId });
        break;
      }
    }
    // Result stories carry the score, which all of these can change.
    await syncSeasonFeed(tx, season.id);
  });
}

/** Mark a player as playing only one session of the final day. */
export async function setOneSession(golferId: string, oneSession: boolean): Promise<void> {
  const season = await getCurrentSeason();
  const changed = season
    ? await db
        .update(cupTeamMembers)
        .set({ oneSession })
        .where(and(eq(cupTeamMembers.seasonId, season.id), eq(cupTeamMembers.golferId, golferId)))
        .returning({ golferId: cupTeamMembers.golferId })
    : [];
  if (!changed.length) throw createNotFoundError('That golfer is not playing this season.');
}
