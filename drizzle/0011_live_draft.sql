-- The live draft: one open draft per season, run from the control room, shown
-- on a presentation screen and picked from one device per team.

CREATE TABLE IF NOT EXISTS "CupDraft" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "seasonId" text NOT NULL REFERENCES "CupSeason"("id") ON DELETE CASCADE,
  "mode" text NOT NULL,
  "status" text DEFAULT 'LOBBY' NOT NULL,
  "firstTeamId" text NOT NULL REFERENCES "CupTeam"("id") ON DELETE CASCADE,
  "pickOrder" text DEFAULT 'SNAKE' NOT NULL,
  "secondsPerPick" integer,
  "turnStartedAt" timestamp with time zone,
  "pausedElapsedMs" integer,
  "version" integer DEFAULT 1 NOT NULL,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CupDraft_open_season_key" ON "CupDraft" ("seasonId") WHERE "status" <> 'CLOSED';

CREATE TABLE IF NOT EXISTS "CupDraftSeat" (
  "draftId" text NOT NULL REFERENCES "CupDraft"("id") ON DELETE CASCADE,
  "teamId" text NOT NULL REFERENCES "CupTeam"("id") ON DELETE CASCADE,
  "token" text NOT NULL CONSTRAINT "CupDraftSeat_token_key" UNIQUE,
  "deviceHash" text,
  CONSTRAINT "CupDraftSeat_pk" PRIMARY KEY ("draftId", "teamId")
);

CREATE TABLE IF NOT EXISTS "CupDraftPick" (
  "draftId" text NOT NULL REFERENCES "CupDraft"("id") ON DELETE CASCADE,
  "pickNo" integer NOT NULL,
  "teamId" text NOT NULL REFERENCES "CupTeam"("id") ON DELETE CASCADE,
  "golferId" text NOT NULL REFERENCES "Golfer"("id") ON DELETE CASCADE,
  "pickedAt" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "CupDraftPick_pk" PRIMARY KEY ("draftId", "pickNo")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CupDraftPick_draftId_golferId_key" ON "CupDraftPick" ("draftId", "golferId");
