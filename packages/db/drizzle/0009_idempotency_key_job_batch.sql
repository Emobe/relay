CREATE TABLE "idempotency_key_job" (
	"org_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	CONSTRAINT "idempotency_key_job_pk" PRIMARY KEY("org_id","key","job_id")
);
--> statement-breakpoint
ALTER TABLE "idempotency_key_job" ADD CONSTRAINT "idempotency_key_job_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_key_job" ADD CONSTRAINT "idempotency_key_job_key_fk" FOREIGN KEY ("org_id","key") REFERENCES "public"."idempotency_key"("org_id","key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_key_job" ADD CONSTRAINT "idempotency_key_job_job_fk" FOREIGN KEY ("org_id","job_id") REFERENCES "public"."job"("org_id","id") ON DELETE cascade ON UPDATE no action;