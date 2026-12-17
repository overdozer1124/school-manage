ALTER TABLE "absences" ADD COLUMN "text_color" text;--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "bold" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "text_color" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "bold" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_text_color_check" CHECK ("absences"."text_color" is null or "absences"."text_color" in ('red', 'blue', 'green', 'orange', 'purple', 'pink'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_text_color_check" CHECK ("events"."text_color" is null or "events"."text_color" in ('red', 'blue', 'green', 'orange', 'purple', 'pink'));