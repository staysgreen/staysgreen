ALTER TABLE "status_page_monitors" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;

-- Backfill: give pre-existing rows a deterministic 0-based display order
-- (heap order as of the migration; rewritten on every designer save anyway).
UPDATE "status_page_monitors" AS s
SET "position" = sub.rn
FROM (
  SELECT ctid, row_number() OVER (PARTITION BY "status_page_id" ORDER BY ctid) AS rn
  FROM "status_page_monitors"
) AS sub
WHERE s.ctid = sub.ctid;
