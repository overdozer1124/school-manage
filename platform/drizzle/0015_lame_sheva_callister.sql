ALTER TABLE "events" DROP CONSTRAINT "events_visibility_check";--> statement-breakpoint
-- Issue #163: the guardian and student reaches become the one
-- family reach; every existing row is rewritten before the new
-- check lands, so no event keeps a value the check refuses.
UPDATE "events" SET "visibility" = 'family' WHERE "visibility" IN ('guardian', 'student');--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_visibility_check" CHECK ("events"."visibility" in ('staff_only', 'family', 'public'));