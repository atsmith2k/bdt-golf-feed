// src/lib/db/schema.ts
//
// Drizzle ORM schema. This is the single source of truth for the database;
// `npm run db:generate` produces SQL migrations from this file and
// `npm run db:migrate` applies them to whatever database DATABASE_URL points
// at. The server also applies them itself on every start.

import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  doublePrecision,
  integer,
  timestamp,
  index,
  uniqueIndex,
  primaryKey,
  boolean,
} from 'drizzle-orm/pg-core';

export const golfers = pgTable('Golfer', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  ghinNumber: text('ghinNumber').unique(),
  firstName: text('firstName').notNull(),
  lastName: text('lastName').notNull(),
  fullName: text('fullName').notNull(),
  handicapIndex: text('handicapIndex').notNull(),
  handicapIndexValue: doublePrecision('handicapIndexValue').notNull(),
  lowHandicapIndex: text('lowHandicapIndex'),
  club: text('club'),
  association: text('association'),
  status: text('status').notNull().default('Active'),
  /** False when deactivated by an admin (excluded from the public roster, sync and draft). */
  active: boolean('active').notNull().default(true),
  revisionDate: text('revisionDate'),
  /** Sign-in address, lower-cased. Attached by an admin or claimed by the golfer. */
  email: text('email').unique('Golfer_email_unique'),
  /**
   * An address the golfer claimed and verified that an admin has not approved
   * yet. Only used when the golfer holds a role or captains a team.
   */
  pendingEmail: text('pendingEmail'),
  /**
   * True when an admin set or approved `email`; false when the golfer claimed
   * it with their GHIN number. A self-claimed address is put back to pending
   * if the golfer is later given a role or a captaincy.
   */
  emailApproved: boolean('emailApproved').notNull().default(false),
  /** PLAYER | COMMITTEE | ADMIN. Captains are whoever a CupTeam names. */
  role: text('role').notNull().default('PLAYER'),
  /** Email this golfer each Ryder Cup result as it is reported. */
  notifyResults: boolean('notifyResults').notNull().default(false),
  /** Email this golfer the weekly Ryder Cup recap. */
  notifyWeekly: boolean('notifyWeekly').notNull().default(false),
  /** Random token for the one-click unsubscribe link in those emails. */
  unsubscribeToken: text('unsubscribeToken'),
  createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  lastSyncedAt: timestamp('lastSyncedAt', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});

export const scores = pgTable(
  'Score',
  {
    id: text('id').primaryKey(), // GHIN score_id
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    datePlayed: text('datePlayed').notNull(),
    courseName: text('courseName').notNull(),
    score: integer('score').notNull(),
    adjustedGrossScore: integer('adjustedGrossScore').notNull(),
    netScore: integer('netScore').notNull(),
    courseRating: text('courseRating'),
    courseSlope: text('courseSlope'),
    teeColor: text('teeColor'),
    /** 9 or 18: what GHIN posted the score against, NOT always what was played. */
    numberOfHoles: integer('numberOfHoles'),
    /**
     * Holes actually played. 10 to 17 for a partial round, which GHIN reports
     * as 18 above. Read rounds through src/lib/utils/rounds.ts. Null until a
     * sync has confirmed it.
     */
    holesPlayed: integer('holesPlayed'),
    /** GHIN-provided "to par" display value (e.g. "+6", "E"). */
    toParDisplay: text('toParDisplay'),
    /**
     * The golfer's handicap index AS OF this score being posted, taken from
     * the score row itself. Used to derive HANDICAP_CHANGED events
     * historically when the dedicated revisions endpoint is unavailable.
     */
    handicapIndexAtTime: text('handicapIndexAtTime'),
    /**
     * Per-hole detail JSON (`hole_details[]` from /scores.json). Stored
     * as JSON text so we can derive hole-by-hole birdie/par/bogey
     * aggregations without another round trip.
     */
    holeDetails: text('holeDetails'),
    /**
     * Per-round statistics block (`statistics` from /scores.json). Stored
     * as JSON text. Aggregates feed the profile-level scoring stats now
     * that the dedicated /statistics.json endpoint is no longer public.
     */
    roundStatistics: text('roundStatistics'),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    byGolferDate: index('Score_golferId_datePlayed_idx').on(t.golferId, t.datePlayed),
  }),
);

export const handicapRevisions = pgTable(
  'HandicapRevision',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    /**
     * Stable per-revision identifier from GHIN's `/handicap_history.json`
     * response (the `ID` field). Used for idempotent upserts because
     * GHIN routinely emits multiple revisions on the same calendar day.
     */
    ghinRevisionId: text('ghinRevisionId'),
    revisionDate: text('revisionDate').notNull(),
    handicapIndex: text('handicapIndex').notNull(),
    club: text('club'),
    /** Lowest handicap index as of this revision row (LowHIDisplay). */
    lowHandicapIndex: text('lowHandicapIndex'),
    /** "Y" when GHIN flags an active soft cap on this revision. */
    isSoftCap: text('isSoftCap'),
    /** "Y" when GHIN flags an active hard cap on this revision. */
    isHardCap: text('isHardCap'),
    /** Pre-cap index value (HIBeforeSoftCapDisplay) when a cap is active. */
    hiBeforeSoftCap: text('hiBeforeSoftCap'),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    byGolferRevision: index('HandicapRevision_golferId_revisionDate_idx').on(
      t.golferId,
      t.revisionDate,
    ),
    // Partial unique index: every (golfer, GHIN ID) tuple is unique, but
    // legacy rows with NULL ghinRevisionId are exempt from the constraint.
    uniqueGolferRevisionId: uniqueIndex('HandicapRevision_golferId_ghinRevisionId_key')
      .on(t.golferId, t.ghinRevisionId)
      .where(sql`${t.ghinRevisionId} IS NOT NULL`),
  }),
);

/**
 * Round-distribution and shot statistics pulled from
 * `/golfers/{id}/statistics.json`. One row per golfer; `payload` stores the
 * full JSON shape so we can surface new fields without another migration.
 */
export const golferStats = pgTable('GolferStats', {
  golferId: text('golferId')
    .primaryKey()
    .references(() => golfers.id, { onDelete: 'cascade' }),
  totalSummaryRounds: integer('totalSummaryRounds').notNull().default(0),
  totalStatsRounds: integer('totalStatsRounds').notNull().default(0),
  /** Full normalized GhinGolferStatistics payload as JSON. */
  payload: text('payload').notNull(),
  updatedAt: timestamp('updatedAt', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});

export const feedEvents = pgTable(
  'FeedEvent',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    golferId: text('golferId').references(() => golfers.id, { onDelete: 'cascade' }),
    /** SCORE_POSTED | HANDICAP_CHANGED | LOW_ROUND_ALERT | MILESTONE | ADMIN_ANNOUNCEMENT | CUP_RESULT | CUP_RECAP */
    type: text('type').notNull(),
    headline: text('headline').notNull(),
    details: text('details'),
    /** LOW | MEDIUM | HIGH | CRITICAL */
    importance: text('importance').notNull().default('MEDIUM'),
    /** Optional JSON-stringified payload for richer cards. */
    payload: text('payload'),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    byCreatedAt: index('FeedEvent_createdAt_idx').on(t.createdAt),
    byType: index('FeedEvent_type_idx').on(t.type),
  }),
);

// ---------------------------------------------------------------------------
// Sign-in (email magic link)
// ---------------------------------------------------------------------------

/** A one-time sign-in link. Only the SHA-256 of the token is stored. */
export const authTokens = pgTable(
  'AuthToken',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    tokenHash: text('tokenHash').notNull().unique('AuthToken_tokenHash_key'),
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    /**
     * The address the link was sent to. When the golfer has no email yet,
     * using the link attaches this one. Null for a link an admin generated.
     */
    email: text('email'),
    expiresAt: timestamp('expiresAt', { withTimezone: true, mode: 'date' }).notNull(),
    usedAt: timestamp('usedAt', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    byEmailCreated: index('AuthToken_email_createdAt_idx').on(t.email, t.createdAt),
  }),
);

/** A signed-in device. The cookie holds the token; the row holds its SHA-256. */
export const sessions = pgTable('Session', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  tokenHash: text('tokenHash').notNull().unique('Session_tokenHash_key'),
  golferId: text('golferId')
    .notNull()
    .references(() => golfers.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expiresAt', { withTimezone: true, mode: 'date' }).notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// Ryder Cup
// ---------------------------------------------------------------------------

export const cupSeasons = pgTable('CupSeason', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  name: text('name').notNull(),
  /** ACTIVE | COMPLETE. The newest ACTIVE season is the one the site shows. */
  status: text('status').notNull().default('ACTIVE'),
  /** No longer used: the final day decides the cup (src/lib/cupScore.ts). */
  pointsToWin: doublePrecision('pointsToWin'),
  /** YYYY-MM-DD: the last day a regular-season match can be played. */
  seasonEndsOn: text('seasonEndsOn'),
  /** YYYY-MM-DD */
  finalDate: text('finalDate'),
  /** Set when the final day starts, which closes the regular season. */
  finalStartedAt: timestamp('finalStartedAt', { withTimezone: true, mode: 'date' }),
  /** Only when both the season and the final day ended level. */
  playoffWinnerTeamId: text('playoffWinnerTeamId'),
  /** What each player pays in, in cents. Admins only see it. */
  duesCents: integer('duesCents'),
  createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});

export const cupTeams = pgTable(
  'CupTeam',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    /** Empty while the team has not been named yet ("TBD"). */
    name: text('name').notNull(),
    /** Hex colour, e.g. "#D41F2F". */
    color: text('color').notNull(),
    captainId: text('captainId').references(() => golfers.id, { onDelete: 'set null' }),
    /** A team may have two captains; both have the same say. */
    coCaptainId: text('coCaptainId').references(() => golfers.id, { onDelete: 'set null' }),
    /** 0 or 1: which side of the scoreboard the team sits on. */
    sortOrder: integer('sortOrder').notNull().default(0),
  },
  (t) => ({
    bySeason: index('CupTeam_seasonId_idx').on(t.seasonId),
  }),
);

export const cupTeamMembers = pgTable(
  'CupTeamMember',
  {
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    teamId: text('teamId')
      .notNull()
      .references(() => cupTeams.id, { onDelete: 'cascade' }),
    /** Overall pick number (1, 2, 3...) when the golfer was taken in the draft. */
    draftPick: integer('draftPick'),
    /** Plays only one session (18 holes) of the final day. */
    oneSession: boolean('oneSession').notNull().default(false),
  },
  (t) => ({
    // A golfer plays for one team per season.
    pk: primaryKey({ columns: [t.seasonId, t.golferId] }),
  }),
);

export const cupMatches = pgTable(
  'CupMatch',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    /** Free text: "Singles", "Fourball", "Foursomes", "Scramble" or anything else. */
    format: text('format').notNull(),
    /** Points the match is worth: all to the winner, none to anyone when tied. */
    points: doublePrecision('points').notNull().default(1),
    /** A 3-point match. Each player should have one in a season. */
    keyMatch: boolean('keyMatch').notNull().default(false),
    /** SEASON | FINAL (the final day) */
    stage: text('stage').notNull().default('SEASON'),
    /** HH:MM, for the final day's tee sheet. */
    teeTime: text('teeTime'),
    /** SCHEDULED | FINAL */
    status: text('status').notNull().default('SCHEDULED'),
    /** The winner of a FINAL match. Null on a FINAL match means tied. */
    winnerTeamId: text('winnerTeamId').references(() => cupTeams.id, { onDelete: 'set null' }),
    /** Optional, e.g. "3&2" or "1 up". */
    margin: text('margin'),
    /** YYYY-MM-DD: when it is scheduled, then when it was played. */
    playDate: text('playDate'),
    course: text('course'),
    /** Optional grouping label, e.g. "Week 3" or "Opening Day". */
    sessionName: text('sessionName'),
    notes: text('notes'),
    reportedById: text('reportedById').references(() => golfers.id, { onDelete: 'set null' }),
    reportedAt: timestamp('reportedAt', { withTimezone: true, mode: 'date' }),
    /** The feed story for this result, kept in step when the result changes. */
    feedEventId: text('feedEventId').references(() => feedEvents.id, { onDelete: 'set null' }),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    bySeason: index('CupMatch_seasonId_idx').on(t.seasonId),
  }),
);

export const cupMatchPlayers = pgTable(
  'CupMatchPlayer',
  {
    matchId: text('matchId')
      .notNull()
      .references(() => cupMatches.id, { onDelete: 'cascade' }),
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    teamId: text('teamId')
      .notNull()
      .references(() => cupTeams.id, { onDelete: 'cascade' }),
    /** The golfer's index when they were put in the match (for strokes given). */
    handicapIndexAtTime: text('handicapIndexAtTime'),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.matchId, t.golferId] }),
    byGolfer: index('CupMatchPlayer_golferId_idx').on(t.golferId),
  }),
);

/** One weekly recap per season and week, so a restart never posts it twice. */
export const cupRecaps = pgTable(
  'CupRecap',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    /** YYYY-MM-DD: the Sunday the recap's week ends on. */
    weekEnding: text('weekEnding').notNull(),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    uniqueWeek: uniqueIndex('CupRecap_seasonId_weekEnding_key').on(t.seasonId, t.weekEnding),
  }),
);

/** A browser or installed app that asked for push notifications. */
export const pushSubscriptions = pgTable('PushSubscription', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  endpoint: text('endpoint').notNull().unique('PushSubscription_endpoint_key'),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
});

/**
 * A live draft. A REAL draft writes each pick to CupTeamMember as it happens; a
 * TEST draft (rehearsal) never leaves these tables and is deleted when closed.
 *
 * Left out of backups: seat tokens are live credentials, and the picks that
 * matter are in CupTeamMember.
 */
export const cupDrafts = pgTable(
  'CupDraft',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    /** REAL | TEST */
    mode: text('mode').notNull(),
    /** LOBBY | LIVE | PAUSED | COMPLETE | CLOSED. At most one per season is not CLOSED. */
    status: text('status').notNull().default('LOBBY'),
    firstTeamId: text('firstTeamId')
      .notNull()
      .references(() => cupTeams.id, { onDelete: 'cascade' }),
    /** SNAKE | ALTERNATE */
    pickOrder: text('pickOrder').notNull().default('SNAKE'),
    /** The pick clock; null for none. Running out only shows on screen. */
    secondsPerPick: integer('secondsPerPick'),
    turnStartedAt: timestamp('turnStartedAt', { withTimezone: true, mode: 'date' }),
    /**
     * How much of the turn had gone when its clock stopped; null while it runs.
     * Negative when an admin gave the turn more than the usual time.
     */
    pausedElapsedMs: integer('pausedElapsedMs'),
    /** Goes up with every change, so a screen can ignore a late, older answer. */
    version: integer('version').notNull().default(1),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    oneOpen: uniqueIndex('CupDraft_open_season_key')
      .on(t.seasonId)
      .where(sql`${t.status} <> 'CLOSED'`),
  }),
);

/** A team's place in a draft: its private join link and the device using it. */
export const cupDraftSeats = pgTable(
  'CupDraftSeat',
  {
    draftId: text('draftId')
      .notNull()
      .references(() => cupDrafts.id, { onDelete: 'cascade' }),
    teamId: text('teamId')
      .notNull()
      .references(() => cupTeams.id, { onDelete: 'cascade' }),
    /** Kept readable because the control room shows the link again on request. */
    token: text('token').notNull().unique('CupDraftSeat_token_key'),
    /** SHA-256 of the id of the one device that may pick for the team. */
    deviceHash: text('deviceHash'),
  },
  (t) => ({
    pk: primaryKey({ name: 'CupDraftSeat_pk', columns: [t.draftId, t.teamId] }),
  }),
);

export const cupDraftPicks = pgTable(
  'CupDraftPick',
  {
    draftId: text('draftId')
      .notNull()
      .references(() => cupDrafts.id, { onDelete: 'cascade' }),
    pickNo: integer('pickNo').notNull(),
    teamId: text('teamId')
      .notNull()
      .references(() => cupTeams.id, { onDelete: 'cascade' }),
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    pickedAt: timestamp('pickedAt', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ name: 'CupDraftPick_pk', columns: [t.draftId, t.pickNo] }),
    oncePerGolfer: uniqueIndex('CupDraftPick_draftId_golferId_key').on(t.draftId, t.golferId),
  }),
);

/** A date the final day might be played on. */
export const cupPollDates = pgTable(
  'CupPollDate',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    /** YYYY-MM-DD */
    date: text('date').notNull(),
  },
  (t) => ({
    uniqueDate: uniqueIndex('CupPollDate_seasonId_date_key').on(t.seasonId, t.date),
  }),
);

export const cupPollAnswers = pgTable(
  'CupPollAnswer',
  {
    pollDateId: text('pollDateId')
      .notNull()
      .references(() => cupPollDates.id, { onDelete: 'cascade' }),
    golferId: text('golferId')
      .notNull()
      .references(() => golfers.id, { onDelete: 'cascade' }),
    /** YES | MAYBE | NO */
    answer: text('answer').notNull(),
  },
  (t) => ({
    pk: primaryKey({ name: 'CupPollAnswer_pk', columns: [t.pollDateId, t.golferId] }),
  }),
);

/** Money in or out of the season's pot. A record, not a payment. */
export const cupDuesEntries = pgTable(
  'CupDuesEntry',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    seasonId: text('seasonId')
      .notNull()
      .references(() => cupSeasons.id, { onDelete: 'cascade' }),
    golferId: text('golferId').references(() => golfers.id, { onDelete: 'set null' }),
    golferName: text('golferName').notNull(),
    /** IN | OUT */
    direction: text('direction').notNull(),
    amountCents: integer('amountCents').notNull(),
    /** CASH | VENMO | OTHER; null while it is still owed. */
    method: text('method'),
    /** False for money still owed back. */
    settled: boolean('settled').notNull().default(true),
    note: text('note'),
    createdAt: timestamp('createdAt', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    bySeason: index('CupDuesEntry_seasonId_idx').on(t.seasonId),
  }),
);

export type CupDraft = typeof cupDrafts.$inferSelect;
export type CupSeason = typeof cupSeasons.$inferSelect;
export type CupTeam = typeof cupTeams.$inferSelect;
export type CupMatch = typeof cupMatches.$inferSelect;
export type CupMatchPlayer = typeof cupMatchPlayers.$inferSelect;

// Convenience inferred types — used by the rest of the app instead of
// hand-maintained DTO interfaces for DB rows.
export type Golfer = typeof golfers.$inferSelect;
export type NewGolfer = typeof golfers.$inferInsert;
export type Score = typeof scores.$inferSelect;
export type NewScore = typeof scores.$inferInsert;
export type HandicapRevision = typeof handicapRevisions.$inferSelect;
export type NewHandicapRevision = typeof handicapRevisions.$inferInsert;
export type FeedEvent = typeof feedEvents.$inferSelect;
export type NewFeedEvent = typeof feedEvents.$inferInsert;
export type GolferStat = typeof golferStats.$inferSelect;
export type NewGolferStat = typeof golferStats.$inferInsert;
export { rosterRequests } from './requests';
