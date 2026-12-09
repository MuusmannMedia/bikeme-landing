BEGIN;

CREATE OR REPLACE FUNCTION public.dm_push_preview(p_delivery uuid, p_claim uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE d dm_private.push_deliveries; j dm_private.push_jobs;
BEGIN
  SELECT * INTO d FROM dm_private.push_deliveries WHERE id = p_delivery;
  IF d.state IS DISTINCT FROM 'claimed' OR d.claim IS DISTINCT FROM p_claim THEN RETURN NULL; END IF;
  SELECT * INTO j FROM dm_private.push_jobs WHERE message_id = d.message_id;
  UPDATE dm_private.conversations SET guard_version = guard_version + 1 WHERE id = j.conversation_id;

  SELECT * INTO d FROM dm_private.push_deliveries WHERE id = p_delivery FOR UPDATE;
  IF d.state IS DISTINCT FROM 'claimed' OR d.claim IS DISTINCT FROM p_claim THEN RETURN NULL; END IF;
  IF dm_private.push_allowed(j) IS DISTINCT FROM true OR NOT EXISTS (
    SELECT 1 FROM public.push_tokens t WHERE t.id = d.token_id AND t.is_active AND t.user_id = j.recipient_id
      AND t.expo_project_id = '48a40dcd-be6c-43da-beea-1fc194ccf889'
  ) THEN
    UPDATE dm_private.push_deliveries SET state = 'skipped' WHERE id = d.id;
    RETURN NULL;
  END IF;

  -- The old worker also falls back to generic text when this response has no body.
  RETURN jsonb_build_object('eligible', true, 'reaction', j.reacted_message_id IS NOT NULL);
END;
$function$;

REVOKE ALL ON FUNCTION public.dm_push_preview(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dm_push_preview(uuid, uuid) TO service_role;

UPDATE dm_private.push_config SET preview_enabled = false WHERE preview_enabled;

COMMIT;
