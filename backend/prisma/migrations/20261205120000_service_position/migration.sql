-- AlterTable
ALTER TABLE "Service" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

-- Los servicios que ya existen quedan en el orden de siempre (el de creación)
UPDATE "Service" AS s
SET "position" = ranked.n
FROM (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "businessId" ORDER BY "createdAt", "id") - 1 AS n
  FROM "Service"
) AS ranked
WHERE s."id" = ranked."id";
