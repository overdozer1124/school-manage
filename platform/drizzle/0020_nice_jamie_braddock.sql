ALTER TYPE "public"."change_entity_kind" ADD VALUE 'role' BEFORE 'staff';--> statement-breakpoint
ALTER TYPE "public"."change_entity_kind" ADD VALUE 'role_assignment' BEFORE 'staff';--> statement-breakpoint
CREATE TABLE "role_assignments" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"role_id" text NOT NULL,
	"staff_id" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date,
	"revision" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_via" "updated_via" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_assignments_school_id_id_pk" PRIMARY KEY("school_id","id"),
	CONSTRAINT "role_assignments_period_order" CHECK ("role_assignments"."to_date" is null or "role_assignments"."to_date" >= "role_assignments"."from_date")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	"sort_order" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_via" "updated_via" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_school_id_id_pk" PRIMARY KEY("school_id","id")
);
--> statement-breakpoint
ALTER TABLE "event_assignees" DROP CONSTRAINT "event_assignees_one_name_check";--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "role_id" text;--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "group_id" text;--> statement-breakpoint
ALTER TABLE "event_assignees" ADD COLUMN "role_id" text;--> statement-breakpoint
ALTER TABLE "role_assignments" ADD CONSTRAINT "role_assignments_school_id_schools_school_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("school_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_assignments" ADD CONSTRAINT "role_assignments_role_fk" FOREIGN KEY ("school_id","role_id") REFERENCES "public"."roles"("school_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_assignments" ADD CONSTRAINT "role_assignments_staff_fk" FOREIGN KEY ("school_id","staff_id") REFERENCES "public"."staff_members"("school_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_school_id_schools_school_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("school_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_role_fk" FOREIGN KEY ("school_id","role_id") REFERENCES "public"."roles"("school_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_assignees" ADD CONSTRAINT "event_assignees_role_fk" FOREIGN KEY ("school_id","role_id") REFERENCES "public"."roles"("school_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_assignees" ADD CONSTRAINT "event_assignees_one_name_check" CHECK ((("event_assignees"."staff_id" is not null)::int + ("event_assignees"."free_text_name" is not null)::int + ("event_assignees"."role_id" is not null)::int) = 1);