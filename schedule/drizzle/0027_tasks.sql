CREATE TABLE "task_completions" (
	"school_id" text NOT NULL,
	"task_id" text NOT NULL,
	"user_id" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_completions_school_id_task_id_user_id_pk" PRIMARY KEY("school_id","task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"scope" text NOT NULL,
	"title" text NOT NULL,
	"due_date" date NOT NULL,
	"due_time" text,
	"memo" text,
	"created_by" text NOT NULL,
	"creator_teacher_id" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_school_id_id_pk" PRIMARY KEY("school_id","id"),
	CONSTRAINT "tasks_scope_check" CHECK ("tasks"."scope" in ('personal', 'shared')),
	CONSTRAINT "tasks_due_time_check" CHECK ("tasks"."due_time" is null or "tasks"."due_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_task_fk" FOREIGN KEY ("school_id","task_id") REFERENCES "public"."tasks"("school_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_school_due_idx" ON "tasks" USING btree ("school_id","due_date");