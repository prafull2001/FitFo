-- Track how far a lead got in the apply / checkout funnel before paying.
-- Soft JN applicants can be upserted without a card; Growth still keys off
-- card_saved_at so abandoned rows do not count as "No card" spots.
--
-- Stages (forward-only): basics → why → struggle → plan → checkout → paid
-- Creator waitlists use the same column: quiz → contact → checkout → paid
--
-- Safe to re-run.

alter table public.coaching_2on1_presale_leads
  add column if not exists apply_stage text;

alter table public.coaching_presale_leads
  add column if not exists apply_stage text;

comment on column public.coaching_2on1_presale_leads.apply_stage is
  'Furthest apply/checkout step reached (basics, why, struggle, plan, checkout, paid).';

comment on column public.coaching_presale_leads.apply_stage is
  'Furthest apply/checkout step reached (quiz, contact, checkout, paid).';

create index if not exists coaching_2on1_presale_leads_apply_stage_idx
  on public.coaching_2on1_presale_leads (apply_stage, created_at desc);

create index if not exists coaching_presale_leads_apply_stage_idx
  on public.coaching_presale_leads (apply_stage, created_at desc);
