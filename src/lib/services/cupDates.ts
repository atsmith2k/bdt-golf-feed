// src/lib/services/cupDates.ts
//
// The availability poll for the final day: dates the organisers put up, and
// who can make each one. Organisers can answer for somebody who told them in
// person, since not everyone signs in.

import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, cupPollAnswers, cupPollDates, cupTeamMembers } from '@/lib/db';
import { getCurrentSeason } from '@/lib/services/cup';
import { createNotFoundError, createUnauthorizedError, createValidationError } from '@/lib/utils/error';
import type { MatchActor, PollAnswer, PollDateDTO } from '@/types/cup';

const MAX_DATES = 30;

export const datesActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('answer'),
    dateId: z.string().min(1),
    golferId: z.string().min(1),
    /** Null takes the answer back. */
    answer: z.enum(['YES', 'MAYBE', 'NO']).nullable(),
  }),
  z.object({ action: z.literal('add'), date: z.iso.date() }),
  z.object({ action: z.literal('remove'), dateId: z.string().min(1) }),
]);
export type DatesAction = z.infer<typeof datesActionSchema>;

export async function getPollDates(): Promise<PollDateDTO[]> {
  const season = await getCurrentSeason();
  if (!season) return [];
  const [dates, answers] = await Promise.all([
    db.select().from(cupPollDates).where(eq(cupPollDates.seasonId, season.id)).orderBy(asc(cupPollDates.date)),
    db
      .select({
        pollDateId: cupPollAnswers.pollDateId,
        golferId: cupPollAnswers.golferId,
        answer: cupPollAnswers.answer,
      })
      .from(cupPollAnswers)
      .innerJoin(cupPollDates, eq(cupPollDates.id, cupPollAnswers.pollDateId))
      .where(eq(cupPollDates.seasonId, season.id)),
  ]);
  return dates.map((d) => ({
    id: d.id,
    date: d.date,
    answers: Object.fromEntries(
      answers.filter((a) => a.pollDateId === d.id).map((a) => [a.golferId, a.answer as PollAnswer]),
    ),
  }));
}

/** `actor.anyMatch` (captains, committee, admins) runs the poll and answers for anyone. */
export async function runDatesAction(input: DatesAction, actor: MatchActor): Promise<void> {
  const season = await getCurrentSeason();
  if (!season) throw createValidationError('Set up the season first.');

  if (input.action === 'add') {
    if (!actor.anyMatch) throw createUnauthorizedError('Only captains, committee members and admins can do that.');
    const existing = await getPollDates();
    if (existing.length >= MAX_DATES) throw createValidationError(`That is enough dates: ${MAX_DATES} at most.`);
    await db.insert(cupPollDates).values({ seasonId: season.id, date: input.date }).onConflictDoNothing();
    return;
  }

  const [date] = await db
    .select()
    .from(cupPollDates)
    .where(and(eq(cupPollDates.id, input.dateId), eq(cupPollDates.seasonId, season.id)))
    .limit(1);
  if (!date) throw createNotFoundError('That date is no longer in the poll.');

  if (input.action === 'remove') {
    if (!actor.anyMatch) throw createUnauthorizedError('Only captains, committee members and admins can do that.');
    await db.delete(cupPollDates).where(eq(cupPollDates.id, date.id));
    return;
  }

  if (!actor.anyMatch && input.golferId !== actor.golferId) {
    throw createUnauthorizedError('You can only answer for yourself.');
  }
  const [member] = await db
    .select({ golferId: cupTeamMembers.golferId })
    .from(cupTeamMembers)
    .where(and(eq(cupTeamMembers.seasonId, season.id), eq(cupTeamMembers.golferId, input.golferId)))
    .limit(1);
  if (!member) throw createValidationError('That golfer is not playing this season.');

  if (input.answer === null) {
    await db
      .delete(cupPollAnswers)
      .where(and(eq(cupPollAnswers.pollDateId, date.id), eq(cupPollAnswers.golferId, input.golferId)));
    return;
  }
  await db
    .insert(cupPollAnswers)
    .values({ pollDateId: date.id, golferId: input.golferId, answer: input.answer })
    .onConflictDoUpdate({
      target: [cupPollAnswers.pollDateId, cupPollAnswers.golferId],
      set: { answer: input.answer },
    });
}
