ALTER TABLE "attachments" ADD COLUMN "kind" text DEFAULT 'file' NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_kind_check" CHECK (("attachments"."kind" = 'file' and "attachments"."url" is null) or ("attachments"."kind" = 'link' and "attachments"."url" is not null));