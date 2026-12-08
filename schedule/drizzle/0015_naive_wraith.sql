ALTER TABLE "item_definitions" DROP CONSTRAINT "item_definitions_visibility_check";--> statement-breakpoint
ALTER TABLE "view_definitions" DROP CONSTRAINT "view_definitions_audience_check";--> statement-breakpoint
-- Issue #163: the guardian and student values become the one
-- family value; every existing row is rewritten before the new
-- checks land, so no item or view keeps a value they refuse.
-- Public view tokens name their view, not an audience, so the
-- URLs already handed out keep working untouched.
UPDATE "item_definitions" SET "default_visibility" = 'family' WHERE "default_visibility" IN ('guardian', 'student');--> statement-breakpoint
UPDATE "view_definitions" SET "audience" = 'family' WHERE "audience" IN ('guardian', 'student');--> statement-breakpoint
ALTER TABLE "item_definitions" ADD CONSTRAINT "item_definitions_visibility_check" CHECK ("item_definitions"."default_visibility" in ('staff_only', 'family', 'public'));--> statement-breakpoint
ALTER TABLE "view_definitions" ADD CONSTRAINT "view_definitions_audience_check" CHECK ("view_definitions"."audience" in ('staff', 'family', 'public'));