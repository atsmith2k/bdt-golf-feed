// src/lib/services/cupDues.ts
//
// A record of the season's dues: who has paid in, what is owed back and what
// is in the pot. Admins only. It moves no money; it remembers who did.

import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, cupDuesEntries, cupSeasons, cupTeamMembers, golfers } from '@/lib/db';
import { getCurrentSeason } from '@/lib/services/cup';
import { createNotFoundError, createValidationError } from '@/lib/utils/error';
import type { DuesDTO } from '@/types/cup';

const cents = z.number().int().positive().max(10_000_000);
const method = z.enum(['CASH', 'VENMO', 'OTHER']);

export const duesActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('setDues'), amountCents: cents.nullable() }),
  z.object({ action: z.literal('paid'), golferId: z.string().min(1), amountCents: cents, method }),
  /** Money to pay back. It stays in the pot until it is settled. */
  z.object({
    action: z.literal('owe'),
    golferId: z.string().min(1),
    amountCents: cents,
    note: z.string().trim().max(200).default(''),
  }),
  z.object({ action: z.literal('settle'), entryId: z.string().min(1), method }),
  z.object({ action: z.literal('remove'), entryId: z.string().min(1) }),
]);
export type DuesAction = z.infer<typeof duesActionSchema>;

export async function getDues(): Promise<DuesDTO> {
  const season = await getCurrentSeason();
  if (!season) return { duesCents: null, potCents: 0, owedCents: 0, players: [], entries: [] };
  const [members, entries] = await Promise.all([
    db
      .select({ golferId: golfers.id, fullName: golfers.fullName, teamId: cupTeamMembers.teamId })
      .from(cupTeamMembers)
      .innerJoin(golfers, eq(golfers.id, cupTeamMembers.golferId))
      .where(eq(cupTeamMembers.seasonId, season.id))
      .orderBy(asc(golfers.fullName)),
    db
      .select()
      .from(cupDuesEntries)
      .where(eq(cupDuesEntries.seasonId, season.id))
      .orderBy(asc(cupDuesEntries.createdAt), asc(cupDuesEntries.id)),
  ]);
  const sum = (rows: typeof entries) => rows.reduce((t, e) => t + e.amountCents, 0);
  const paidIn = entries.filter((e) => e.direction === 'IN');
  const paidOut = entries.filter((e) => e.direction === 'OUT');
  return {
    duesCents: season.duesCents,
    potCents: sum(paidIn) - sum(paidOut.filter((e) => e.settled)),
    owedCents: sum(paidOut.filter((e) => !e.settled)),
    players: members.map((m) => ({
      ...m,
      paidCents: sum(paidIn.filter((e) => e.golferId === m.golferId)),
    })),
    entries: entries.map((e) => ({
      id: e.id,
      golferName: e.golferName,
      direction: e.direction === 'OUT' ? 'OUT' : 'IN',
      amountCents: e.amountCents,
      method: e.method as DuesDTO['entries'][number]['method'],
      settled: e.settled,
      note: e.note,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function runDuesAction(input: DuesAction): Promise<void> {
  const season = await getCurrentSeason();
  if (!season) throw createValidationError('Set up the season first.');

  switch (input.action) {
    case 'setDues':
      await db.update(cupSeasons).set({ duesCents: input.amountCents }).where(eq(cupSeasons.id, season.id));
      return;
    case 'paid':
    case 'owe': {
      const [golfer] = await db
        .select({ fullName: golfers.fullName })
        .from(golfers)
        .where(eq(golfers.id, input.golferId))
        .limit(1);
      if (!golfer) throw createNotFoundError('Golfer not found.');
      const paid = input.action === 'paid';
      await db.insert(cupDuesEntries).values({
        seasonId: season.id,
        golferId: input.golferId,
        // Kept in case the golfer is removed later: the money still happened.
        golferName: golfer.fullName,
        direction: paid ? 'IN' : 'OUT',
        amountCents: input.amountCents,
        method: paid ? input.method : null,
        settled: paid,
        note: paid ? null : input.note || null,
      });
      return;
    }
    case 'settle':
    case 'remove': {
      const which = and(eq(cupDuesEntries.id, input.entryId), eq(cupDuesEntries.seasonId, season.id));
      const changed =
        input.action === 'remove'
          ? await db.delete(cupDuesEntries).where(which).returning({ id: cupDuesEntries.id })
          : await db
              .update(cupDuesEntries)
              .set({ settled: true, method: input.method })
              .where(and(which, eq(cupDuesEntries.settled, false)))
              .returning({ id: cupDuesEntries.id });
      if (!changed.length) throw createNotFoundError('That entry has already changed. Refresh the page.');
    }
  }
}
