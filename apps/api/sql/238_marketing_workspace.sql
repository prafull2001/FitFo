-- Closes the gaps between the send engine and a usable marketing workspace:
-- app segments as list sources, saved contact filters, and a real template
-- library.
--
-- WHY EACH PIECE
-- --------------
-- G1. Two audience systems existed. The legacy blast service (services/
--     campaigns.py) knows fourteen live segments — paid, unpaid, power_users,
--     never_activated, inactive_30d, coach_clients and so on — computed
--     against the app's own tables. The marketing engine's lists could only be
--     fed from four fixed lead tables. So "run a 5-email sequence to power
--     users" was not expressible in either system: one could segment but not
--     sequence, the other could sequence but not segment.
--     `marketing_lists.segment_key` bridges them: a list can name a legacy
--     segment and the sync pass materialises its members as contacts. It is a
--     snapshot refreshed every tick, not a live view — which is the honest
--     trade, and is why `segment_synced_at` is recorded and shown.
--
-- G3. Saved segments. A filter you have to rebuild every time is a filter
--     nobody uses twice.
--
-- G4. A template library. `services/marketing_templates.py` is seed *content*
--     for the 31-day arcs, not a reusable gallery — the name collision is
--     unfortunate and this table is deliberately `marketing_email_templates`
--     to keep them distinguishable.
--
-- Idempotent and safe to re-run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- G1 — app segments as a list source
-- ---------------------------------------------------------------------------

alter table public.marketing_lists
  -- One of services/campaigns.py SEGMENT_KEYS. NULL = an ordinary list fed by
  -- auto_sources, imports and manual adds.
  add column if not exists segment_key text,
  -- The extra input some segments need (coach_id / community_id), same shape
  -- the blast dashboard posts.
  add column if not exists segment_spec jsonb not null default '{}'::jsonb,
  -- Which channel the segment was resolved for. SMS requires marketing
  -- consent and email does not, so the same segment yields very different
  -- populations (~471 vs ~21,600 on live data) and the answer is meaningless
  -- without knowing which was asked for.
  add column if not exists segment_channel text not null default 'email',
  add column if not exists segment_synced_at timestamptz,
  add column if not exists segment_last_count integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'marketing_lists_segment_channel_check'
  ) then
    alter table public.marketing_lists
      add constraint marketing_lists_segment_channel_check
      check (segment_channel in ('email', 'sms'));
  end if;
end $$;

create index if not exists marketing_lists_segment_idx
  on public.marketing_lists (segment_key)
  where segment_key is not null;

-- ---------------------------------------------------------------------------
-- Contacts belong to a creator
-- ---------------------------------------------------------------------------
-- Roughly 95% of this tool's use is per-creator, but a contact carried no
-- creator reference at all — scoping existed only transiently, through list
-- membership. That made "show me Jesse's audience" unanswerable without
-- walking every list, and made a creator switcher on the audience screen a
-- control that would silently drop people.
--
-- Nullable on purpose: a contact can be FitFo-wide (an app signup), and a
-- lead who came in through two creators keeps their first attribution rather
-- than flip-flopping.

alter table public.marketing_contacts
  add column if not exists coach_id uuid
    references public.coaching_coaches(id) on delete set null,
  -- Where the attribution came from ('segment', 'lead_source:<table>',
  -- 'manual', 'import'), so a wrong one can be traced rather than argued about.
  add column if not exists coach_source text;

create index if not exists marketing_contacts_coach_idx
  on public.marketing_contacts (coach_id)
  where coach_id is not null;

-- ---------------------------------------------------------------------------
-- G3 — saved contact filters
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_saved_segments (
  id          uuid primary key default gen_random_uuid(),
  key         text not null,
  name        text not null,
  description text,
  -- The filter itself: {search, email_status, sms_status, tags[], country,
  -- source, list_id, attributes{}}. Stored as sent so a new filter dimension
  -- does not need a migration.
  filters     jsonb not null default '{}'::jsonb,
  -- Cached size, refreshed when the segment is opened. Cheap to show, and
  -- stale-but-labelled beats recomputing 21,000 contacts on every page load.
  last_count  integer,
  last_run_at timestamptz,
  created_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index if not exists marketing_saved_segments_key_uidx
  on public.marketing_saved_segments (lower(key));

alter table public.marketing_saved_segments enable row level security;

-- ---------------------------------------------------------------------------
-- G4 — reusable message templates
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_email_templates (
  id           uuid primary key default gen_random_uuid(),
  key          text not null,
  name         text not null,
  description  text,
  channel      text not null default 'email'
                 check (channel in ('email', 'sms')),
  -- Same block document shape a step carries, so applying a template is a
  -- straight copy into marketing_campaign_steps.blocks with no translation.
  blocks       jsonb not null default '[]'::jsonb,
  theme        jsonb,
  subject      text,
  preheader    text,
  sms_body     text,
  -- 'builtin' templates ship with the product and cannot be deleted; 'custom'
  -- ones were saved from a real message.
  source       text not null default 'custom'
                 check (source in ('builtin', 'custom')),
  category     text,
  -- Which creator this template belongs to, or NULL for shared/FitFo-wide.
  -- Most usage here is per-creator, so the gallery filters on it by default.
  coach_id     uuid references public.coaching_coaches(id) on delete set null,
  usage_count  integer not null default 0,
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists marketing_email_templates_key_uidx
  on public.marketing_email_templates (lower(key));

create index if not exists marketing_email_templates_browse_idx
  on public.marketing_email_templates (channel, coach_id, created_at desc);

alter table public.marketing_email_templates enable row level security;

comment on column public.marketing_lists.segment_key is
  'A services/campaigns.py segment (paid, power_users, never_activated, ...) materialised into this list on every sync. Snapshot, not a live view — see segment_synced_at.';
comment on table public.marketing_saved_segments is
  'Named, reusable contact filters. A filter you have to rebuild every time is a filter nobody uses twice.';
comment on table public.marketing_email_templates is
  'Reusable message layouts. Named marketing_email_templates, not marketing_templates, to stay distinguishable from the seed-content Python module of that name.';
