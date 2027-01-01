-- The regular season's last day, and the final day that decides the cup.

ALTER TABLE "CupSeason" ADD COLUMN IF NOT EXISTS "seasonEndsOn" text;
ALTER TABLE "CupSeason" ADD COLUMN IF NOT EXISTS "finalDate" text;
ALTER TABLE "CupSeason" ADD COLUMN IF NOT EXISTS "finalStartedAt" timestamp with time zone;
ALTER TABLE "CupSeason" ADD COLUMN IF NOT EXISTS "playoffWinnerTeamId" text;
ALTER TABLE "CupMatch" ADD COLUMN IF NOT EXISTS "stage" text DEFAULT 'SEASON' NOT NULL;
ALTER TABLE "CupMatch" ADD COLUMN IF NOT EXISTS "teeTime" text;
ALTER TABLE "CupTeamMember" ADD COLUMN IF NOT EXISTS "oneSession" boolean DEFAULT false NOT NULL;
