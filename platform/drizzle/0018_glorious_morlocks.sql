ALTER TYPE "public"."change_entity_kind" ADD VALUE 'leave_slot' BEFORE 'staff';--> statement-breakpoint
CREATE TABLE "leave_slots" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"mark" text NOT NULL,
	"starts_at" text NOT NULL,
	"ends_at" text NOT NULL,
	"day_types" jsonb NOT NULL,
	"subdivision_keys" jsonb NOT NULL,
	"sort_order" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_via" "updated_via" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_slots_school_id_id_pk" PRIMARY KEY("school_id","id"),
	CONSTRAINT "leave_slots_time_order" CHECK ("leave_slots"."ends_at" > "leave_slots"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "leave_slots" ADD CONSTRAINT "leave_slots_school_id_schools_school_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("school_id") ON DELETE no action ON UPDATE no action;