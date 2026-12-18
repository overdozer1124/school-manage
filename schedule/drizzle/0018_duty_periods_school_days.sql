CREATE TABLE "duty_periods" (
	"school_id" text NOT NULL,
	"id" text NOT NULL,
	"duty_definition_id" text NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"person_ids" jsonb NOT NULL,
	"granularity" text,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "duty_periods_school_id_id_pk" PRIMARY KEY("school_id","id"),
	CONSTRAINT "duty_periods_granularity_check" CHECK ("duty_periods"."granularity" is null or "duty_periods"."granularity" in ('day', 'am_pm')),
	CONSTRAINT "duty_periods_range_order" CHECK ("duty_periods"."starts_on" <= "duty_periods"."ends_on")
);
--> statement-breakpoint
ALTER TABLE "duty_definitions" DROP CONSTRAINT "duty_definitions_applicable_period_check";--> statement-breakpoint
ALTER TABLE "duty_periods" ADD CONSTRAINT "duty_periods_definition_fk" FOREIGN KEY ("school_id","duty_definition_id") REFERENCES "public"."duty_definitions"("school_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duty_definitions" ADD CONSTRAINT "duty_definitions_applicable_period_check" CHECK ("duty_definitions"."applicable_period" in ('all_year', 'term', 'long_vacation_only', 'custom_range', 'school_days'));