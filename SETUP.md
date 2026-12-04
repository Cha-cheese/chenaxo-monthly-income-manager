# Monthly Income Manager — Setup & implementation notes

## Local preview

Requirements: Node.js 20+.

```bash
npm install
cp .env.example .env
# Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

Without Supabase environment variables, the app shows a front-end preview with sample data. With Supabase configured, the login screen is shown. The current dashboard/member/calendar preview is not yet wired to database CRUD and should not be used to record actual income.

## Supabase setup

1. Create a Supabase project.
2. Run `supabase/migrations/001_initial_schema.sql` in SQL Editor.
3. Create exactly one administrator in Authentication > Users. Keep public sign-up disabled.
4. Add the administrator allow-list row:

```sql
insert into public.admin_users(user_id) values ('YOUR-AUTH-USER-UUID');
```

5. Put the Project URL and publishable/anon key in `.env`.
6. Never put a `service_role` or secret key in browser code or any `VITE_` variable.

## Confirmed billing rules

- Monthly calendar billing.
- Member-specific monthly amount and due day.
- For due days 29–31, clamp to the final calendar day of the month (e.g. day 31 becomes Feb 28/29, Apr 30).
- `monthly_bills.amount_due` and `monthly_bills.due_date` are monthly snapshots. Changing a member's current/future billing setting must not change past bills.
- Each installment is a separate `payments` row.
- Use `numeric(12,2)` for currency, never floating point.
- Keep all dates interpreted in Asia/Bangkok in application workflows.

## Before real use

- Implement database-backed member CRUD and billing-setting effective dates.
- Implement payment creation, balance/status queries, and audited void/correction operations; never hard-delete financial transactions.
- Add database-side audit triggers/RPCs. The initial audit table is only a foundation; client-side inserts are not a tamper-proof audit system.
- Enforce MFA for the administrator, session timeout, rate limiting, and secure device practices.
- Configure encrypted off-site database backups and test restore. Excel/PDF exports are not database backups.
- Test RLS for every table, import reconciliation against paper records, duplicate bill prevention, leap years, month-end due dates, partial payments, and restore procedures.
- Supabase Free may pause inactive projects and does not provide the same backup/PITR guarantees as paid tiers. Free use cannot be guaranteed forever.

## 14-day MVP plan

1–2: Supabase/Auth/RLS and security baseline.
3–4: database-backed members, billing settings, dashboard.
5–6: monthly bill generation and immutable snapshots.
7–8: full/partial payments, voids, audit trail.
9–10: calendar and historical filters.
11–12: Excel/PDF export and independent backup/restore test.
13: transcribe and reconcile paper-based member/payment history.
14: device testing, security checks, deploy.

Fourteen days is a target for a tightly scoped MVP, not a guarantee of a fully audited long-term financial system.
