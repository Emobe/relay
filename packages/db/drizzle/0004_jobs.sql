ALTER TABLE "member" ADD CONSTRAINT "member_org_id_user_id_unique" UNIQUE("org_id","user_id");--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_org_id_driver_id_day_unique" UNIQUE("org_id","driver_id","day");--> statement-breakpoint
CREATE TABLE "job" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"customer_name" text NOT NULL,
	"address" text NOT NULL,
	"postcode" text NOT NULL,
	"location" geometry(Point,4326) NOT NULL,
	"service" text NOT NULL,
	"day" date NOT NULL,
	"window_starts_at" timestamp with time zone NOT NULL,
	"window_ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'created' NOT NULL,
	"failure_reason" text,
	"driver_id" uuid,
	"scheduled_stop_at" timestamp with time zone,
	"tracking_token" text NOT NULL,
	"pod_recipient_name" text,
	"pod_signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_tracking_token_unique" UNIQUE("tracking_token"),
	CONSTRAINT "job_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "job_org_id_reference_unique" UNIQUE("org_id","reference"),
	CONSTRAINT "job_service_check" CHECK ("job"."service" in ('standard', 'same_day')),
	CONSTRAINT "job_status_check" CHECK ("job"."status" in ('created', 'assigned', 'picked_up', 'in_transit', 'delivered', 'failed', 'cancelled')),
	CONSTRAINT "job_failure_reason_check" CHECK ("job"."failure_reason" in ('no_one_home', 'access_problem', 'refused')),
	CONSTRAINT "job_failed_has_reason_check" CHECK (("job"."status" = 'failed') = ("job"."failure_reason" is not null)),
	CONSTRAINT "job_on_a_van_check" CHECK (("job"."driver_id" is not null) = ("job"."status" in ('assigned', 'picked_up', 'in_transit', 'delivered', 'failed'))
        and ("job"."scheduled_stop_at" is not null) = ("job"."status" in ('assigned', 'picked_up', 'in_transit', 'delivered', 'failed'))),
	CONSTRAINT "job_proof_of_delivery_check" CHECK (("job"."pod_recipient_name" is not null) = ("job"."status" = 'delivered')
        and ("job"."pod_signature" is not null) = ("job"."status" = 'delivered')),
	CONSTRAINT "job_window_check" CHECK (case "job"."service"
        when 'same_day' then "job"."window_ends_at" - "job"."window_starts_at"
          = interval '120 minutes'
        else "job"."window_ends_at" - "job"."window_starts_at"
          > interval '120 minutes'
          and "job"."window_ends_at" - "job"."window_starts_at"
          <= interval '360 minutes'
      end),
	CONSTRAINT "job_day_check" CHECK ("job"."day" = ("job"."window_starts_at" at time zone 'Europe/London')::date),
	CONSTRAINT "job_tracking_token_check" CHECK ("job"."tracking_token" ~ '^[A-Za-z0-9_-]{22}$')
);
--> statement-breakpoint
CREATE TABLE "job_event" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"type" text NOT NULL,
	"failure_reason" text,
	"actor" text NOT NULL,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_event_type_check" CHECK ("job_event"."type" in ('create', 'assign', 'unassign', 'cancel', 'pick_up', 'start_delivery', 'deliver', 'fail')),
	CONSTRAINT "job_event_actor_check" CHECK ("job_event"."actor" in ('dispatcher', 'system')),
	CONSTRAINT "job_event_failure_reason_check" CHECK ("job_event"."failure_reason" in ('no_one_home', 'access_problem', 'refused')),
	CONSTRAINT "job_event_fail_has_reason_check" CHECK (("job_event"."type" = 'fail') = ("job_event"."failure_reason" is not null)),
	CONSTRAINT "job_event_dispatcher_has_user_check" CHECK (("job_event"."actor" = 'dispatcher') = ("job_event"."actor_user_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_shift_fk" FOREIGN KEY ("org_id","driver_id","day") REFERENCES "public"."shift"("org_id","driver_id","day") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_event" ADD CONSTRAINT "job_event_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_event" ADD CONSTRAINT "job_event_job_fk" FOREIGN KEY ("org_id","job_id") REFERENCES "public"."job"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_event" ADD CONSTRAINT "job_event_actor_fk" FOREIGN KEY ("org_id","actor_user_id") REFERENCES "public"."member"("org_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_org_id_day_status_idx" ON "job" USING btree ("org_id","day","status");--> statement-breakpoint
CREATE INDEX "job_org_id_driver_id_scheduled_stop_at_idx" ON "job" USING btree ("org_id","driver_id","scheduled_stop_at");--> statement-breakpoint
CREATE INDEX "job_due_idx" ON "job" USING btree ("scheduled_stop_at") WHERE "job"."status" in ('assigned', 'picked_up', 'in_transit');--> statement-breakpoint
CREATE INDEX "job_event_org_id_job_id_occurred_at_idx" ON "job_event" USING btree ("org_id","job_id","occurred_at");