-- Key Matches are worth 3 points; each player should have one in a season.

ALTER TABLE "CupMatch" ADD COLUMN IF NOT EXISTS "keyMatch" boolean DEFAULT false NOT NULL;
