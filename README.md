# Monthly Income Manager

Responsive Thai-first PWA starter for managing monthly member billing and collections.

## Current status (v0.1)

- Responsive dashboard, navigation, member list/search, add-member UI, and month calendar are implemented as a **front-end preview**.
- Demo member records and chart amounts are hard-coded preview data. They are not persisted and must not be treated as financial records.
- Supabase email/password sign-in is wired when environment variables are configured.
- SQL migration defines admin-only RLS, member billing settings, immutable monthly bill snapshots, payment installments, audit log table, and due-date clamping for days 29–31.
- Payment workflows, audited correction/void RPCs, production backup, Excel/PDF export, paper-record import/reconciliation, MFA enforcement, rate limiting, and production QA remain to be implemented.

See `SETUP.md` before running or connecting a real database.
