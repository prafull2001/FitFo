-- 2:1 presale: Sendblue inbound command-center status tracking.
--
-- Manual SMS / IG / email / stories drive leads to text FITFO to the Sendblue
-- line. The Sendblue webhook (/webhooks/sendblue) stamps these columns as
-- people text in and move through setup, so the admin sheet shows a live
-- pipeline instead of just "texted / not texted".
--
-- pipeline_status values (free-form text, validated app-side):
--   texted_in  → they texted the Sendblue line (opt-in captured)
--   sent_link  → we sent them the setup/checkout link
--   ready      → confirmed ready to start
--   paid       → card down / paid
--   needs_help → flagged for a human reply
--
-- Safe to re-run.

alter table public.coaching_2on1_presale_leads
  add column if not exists pipeline_status   text,
  add column if not exists texted_in_at      timestamptz,
  add column if not exists last_inbound_at   timestamptz,
  add column if not exists last_inbound_text text,
  add column if not exists sendblue_replied_at timestamptz;

create index if not exists coaching_2on1_presale_leads_pipeline_status_idx
  on public.coaching_2on1_presale_leads (pipeline_status);

comment on column public.coaching_2on1_presale_leads.pipeline_status is
  'Sendblue inbound pipeline stage: texted_in | sent_link | ready | paid | needs_help.';
comment on column public.coaching_2on1_presale_leads.texted_in_at is
  'First time this lead texted the Sendblue FITFO line (opt-in captured).';
comment on column public.coaching_2on1_presale_leads.last_inbound_at is
  'Timestamp of the most recent inbound Sendblue message from this lead.';
comment on column public.coaching_2on1_presale_leads.last_inbound_text is
  'Body of the most recent inbound Sendblue message (for the admin inbox preview).';
comment on column public.coaching_2on1_presale_leads.sendblue_replied_at is
  'When the auto-reply (setup link) was last sent to this lead via Sendblue.';
