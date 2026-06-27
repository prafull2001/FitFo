-- Cancellation + pricing-interview capture (public /cancel form on apps/web).
--
-- One row per submission. `name`, `phone`, `email` identify the person; the
-- structured pricing-interview answers live in `answers` jsonb so the question
-- set can evolve without a migration. Postgres is the source of truth; the
-- public form writes through the backend service role, so RLS is deny-all.

create extension if not exists pgcrypto;

create table if not exists public.cancellation_feedback (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  -- Did they ask to cancel (vs just leaving feedback)? Defaults true.
  wants_cancellation boolean not null default true,
  -- Q8 surfaced as a column because it's the key churn-vs-UX signal.
  cancel_reason text,
  -- Full pricing-interview responses (Q1-Q10), keyed by question id.
  answers jsonb not null default '{}'::jsonb,
  user_agent text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists cancellation_feedback_created_idx
  on public.cancellation_feedback (created_at desc);
create index if not exists cancellation_feedback_email_idx
  on public.cancellation_feedback (lower(email));

-- Deny-all: anon/authenticated have no access; the backend service role
-- bypasses RLS so every write flows through the API.
alter table if exists public.cancellation_feedback enable row level security;
