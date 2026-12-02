-- Job events are append-only (PRODUCT.md, Domain rules). An update is always
-- refused. A delete is allowed only from inside another trigger: the foreign
-- key cascade that runs when the event's job or organisation is deleted.
CREATE FUNCTION "public"."job_event_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'job events are append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "job_event_append_only"
BEFORE UPDATE OR DELETE ON "public"."job_event"
FOR EACH ROW EXECUTE FUNCTION "public"."job_event_append_only"();
