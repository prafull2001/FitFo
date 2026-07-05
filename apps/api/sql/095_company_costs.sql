-- Company operating costs for the admin dashboard (manual entry + imports).

create extension if not exists pgcrypto;

create table if not exists public.company_costs (
  id uuid primary key default gen_random_uuid(),
  category text not null
    check (category in (
      'infrastructure',
      'tooling',
      'marketing',
      'payroll',
      'legal',
      'payments',
      'other'
    )),
  vendor text,
  description text not null,
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'usd',
  cost_date date not null,
  recurrence text not null default 'one_time'
    check (recurrence in ('one_time', 'monthly', 'annual')),
  source text not null default 'manual'
    check (source in ('manual', 'import', 'stripe')),
  external_ref text,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists company_costs_cost_date_idx
  on public.company_costs (cost_date desc);

create index if not exists company_costs_category_idx
  on public.company_costs (category, cost_date desc);

alter table if exists public.company_costs enable row level security;
