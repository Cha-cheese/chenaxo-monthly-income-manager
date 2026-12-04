-- Monthly Income Manager: initial schema
-- Run in Supabase SQL Editor. Create one Auth user manually; do not enable public sign-up.
create extension if not exists pgcrypto;
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.admin_users where user_id=auth.uid());
$$;
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(), nickname text not null, surname text not null default '',
  active boolean not null default true, joined_on date not null default current_date,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.member_billing_settings (
  id uuid primary key default gen_random_uuid(), member_id uuid not null references public.members(id),
  monthly_amount numeric(12,2) not null check(monthly_amount>=0), due_day smallint not null check(due_day between 1 and 31),
  effective_from date not null, effective_to date, created_at timestamptz not null default now(),
  check(effective_to is null or effective_to>=effective_from)
);
create index if not exists billing_settings_member_effective on public.member_billing_settings(member_id,effective_from,effective_to);
create table if not exists public.monthly_bills (
  id uuid primary key default gen_random_uuid(), member_id uuid not null references public.members(id),
  billing_month date not null, amount_due numeric(12,2) not null check(amount_due>=0), due_date date not null,
  created_at timestamptz not null default now(), note text,
  unique(member_id,billing_month), check(extract(day from billing_month)=1)
);
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(), bill_id uuid not null references public.monthly_bills(id),
  amount numeric(12,2) not null check(amount>0), paid_at timestamptz not null,
  method text, note text, created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(), voided_at timestamptz, void_reason text
);
create index if not exists payments_bill_id on public.payments(bill_id);
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key, actor uuid default auth.uid(), action text not null,
  entity_table text not null, entity_id text not null, old_data jsonb, new_data jsonb,
  reason text, created_at timestamptz not null default now()
);
-- Day 29-31 policy: clamp the requested due day to the month's last calendar day.
create or replace function public.resolve_due_date(p_year int,p_month int,p_due_day int)
returns date language sql immutable strict as $$
 select make_date(p_year,p_month,least(greatest(p_due_day,1),extract(day from (make_date(p_year,p_month,1)+interval '1 month - 1 day'))::int));
$$;
-- Create a bill using the effective billing setting; amount and due date become immutable monthly snapshots.
create or replace function public.create_monthly_bill(p_member_id uuid,p_billing_month date)
returns uuid language plpgsql security definer set search_path=public as $$
declare s public.member_billing_settings%rowtype; v_bill uuid; v_month date; v_due date;
begin
 if not public.is_admin() then raise exception 'not authorized'; end if;
 v_month:=date_trunc('month',p_billing_month)::date;
 select * into s from public.member_billing_settings where member_id=p_member_id and effective_from<=v_month and (effective_to is null or effective_to>=v_month) order by effective_from desc limit 1;
 if not found then raise exception 'No billing setting for selected month'; end if;
 v_due:=public.resolve_due_date(extract(year from v_month)::int,extract(month from v_month)::int,s.due_day);
 insert into public.monthly_bills(member_id,billing_month,amount_due,due_date) values(p_member_id,v_month,s.monthly_amount,v_due)
 on conflict(member_id,billing_month) do nothing returning id into v_bill;
 if v_bill is null then select id into v_bill from public.monthly_bills where member_id=p_member_id and billing_month=v_month; end if;
 return v_bill;
end; $$;
-- Prevent normal users from changing bill snapshots after creation; corrections must use an audited admin workflow.
create or replace function public.prevent_bill_snapshot_update() returns trigger language plpgsql as $$
begin
 if (new.member_id,new.billing_month,new.amount_due,new.due_date) is distinct from (old.member_id,old.billing_month,old.amount_due,old.due_date) then
   raise exception 'Bill snapshots are immutable';
 end if; return new;
end; $$;
drop trigger if exists monthly_bills_immutable on public.monthly_bills;
create trigger monthly_bills_immutable before update on public.monthly_bills for each row execute function public.prevent_bill_snapshot_update();
-- RLS: only the explicitly allow-listed admin account can access financial data.
alter table public.admin_users enable row level security;
alter table public.members enable row level security;
alter table public.member_billing_settings enable row level security;
alter table public.monthly_bills enable row level security;
alter table public.payments enable row level security;
alter table public.audit_logs enable row level security;
create policy "admin can read own admin record" on public.admin_users for select using(user_id=auth.uid());
create policy "admin all members" on public.members for all using(public.is_admin()) with check(public.is_admin());
create policy "admin all billing settings" on public.member_billing_settings for all using(public.is_admin()) with check(public.is_admin());
create policy "admin all bills" on public.monthly_bills for all using(public.is_admin()) with check(public.is_admin());
create policy "admin all payments" on public.payments for all using(public.is_admin()) with check(public.is_admin());
create policy "admin read audit logs" on public.audit_logs for select using(public.is_admin());
create policy "admin insert audit logs" on public.audit_logs for insert with check(public.is_admin());
