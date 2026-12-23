BEGIN;

CREATE TABLE IF NOT EXISTS public.webauthn_credentials (
    credential_id text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    public_key text NOT NULL,
    counter bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
    transports text[] NOT NULL DEFAULT '{}',
    device_type text,
    backed_up boolean NOT NULL DEFAULT false,
    label text NOT NULL DEFAULT 'This device',
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user
ON public.webauthn_credentials(user_id);

CREATE TABLE IF NOT EXISTS public.webauthn_challenges (
    challenge text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    ceremony text NOT NULL CHECK (ceremony IN ('registration', 'authentication')),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expiry
ON public.webauthn_challenges(expires_at);

ALTER TABLE public.webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.webauthn_credentials
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.webauthn_challenges
FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.webauthn_credentials TO service_role;
GRANT ALL ON public.webauthn_challenges TO service_role;

CREATE OR REPLACE FUNCTION public.consume_webauthn_challenge(
    p_challenge text,
    p_user_id uuid,
    p_ceremony text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_consumed boolean := false;
BEGIN
    UPDATE public.webauthn_challenges
    SET consumed_at = pg_catalog.now()
    WHERE challenge = p_challenge
      AND user_id = p_user_id
      AND ceremony = p_ceremony
      AND consumed_at IS NULL
      AND expires_at > pg_catalog.now();

    v_consumed := FOUND;
    RETURN v_consumed;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_webauthn_challenge(text, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_webauthn_challenge(text, uuid, text)
TO service_role;

COMMIT;
