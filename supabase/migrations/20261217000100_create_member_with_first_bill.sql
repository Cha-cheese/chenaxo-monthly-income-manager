CREATE OR REPLACE FUNCTION public.create_member_with_first_bill(
    p_nickname text,
    p_surname text,
    p_notes text,
    p_monthly_amount numeric,
    p_due_day smallint,
    p_effective_from date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_member_id uuid;
    v_month date;
    v_due_date date;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    IF p_nickname IS NULL OR length(trim(p_nickname)) = 0 THEN
        RAISE EXCEPTION 'Nickname is required';
    END IF;

    IF p_monthly_amount IS NULL OR p_monthly_amount < 0 THEN
        RAISE EXCEPTION 'Invalid monthly amount';
    END IF;

    IF p_due_day IS NULL OR p_due_day NOT BETWEEN 1 AND 31 THEN
        RAISE EXCEPTION 'Invalid due day';
    END IF;

    IF p_effective_from IS NULL THEN
        RAISE EXCEPTION 'Effective date is required';
    END IF;

    v_month := date_trunc('month', p_effective_from)::date;

    INSERT INTO public.members (
        nickname, surname, notes, active
    )
    VALUES (
        trim(p_nickname),
        coalesce(trim(p_surname), ''),
        nullif(trim(coalesce(p_notes, '')), ''),
        true
    )
    RETURNING id INTO v_member_id;

    INSERT INTO public.member_billing_settings (
        member_id, monthly_amount, due_day, effective_from
    )
    VALUES (
        v_member_id, p_monthly_amount, p_due_day, p_effective_from
    );

    v_due_date := public.resolve_due_date(
        extract(year FROM v_month)::integer,
        extract(month FROM v_month)::integer,
        p_due_day::integer
    );

    INSERT INTO public.monthly_bills (
        member_id, billing_month, amount_due, due_date
    )
    VALUES (
        v_member_id, v_month, p_monthly_amount, v_due_date
    );

    RETURN v_member_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_member_with_first_bill(
    text, text, text, numeric, smallint, date
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_member_with_first_bill(
    text, text, text, numeric, smallint, date
) TO authenticated;
