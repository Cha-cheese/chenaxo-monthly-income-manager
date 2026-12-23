BEGIN;

CREATE TABLE IF NOT EXISTS public.user_app_pins (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    password_hash text NOT NULL,
    salt text NOT NULL,
    last_recovery_session_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_app_pins
    ADD COLUMN IF NOT EXISTS last_recovery_session_id text;

CREATE TABLE IF NOT EXISTS public.user_app_pin_attempts (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    attempt_count integer NOT NULL DEFAULT 0,
    locked_until timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_app_pin_attempts
    ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0;


CREATE TABLE IF NOT EXISTS public.user_app_pin_recovery_attempts (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    attempt_count integer NOT NULL DEFAULT 0,
    locked_until timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_app_pin_recovery_attempts_nonnegative
        CHECK (attempt_count >= 0)
);

ALTER TABLE public.user_app_pin_recovery_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_app_pin_recovery_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.user_app_pin_recovery_attempts TO service_role;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'user_app_pins_hash_format'
          AND conrelid = 'public.user_app_pins'::regclass
    ) THEN
        ALTER TABLE public.user_app_pins
        ADD CONSTRAINT user_app_pins_hash_format
        CHECK (password_hash ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'user_app_pins_salt_format'
          AND conrelid = 'public.user_app_pins'::regclass
    ) THEN
        ALTER TABLE public.user_app_pins
        ADD CONSTRAINT user_app_pins_salt_format
        CHECK (salt ~ '^[0-9a-f]{32}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conname = 'user_app_pin_attempts_nonnegative'
          AND conrelid = 'public.user_app_pin_attempts'::regclass
    ) THEN
        ALTER TABLE public.user_app_pin_attempts
        ADD CONSTRAINT user_app_pin_attempts_nonnegative
        CHECK (attempt_count >= 0);
    END IF;
END;
$$;

ALTER TABLE public.user_app_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_app_pin_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_app_pins FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.user_app_pin_attempts FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.user_app_pins TO service_role;
GRANT ALL ON public.user_app_pin_attempts TO service_role;

-- Check whether the account is currently locked.
-- Atomically reserve each verification attempt before expensive PIN hashing.
-- The fifth request is allowed to finish, while subsequent requests are locked.
CREATE OR REPLACE FUNCTION public.pin_begin_attempt(p_user_id uuid)
RETURNS TABLE(allowed boolean, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
    v_locked timestamptz;
    v_delay integer;
BEGIN
    INSERT INTO public.user_app_pin_attempts(user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT attempt_count, locked_until
    INTO v_count, v_locked
    FROM public.user_app_pin_attempts
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF v_locked IS NOT NULL AND v_locked > pg_catalog.now() THEN
        RETURN QUERY SELECT false,
            GREATEST(
                1,
                CEIL(EXTRACT(EPOCH FROM (v_locked - pg_catalog.now())))::integer
            );
        RETURN;
    END IF;

    v_count := v_count + 1;

    IF v_count >= 5 THEN
        v_delay := LEAST(
            86400,
            (30 * pg_catalog.power(2, LEAST(v_count - 5, 11)))::integer
        );

        UPDATE public.user_app_pin_attempts
        SET attempt_count = v_count,
            locked_until = pg_catalog.now() + pg_catalog.make_interval(secs => v_delay),
            updated_at = pg_catalog.now()
        WHERE user_id = p_user_id;

        RETURN QUERY SELECT true, v_delay;
        RETURN;
    END IF;

    UPDATE public.user_app_pin_attempts
    SET attempt_count = v_count,
        locked_until = NULL,
        updated_at = pg_catalog.now()
    WHERE user_id = p_user_id;

    RETURN QUERY SELECT true, 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.pin_reset_attempts(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.user_app_pin_attempts(user_id, attempt_count, locked_until, updated_at)
    VALUES (p_user_id, 0, NULL, pg_catalog.now())
    ON CONFLICT (user_id)
    DO UPDATE SET attempt_count = 0,
                  locked_until = NULL,
                  updated_at = pg_catalog.now();
END;
$$;


-- Atomically create the first account PIN and reset verification attempts.
CREATE OR REPLACE FUNCTION public.pin_create(
    p_user_id uuid,
    p_password_hash text,
    p_salt text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_inserted integer;
BEGIN
    INSERT INTO public.user_app_pins(user_id, password_hash, salt)
    VALUES (p_user_id, p_password_hash, p_salt)
    ON CONFLICT (user_id) DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    IF v_inserted = 1 THEN
        PERFORM public.pin_reset_attempts(p_user_id);
        RETURN true;
    END IF;

    RETURN false;
END;
$$;

-- Allow five recovery attempts, then lock recovery for 15 minutes.
CREATE OR REPLACE FUNCTION public.pin_begin_recovery_attempt(p_user_id uuid)
RETURNS TABLE(allowed boolean, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
    v_locked timestamptz;
BEGIN
    INSERT INTO public.user_app_pin_recovery_attempts(user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT attempt_count, locked_until
    INTO v_count, v_locked
    FROM public.user_app_pin_recovery_attempts
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF v_locked IS NOT NULL THEN
        IF v_locked > pg_catalog.now() THEN
            RETURN QUERY SELECT false,
                GREATEST(
                    1,
                    CEIL(EXTRACT(EPOCH FROM (v_locked - pg_catalog.now())))::integer
                );
            RETURN;
        END IF;

        -- Start a fresh batch after the 15-minute cooldown expires.
        v_count := 0;
    END IF;

    v_count := v_count + 1;

    UPDATE public.user_app_pin_recovery_attempts
    SET attempt_count = v_count,
        locked_until = CASE
            WHEN v_count >= 5
            THEN pg_catalog.now() + interval '15 minutes'
            ELSE NULL
        END,
        updated_at = pg_catalog.now()
    WHERE user_id = p_user_id;

    RETURN QUERY SELECT true,
        CASE WHEN v_count >= 5 THEN 900 ELSE 0 END;
END;
$$;

-- Compare-and-swap PIN change. A concurrent change cannot overwrite a newer PIN.
CREATE OR REPLACE FUNCTION public.pin_update_hash(
    p_user_id uuid,
    p_expected_hash text,
    p_new_hash text,
    p_new_salt text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_updated integer;
BEGIN
    UPDATE public.user_app_pins
    SET password_hash = p_new_hash,
        salt = p_new_salt,
        updated_at = pg_catalog.now()
    WHERE user_id = p_user_id
      AND password_hash = p_expected_hash;

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF v_updated = 1 THEN
        PERFORM public.pin_reset_attempts(p_user_id);
        RETURN true;
    END IF;

    RETURN false;
END;
$$;

-- Recover PIN only once per freshly authenticated password session.
CREATE OR REPLACE FUNCTION public.pin_recover(
    p_user_id uuid,
    p_session_id text,
    p_new_hash text,
    p_new_salt text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_updated integer;
BEGIN
    IF p_session_id IS NULL OR pg_catalog.length(p_session_id) < 10 THEN
        RETURN false;
    END IF;

    UPDATE public.user_app_pins
    SET password_hash = p_new_hash,
        salt = p_new_salt,
        last_recovery_session_id = p_session_id,
        updated_at = pg_catalog.now()
    WHERE user_id = p_user_id
      AND last_recovery_session_id IS DISTINCT FROM p_session_id;

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF v_updated = 1 THEN
        PERFORM public.pin_reset_attempts(p_user_id);

        UPDATE public.user_app_pin_recovery_attempts
        SET attempt_count = 0,
            locked_until = NULL,
            updated_at = pg_catalog.now()
        WHERE user_id = p_user_id;

        RETURN true;
    END IF;

    RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.pin_begin_attempt(uuid)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pin_reset_attempts(uuid)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pin_update_hash(uuid, text, text, text)
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pin_recover(uuid, text, text, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.pin_begin_attempt(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.pin_reset_attempts(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.pin_update_hash(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.pin_recover(uuid, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.pin_create(uuid, text, text)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.pin_begin_recovery_attempt(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.pin_create(uuid, text, text)
TO service_role;

GRANT EXECUTE ON FUNCTION public.pin_begin_recovery_attempt(uuid)
TO service_role;

COMMIT;
