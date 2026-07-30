-- Creator Brain: finish video dedupe at the database layer.
--
-- Identity order (application + constraints):
--   1. (creator_id, platform, external_id)     — already on content_items (067)
--   2. (creator_id, platform, canonical_url)   — normalized page URL
--   3. (creator_id, platform, media_hash)      — optional scrape media fingerprint
--
-- Partial unique indexes so NULL canonical_url / media_hash do not collide.

alter table public.content_items
  add column if not exists canonical_url text,
  add column if not exists media_hash text;

comment on column public.content_items.canonical_url is
  'Normalized video page URL (scheme/host/path only). Secondary identity after external_id.';
comment on column public.content_items.media_hash is
  'Optional SHA-256 of stable scrape media signals (cover URL path + duration). Tertiary identity.';

-- Backfill from existing raw urls so re-scrapes hit the unique index.
update public.content_items
set canonical_url = regexp_replace(
  regexp_replace(
    regexp_replace(trim(url), '[?#].*$', ''),
    '/+$',
    ''
  ),
  '^https?://(m\.|www\.)?tiktok\.com',
  'https://www.tiktok.com',
  'i'
)
where url is not null
  and trim(url) <> ''
  and (canonical_url is null or trim(canonical_url) = '');

-- Refuse to add uniqueness if historical rows would collide.
do $$
declare
  url_dups bigint;
  hash_dups bigint;
begin
  select count(*) into url_dups from (
    select creator_id, platform, canonical_url
    from public.content_items
    where canonical_url is not null and trim(canonical_url) <> ''
    group by creator_id, platform, canonical_url
    having count(*) > 1
  ) d;
  if url_dups > 0 then
    raise exception
      'content_items has % (creator_id, platform, canonical_url) duplicates; resolve before migrating',
      url_dups;
  end if;

  select count(*) into hash_dups from (
    select creator_id, platform, media_hash
    from public.content_items
    where media_hash is not null and trim(media_hash) <> ''
    group by creator_id, platform, media_hash
    having count(*) > 1
  ) d;
  if hash_dups > 0 then
    raise exception
      'content_items has % (creator_id, platform, media_hash) duplicates; resolve before migrating',
      hash_dups;
  end if;
end $$;

create unique index if not exists content_items_creator_canonical_url_uidx
  on public.content_items (creator_id, platform, canonical_url)
  where canonical_url is not null and length(trim(canonical_url)) > 0;

create unique index if not exists content_items_creator_media_hash_uidx
  on public.content_items (creator_id, platform, media_hash)
  where media_hash is not null and length(trim(media_hash)) > 0;

create index if not exists content_items_canonical_url_idx
  on public.content_items (creator_id, canonical_url)
  where canonical_url is not null;

comment on index public.content_items_creator_canonical_url_uidx is
  'Secondary video identity: one normalized URL per creator/platform.';
comment on index public.content_items_creator_media_hash_uidx is
  'Tertiary video identity: optional media fingerprint when id/URL disagree.';
