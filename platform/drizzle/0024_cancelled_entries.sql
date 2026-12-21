ALTER TABLE "absences" ADD COLUMN "cancelled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "cancelled" boolean DEFAULT false NOT NULL;