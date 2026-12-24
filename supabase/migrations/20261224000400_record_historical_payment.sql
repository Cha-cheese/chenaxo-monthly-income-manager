CREATE OR REPLACE FUNCTION public.record_historical_payment(
    p_record_id uuid,
    p_amount numeric,
    p_paid_at timestamptz DEFAULT now(),
    p_method text DEFAULT NULL,
    p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_record public.historical_records%ROWTYPE;
    v_payments jsonb;
    v_paid numeric;
    v_payment_id uuid;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Payment amount must be greater than zero';
    END IF;

    IF p_paid_at IS NULL THEN
        RAISE EXCEPTION 'Payment date is required';
    END IF;

    SELECT *
    INTO v_record
    FROM public.historical_records
    WHERE id = p_record_id
      AND owner_id = auth.uid()
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Historical record not found';
    END IF;

    v_payments := COALESCE(v_record.payments, '[]'::jsonb);

    IF jsonb_typeof(v_payments) <> 'array' THEN
        RAISE EXCEPTION 'Invalid historical payment data';
    END IF;

    SELECT COALESCE(SUM((p.value->>'amount')::numeric), 0)
    INTO v_paid
    FROM jsonb_array_elements(v_payments) AS p(value);

    IF v_paid + p_amount > v_record.amount_due THEN
        RAISE EXCEPTION 'Payment exceeds outstanding balance';
    END IF;

    v_payment_id := gen_random_uuid();

    v_payments := v_payments || jsonb_build_array(
        jsonb_build_object(
            'id', v_payment_id,
            'amount', p_amount,
            'paid_at', p_paid_at,
            'method', NULLIF(trim(p_method), ''),
            'note', NULLIF(trim(p_note), '')
        )
    );

    UPDATE public.historical_records
    SET payments = v_payments
    WHERE id = p_record_id
      AND owner_id = auth.uid();

    RETURN v_payment_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_historical_payment(uuid, numeric, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_historical_payment(uuid, numeric, timestamptz, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.record_historical_payment(uuid, numeric, timestamptz, text, text) TO authenticated;
