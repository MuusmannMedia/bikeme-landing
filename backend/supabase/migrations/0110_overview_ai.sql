BEGIN;

CREATE SCHEMA overview_private;
REVOKE ALL ON SCHEMA overview_private FROM PUBLIC, anon, authenticated;

CREATE TABLE overview_private.ai_budget (
  month_start date PRIMARY KEY,
  reserved_ore integer NOT NULL CHECK (reserved_ore BETWEEN 0 AND 30000)
);

CREATE TABLE overview_private.ai_encouragements (
  message_day date NOT NULL,
  locale text NOT NULL CHECK (locale IN ('da', 'en', 'de', 'es', 'it', 'fr', 'nl')),
  situation text NOT NULL CHECK (situation IN ('planned', 'long', 'break', 'ready')),
  claim_id uuid NOT NULL UNIQUE,
  body text CHECK (char_length(body) BETWEEN 1 AND 220),
  PRIMARY KEY (message_day, locale, situation)
);

ALTER TABLE overview_private.ai_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE overview_private.ai_encouragements ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.overview_ai_claim(p_locale text, p_situation text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  local_day date := (clock_timestamp() AT TIME ZONE 'Europe/Copenhagen')::date;
  start_of_month date := date_trunc('month', local_day::timestamp)::date;
  reservation_ore constant integer := 5;
  claim uuid;
  saved_body text;
BEGIN
  INSERT INTO overview_private.ai_encouragements (message_day, locale, situation, claim_id)
  VALUES (local_day, p_locale, p_situation, gen_random_uuid())
  ON CONFLICT (message_day, locale, situation) DO NOTHING
  RETURNING claim_id INTO claim;

  IF claim IS NULL THEN
    SELECT body INTO saved_body
    FROM overview_private.ai_encouragements
    WHERE message_day = local_day AND locale = p_locale AND situation = p_situation;
    RETURN jsonb_build_object('body', saved_body);
  END IF;

  -- Reserve the whole upper estimate before allowing a paid call. Failed,
  -- interrupted and incomplete responses keep their reservation.
  INSERT INTO overview_private.ai_budget AS budget (month_start, reserved_ore)
  VALUES (start_of_month, reservation_ore)
  ON CONFLICT (month_start) DO UPDATE
    SET reserved_ore = budget.reserved_ore + excluded.reserved_ore
    WHERE budget.reserved_ore + excluded.reserved_ore <= 30000;

  IF NOT FOUND THEN
    DELETE FROM overview_private.ai_encouragements WHERE claim_id = claim;
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object('claimId', claim);
END;
$$;

CREATE FUNCTION public.overview_ai_finish(p_claim_id uuid, p_body text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE overview_private.ai_encouragements SET body = p_body
  WHERE claim_id = p_claim_id AND body IS NULL;
$$;

REVOKE ALL ON FUNCTION public.overview_ai_claim(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.overview_ai_finish(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.overview_ai_claim(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.overview_ai_finish(uuid, text) TO service_role;

COMMIT;
