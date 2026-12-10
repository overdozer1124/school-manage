CREATE TABLE "day_entry_orders" (
	"school_id" text NOT NULL,
	"date" date NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "day_entry_orders_school_id_date_subject_kind_subject_id_pk" PRIMARY KEY("school_id","date","subject_kind","subject_id"),
	CONSTRAINT "day_entry_orders_subject_kind" CHECK ("day_entry_orders"."subject_kind" IN ('event', 'absence'))
);
