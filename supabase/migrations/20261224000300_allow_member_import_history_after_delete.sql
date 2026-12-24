BEGIN;

ALTER TABLE public.member_import_requests
  ALTER COLUMN member_id DROP NOT NULL;

ALTER TABLE public.member_import_requests
  DROP CONSTRAINT member_import_requests_owner_member_fkey;

ALTER TABLE public.member_import_requests
  ADD CONSTRAINT member_import_requests_owner_member_fkey
  FOREIGN KEY (owner_id, member_id)
  REFERENCES public.members(owner_id, id)
  ON DELETE SET NULL (member_id);

COMMIT;
