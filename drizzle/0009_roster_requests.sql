ALTER TABLE "Golfer" ALTER COLUMN "ghinNumber" DROP NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "RosterRequest" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "email" text NOT NULL,
  "tokenHash" text UNIQUE,
  "state" text NOT NULL DEFAULT 'invited' CHECK ("state" IN ('invited','pending','approved','declined','cancelled')),
  "firstName" text,
  "lastName" text,
  "club" text,
  "handicapIndex" text,
  "ghinNumber" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "submittedAt" timestamptz,
  "reviewedAt" timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "RosterRequest_open_email"
  ON "RosterRequest" ("email") WHERE "state" IN ('invited','pending');
