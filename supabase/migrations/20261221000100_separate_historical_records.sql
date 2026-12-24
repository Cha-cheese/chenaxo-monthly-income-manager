CREATE TABLE IF NOT EXISTS public.historical_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    member_id uuid NOT NULL,
    billing_month date NOT NULL,
    amount_due numeric(12,2) NOT NULL CHECK (amount_due >= 0),
    due_date date NOT NULL,
    payments jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(payments) = 'array'),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT historical_records_month_first
        CHECK (EXTRACT(day FROM billing_month) = 1),
    CONSTRAINT historical_records_unique_month
        UNIQUE (owner_id, member_id, billing_month),
    CONSTRAINT historical_records_owner_member_fkey
        FOREIGN KEY (owner_id, member_id)
        REFERENCES public.members (owner_id, id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS historical_records_member_month_idx
ON public.historical_records (owner_id, member_id, billing_month);

ALTER TABLE public.historical_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS historical_records_select_own
ON public.historical_records;

CREATE POLICY historical_records_select_own
ON public.historical_records
FOR SELECT TO authenticated
USING (owner_id = auth.uid() AND public.is_admin());

DROP POLICY IF EXISTS historical_records_insert_own
ON public.historical_records;

CREATE POLICY historical_records_insert_own
ON public.historical_records
FOR INSERT TO authenticated
WITH CHECK (owner_id = auth.uid() AND public.is_admin());

GRANT SELECT, INSERT ON public.historical_records TO authenticated;

DROP TRIGGER IF EXISTS historical_records_audit
ON public.historical_records;

CREATE TRIGGER historical_records_audit
AFTER INSERT ON public.historical_records
FOR EACH ROW EXECUTE FUNCTION public.write_audit_log();


CREATE OR REPLACE FUNCTION public.save_historical_records(
    p_member_id uuid,
    p_records jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_record jsonb;
    v_payment jsonb;
    v_month date;
    v_amount numeric(12,2);
    v_due_date date;
    v_payment_amount numeric(12,2);
    v_payment_total numeric(12,2);
    v_count integer := 0;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'ไม่มีสิทธิ์บันทึกข้อมูล';
    END IF;

    IF jsonb_typeof(p_records) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_records) = 0 THEN
        RAISE EXCEPTION 'กรุณาระบุข้อมูลย้อนหลัง';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.members
        WHERE id = p_member_id
          AND owner_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'ไม่พบสมาชิกหรือไม่มีสิทธิ์เข้าถึง';
    END IF;

    FOR v_record IN
        SELECT value FROM jsonb_array_elements(p_records)
    LOOP
        IF jsonb_typeof(v_record) IS DISTINCT FROM 'object'
           OR jsonb_typeof(v_record->'payments') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'รูปแบบข้อมูลย้อนหลังไม่ถูกต้อง';
        END IF;

        IF NULLIF(v_record->>'billing_month', '') IS NULL
           OR NULLIF(v_record->>'amount_due', '') IS NULL
           OR NULLIF(v_record->>'due_date', '') IS NULL THEN
            RAISE EXCEPTION 'กรุณาระบุเดือน ยอดเรียกเก็บ และวันครบกำหนด';
        END IF;

        v_month := (v_record->>'billing_month')::date;
        v_amount := (v_record->>'amount_due')::numeric;
        v_due_date := (v_record->>'due_date')::date;

        IF EXTRACT(day FROM v_month) <> 1
           OR v_amount < 0
           OR v_amount = 'NaN'::numeric THEN
            RAISE EXCEPTION 'เดือนหรือยอดเรียกเก็บไม่ถูกต้อง';
        END IF;

        IF date_trunc('month', v_due_date)::date <> v_month THEN
            RAISE EXCEPTION 'วันครบกำหนดต้องอยู่ในเดือนที่เลือก';
        END IF;

        v_payment_total := 0;

        FOR v_payment IN
            SELECT value FROM jsonb_array_elements(v_record->'payments')
        LOOP
            IF jsonb_typeof(v_payment) IS DISTINCT FROM 'object'
               OR NULLIF(v_payment->>'amount', '') IS NULL
               OR NULLIF(v_payment->>'paid_at', '') IS NULL
               OR NULLIF(btrim(v_payment->>'method'), '') IS NULL THEN
                RAISE EXCEPTION 'ข้อมูลรายการรับชำระย้อนหลังไม่ครบถ้วน';
            END IF;

            v_payment_amount := (v_payment->>'amount')::numeric;

            IF v_payment_amount <= 0
               OR v_payment_amount = 'NaN'::numeric THEN
                RAISE EXCEPTION 'จำนวนเงินที่รับชำระต้องมากกว่า 0';
            END IF;

            PERFORM (v_payment->>'paid_at')::timestamptz;

            v_payment_total := v_payment_total + v_payment_amount;
        END LOOP;

        IF v_payment_total > v_amount THEN
            RAISE EXCEPTION 'ยอดชำระรวมเกินยอดเรียกเก็บ เดือน %', v_month;
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.historical_records
            WHERE owner_id = auth.uid()
              AND member_id = p_member_id
              AND billing_month = v_month
        ) THEN
            RAISE EXCEPTION 'มีข้อมูลย้อนหลังของเดือน % อยู่แล้ว', v_month;
        END IF;

        INSERT INTO public.historical_records (
            owner_id,
            member_id,
            billing_month,
            amount_due,
            due_date,
            payments
        )
        VALUES (
            auth.uid(),
            p_member_id,
            v_month,
            v_amount,
            v_due_date,
            v_record->'payments'
        );

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.save_historical_records(uuid, jsonb)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.save_historical_records(uuid, jsonb)
TO authenticated;
