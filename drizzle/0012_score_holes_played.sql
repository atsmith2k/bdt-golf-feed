-- GHIN posts a 10 to 17 hole round as an 18-hole score. Keep how many holes
-- were played, counted here from the stored hole scores (an unplayed hole has a
-- score of 0). Rounds stored without hole scores are filled in by the next sync.

ALTER TABLE "Score" ADD COLUMN IF NOT EXISTS "holesPlayed" integer;
--> statement-breakpoint
UPDATE "Score" SET "holesPlayed" = 9 WHERE "numberOfHoles" = 9 AND "holesPlayed" IS NULL;
--> statement-breakpoint
UPDATE "Score" s SET "holesPlayed" = d.played
FROM (
  SELECT x."id", count(*) FILTER (WHERE (h->>'adjustedGrossScore')::numeric > 0)::integer AS played
  FROM "Score" x, jsonb_array_elements(x."holeDetails"::jsonb) h
  WHERE x."holeDetails" IS NOT NULL
  GROUP BY x."id"
) d
WHERE d."id" = s."id" AND s."holesPlayed" IS NULL AND d.played > 0;
