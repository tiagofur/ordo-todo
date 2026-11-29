-- Backfill Project.ownerId from the workspace owner.
--
-- The app never wrote this column before PR #544's follow-up: every
-- row has ownerId = NULL, which made the /v1 owner checks reject every
-- mutation (and now-legacy clients). Rows created from now on get the
-- creator via ProjectsService.create(dto, userId).

UPDATE "Project"
SET "ownerId" = w."ownerId"
FROM "Workspace" w
WHERE "Project"."workspaceId" = w."id"
  AND "Project"."ownerId" IS NULL
  AND w."ownerId" IS NOT NULL;
