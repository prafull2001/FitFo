-- Legal document store + versioned client consent ledger support.
--
-- The app had four plain consent booleans on the intake row but nothing in
-- client_consents (the audit ledger was empty) and no PAR-Q or versioned
-- document acceptance. This adds the document store; the consent rows are
-- written to the existing public.client_consents (client_id, consent_type,
-- rule_version, value, consented_at) at intake and signup.

create table if not exists public.legal_documents (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  version text not null default '1.0',
  effective_date date,
  body text not null,
  required_at_signup boolean not null default false,
  required_at_intake boolean not null default false,
  sort_order int not null default 0,
  is_current boolean not null default true,
  created_at timestamptz not null default now()
);

-- Exactly one current row per slug.
create unique index if not exists uq_legal_docs_current
  on public.legal_documents (slug) where is_current;
create unique index if not exists uq_legal_docs_slug_version
  on public.legal_documents (slug, version);

-- Fast "did this client accept doc X" lookups for the coach audit view.
create index if not exists idx_client_consents_client_type
  on public.client_consents (client_id, consent_type);
