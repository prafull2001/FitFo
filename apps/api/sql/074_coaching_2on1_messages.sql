-- 2:1 presale: full Sendblue message log + LLM intent on the lead row.
--
-- Every inbound/outbound iMessage is stored here. Keyword classification runs
-- synchronously in the webhook; LLM refinement runs async and stamps intent on
-- the message row + last_inbound_intent on the lead.
--
-- Safe to re-run.

create table if not exists public.coaching_2on1_messages (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid references public.coaching_2on1_presale_leads(id) on delete set null,
  phone            text not null,
  direction        text not null check (direction in ('inbound', 'outbound')),
  content          text not null,
  pipeline_status  text,
  intent           text,
  intent_source    text check (intent_source is null or intent_source in ('keyword', 'llm')),
  sendblue_handle  text,
  created_at       timestamptz not null default now()
);

create index if not exists coaching_2on1_messages_lead_created_idx
  on public.coaching_2on1_messages (lead_id, created_at desc)
  where lead_id is not null;

create index if not exists coaching_2on1_messages_phone_created_idx
  on public.coaching_2on1_messages (phone, created_at desc);

comment on table public.coaching_2on1_messages is
  'Full Sendblue thread for 2:1 presale leads (inbound + outbound).';
comment on column public.coaching_2on1_messages.intent is
  'Classified intent: opt_in, ready, needs_help, question, thanks, other.';
comment on column public.coaching_2on1_messages.intent_source is
  'keyword (sync rules) or llm (async refinement).';

alter table public.coaching_2on1_presale_leads
  add column if not exists last_inbound_intent text;

comment on column public.coaching_2on1_presale_leads.last_inbound_intent is
  'Latest LLM/keyword intent from the most recent inbound Sendblue message.';
