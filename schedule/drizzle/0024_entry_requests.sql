CREATE TABLE "entry_requests" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"subject_kind" text NOT NULL,
	"kind" text NOT NULL,
	"template_key" text,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"staff_id" text,
	"payload" jsonb NOT NULL,
	"values" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"memo" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" text NOT NULL,
	"requester_teacher_id" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"reject_reason" text,
	"created_subject_id" text,
	"created_subject_revision" integer,
	"created_values_digest" text,
	"reserved_subject_id" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entry_requests_school_id_id_pk" PRIMARY KEY("school_id","id"),
	CONSTRAINT "entry_requests_subject_kind_check" CHECK ("entry_requests"."subject_kind" in ('event', 'absence')),
	CONSTRAINT "entry_requests_status_check" CHECK ("entry_requests"."status" in ('pending', 'approving', 'approved', 'rejected')),
	CONSTRAINT "entry_requests_dates_check" CHECK ("entry_requests"."to_date" >= "entry_requests"."from_date")
);
--> statement-breakpoint
ALTER TABLE "school_settings" ADD COLUMN "request_visibility" text DEFAULT 'requester_and_editors' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_request_visibility_check" CHECK ("school_settings"."request_visibility" in ('requester_and_editors', 'all_staff'));