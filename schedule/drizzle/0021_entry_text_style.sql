ALTER TABLE "daily_values" ADD COLUMN "text_color" text;--> statement-breakpoint
ALTER TABLE "daily_values" ADD COLUMN "bold" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_values" ADD CONSTRAINT "daily_values_text_color_check" CHECK ("daily_values"."text_color" is null or "daily_values"."text_color" in ('red', 'blue', 'green', 'orange', 'purple', 'pink'));