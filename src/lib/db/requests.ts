import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const rosterRequests = pgTable('RosterRequest', {
  id: text('id').primaryKey().default(sql`gen_random_uuid()::text`),
  email: text('email').notNull(),
  tokenHash: text('tokenHash').unique(),
  state: text('state', { enum: ['invited', 'pending', 'approved', 'declined', 'cancelled'] })
    .notNull().default('invited'),
  firstName: text('firstName'),
  lastName: text('lastName'),
  club: text('club'),
  handicapIndex: text('handicapIndex'),
  ghinNumber: text('ghinNumber'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  submittedAt: timestamp('submittedAt', { withTimezone: true }),
  reviewedAt: timestamp('reviewedAt', { withTimezone: true }),
}, t => [
  uniqueIndex('RosterRequest_open_email').on(t.email).where(sql`${t.state} in ('invited','pending')`),
]);
