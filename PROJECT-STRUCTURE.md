# Project structure and clean-code plan

The current v0.1 starter is a functional UI preview, not production-ready. Before building data workflows, refactor the large `App.tsx` and `styles.css` into feature-oriented modules.

Target structure:

```text
src/
  app/
    App.tsx
    routes.tsx
    providers/
  components/
    layout/
    ui/
  features/
    dashboard/
      components/
      hooks/
      services/
      types.ts
      styles/
    members/
      components/
      hooks/
      services/
      types.ts
      styles/
    billing/
    payments/
    calendar/
    history/
    reports/
    auth/
  lib/
    supabase.ts
    date.ts
    currency.ts
  styles/
    tokens.css
    global.css
  types/
  main.tsx
supabase/
  migrations/
  seed.sql
scripts/
```

Conventions:
- One React component per file when it has its own responsibility.
- Keep reusable components in `components/`; domain-specific components inside their feature folder.
- Keep database calls in feature `services/`, not inside visual components.
- Keep business rules (due date, bill snapshot, installment balance) in tested domain/service functions.
- Use CSS Modules (`*.module.css`) for component-specific styles and global CSS only for tokens, reset, typography, and global layout.
- Use TypeScript types for database rows and form inputs; avoid `any`.
- Keep secrets out of frontend variables. Only Supabase publishable/anon key and project URL may be in Vite client env; enforce RLS in Postgres.
- Do not store actual member/payment data in demo constants or browser localStorage.
