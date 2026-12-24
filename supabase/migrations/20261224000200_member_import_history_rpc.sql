CREATE OR REPLACE FUNCTION public.get_member_import_completed_requests(
    p_batch_id uuid
)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_owner_id uuid;
    v_request_ids uuid[];
BEGIN
    v_owner_id := auth.uid();

    IF v_owner_id IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    IF p_batch_id IS NULL THEN
        RAISE EXCEPTION 'Import batch ID is required';
    END IF;

    SELECT COALESCE(
        pg_catalog.array_agg(request_id),
        ARRAY[]::uuid[]
    )
    INTO v_request_ids
    FROM public.member_import_requests
    WHERE owner_id = v_owner_id
      AND batch_id = p_batch_id;

    RETURN v_request_ids;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_member_import_completed_requests(uuid)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_member_import_completed_requests(uuid)
TO authenticated;
