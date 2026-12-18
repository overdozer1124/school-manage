CREATE TABLE "badge_definitions" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"label" text NOT NULL,
	"color" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "badge_definitions_school_id_id_pk" PRIMARY KEY("school_id","id"),
	CONSTRAINT "badge_definitions_color_check" CHECK ("badge_definitions"."color" in ('red', 'blue', 'green', 'orange', 'purple', 'pink'))
);
--> statement-breakpoint
ALTER TABLE "daily_values" ADD COLUMN "badge_id" text;--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "badges_seeded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "daily_values" ADD CONSTRAINT "daily_values_badge_fk" FOREIGN KEY ("school_id","badge_id") REFERENCES "public"."badge_definitions"("school_id","id") ON DELETE no action ON UPDATE no action;