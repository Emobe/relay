CREATE TABLE "sim_clock" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"anchor_sim_at" timestamp with time zone NOT NULL,
	"anchor_wall_at" timestamp with time zone NOT NULL,
	"speed" integer DEFAULT 1 NOT NULL,
	"advanced_to" timestamp with time zone,
	"advanced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sim_clock_speed_check" CHECK ("sim_clock"."speed" between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "sim_clock" ADD CONSTRAINT "sim_clock_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;