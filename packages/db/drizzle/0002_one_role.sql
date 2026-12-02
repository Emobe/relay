ALTER TABLE "invitation" DROP CONSTRAINT "invitation_role_check";--> statement-breakpoint
ALTER TABLE "member" DROP CONSTRAINT "member_role_check";--> statement-breakpoint
DELETE FROM "invitation";--> statement-breakpoint
UPDATE "member" SET "role" = 'dispatcher';--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "role" SET DEFAULT 'dispatcher';--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_role_check" CHECK ("invitation"."role" = 'dispatcher');--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_role_check" CHECK ("member"."role" = 'dispatcher');
