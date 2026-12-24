CREATE TABLE public.member_import_requests (
    owner_id uuid NOT NULL DEFAULT auth.uid(),
    request_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    payload jsonb NOT NULL,
    member_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, request_id),
    CONSTRAINT member_import_requests_owner_member_fkey
        FOREIGN KEY (owner_id, member_id)
        REFERENCES public.members (owner_id, id)
        ON DELETE RESTRICT
);

CREATE INDEX member_import_requests_batch_idx
ON public.member_import_requests (owner_id, batch_id);

ALTER TABLE public.member_import_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_import_requests_select_own
ON public.member_import_requests
FOR SELECT TO authenticated
USING (owner_id = auth.uid() AND public.is_admin());

REVOKE ALL ON public.member_import_requests FROM PUBLIC, anon;
GRANT SELECT ON public.member_import_requests TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.member_import_requests FROM authenticated;

CREATE OR REPLACE FUNCTION public.import_member_with_first_bill(
    p_batch_id uuid,
    p_request_id uuid,
    p_nickname text,
    p_surname text,
    p_notes text,
    p_monthly_amount numeric,
    p_due_day smallint,
    p_effective_from date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_owner_id uuid;
    v_member_id uuid;
    v_month date;
    v_due_date date;
    v_payload jsonb;
    v_existing_payload jsonb;
    v_existing_batch_id uuid;
BEGIN
    v_owner_id := auth.uid();

    IF v_owner_id IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    IF p_batch_id IS NULL OR p_request_id IS NULL THEN
        RAISE EXCEPTION 'Import batch and request IDs are required';
    END IF;

    IF p_nickname IS NULL OR length(trim(p_nickname)) = 0 THEN
        RAISE EXCEPTION 'Nickname is required';
    END IF;

    IF p_monthly_amount IS NULL
       OR p_monthly_amount::text IN ('NaN', 'Infinity', '-Infinity')
       OR p_monthly_amount < 0 THEN
        RAISE EXCEPTION 'Invalid monthly amount';
    END IF;

    IF p_due_day IS NULL OR p_due_day NOT BETWEEN 1 AND 31 THEN
        RAISE EXCEPTION 'Invalid due day';
    END IF;

    IF p_effective_from IS NULL THEN
        RAISE EXCEPTION 'Effective date is required';
    END IF;

    v_payload := pg_catalog.jsonb_build_object(
        'nickname', trim(p_nickname),
        'surname', coalesce(trim(p_surname), ''),
        'notes', nullif(trim(coalesce(p_notes, '')), ''),
        'monthly_amount', p_monthly_amount,
        'due_day', p_due_day,
        'effective_from', p_effective_from
    );

    -- Serialize retries for this account/request pair.
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(v_owner_id::text),
        pg_catalog.hashtext(p_request_id::text)
    );

    SELECT payload, batch_id, member_id
      INTO v_existing_payload, v_existing_batch_id, v_member_id
      FROM public.member_import_requests
     WHERE owner_id = v_owner_id
       AND request_id = p_request_id
     FOR UPDATE;

    IF FOUND THEN
        IF v_existing_batch_id <> p_batch_id OR v_existing_payload <> v_payload THEN
            RAISE EXCEPTION 'Import request ID already belongs to different data. Start a new import batch.';
        END IF;

        RETURN v_member_id;
    END IF;

    v_month := pg_catalog.date_trunc('month', p_effective_from)::date;

    INSERT INTO public.members (owner_id, nickname, surname, notes, active)
    VALUES (
        v_owner_id,
        trim(p_nickname),
        coalesce(trim(p_surname), ''),
        nullif(trim(coalesce(p_notes, '')), ''),
        true
    )
    RETURNING id INTO v_member_id;

    INSERT INTO public.member_billing_settings (
        owner_id, member_id, monthly_amount, due_day, effective_from
    )
    VALUES (
        v_owner_id, v_member_id, p_monthly_amount, p_due_day, p_effective_from
    );

    v_due_date := public.resolve_due_date(
        extract(year FROM v_month)::integer,
        extract(month FROM v_month)::integer,
        p_due_day::integer
    );

    INSERT INTO public.monthly_bills (
        owner_id, member_id, billing_month, amount_due, due_date
    )
    VALUES (v_owner_id, v_member_id, v_month, p_monthly_amount, v_due_date);

    INSERT INTO public.member_import_requests (
        owner_id, request_id, batch_id, payload, member_id
    )
    VALUES (
        v_owner_id, p_request_id, p_batch_id, v_payload, v_member_id
    );

    RETURN v_member_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.import_member_with_first_bill(
    uuid, uuid, text, text, text, numeric, smallint, date
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.import_member_with_first_bill(
    uuid, uuid, text, text, text, numeric, smallint, date
) TO authenticated;
