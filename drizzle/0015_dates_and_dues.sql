-- Which dates people can make, and a record of who has paid in.

CREATE TABLE IF NOT EXISTS "CupPollDate" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "seasonId" text NOT NULL REFERENCES "CupSeason"("id") ON DELETE CASCADE,
  "date" text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "CupPollDate_seasonId_date_key" ON "CupPollDate" ("seasonId", "date");

CREATE TABLE IF NOT EXISTS "CupPollAnswer" (
  "pollDateId" text NOT NULL REFERENCES "CupPollDate"("id") ON DELETE CASCADE,
  "golferId" text NOT NULL REFERENCES "Golfer"("id") ON DELETE CASCADE,
  "answer" text NOT NULL,
  CONSTRAINT "CupPollAnswer_pk" PRIMARY KEY ("pollDateId", "golferId")
);

ALTER TABLE "CupSeason" ADD COLUMN IF NOT EXISTS "duesCents" integer;

CREATE TABLE IF NOT EXISTS "CupDuesEntry" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "seasonId" text NOT NULL REFERENCES "CupSeason"("id") ON DELETE CASCADE,
  "golferId" text REFERENCES "Golfer"("id") ON DELETE SET NULL,
  "golferName" text NOT NULL,
  "direction" text NOT NULL,
  "amountCents" integer NOT NULL,
  "method" text,
  "settled" boolean DEFAULT true NOT NULL,
  "note" text,
  "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "CupDuesEntry_seasonId_idx" ON "CupDuesEntry" ("seasonId");
