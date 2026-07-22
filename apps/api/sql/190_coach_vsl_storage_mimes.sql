-- Dedicated public bucket for coach sales/VSL videos.
-- profile-avatars is image-only and rejects video/mp4 + video/quicktime (415).
-- Safe to re-run (no DROP / destructive statements).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'coach-vsl',
  'coach-vsl',
  true,
  209715200,
  array[
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-m4v',
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/wav',
    'audio/ogg',
    'audio/aac'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public read for landing-page <video src> (skip if policy already exists).
do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'coach_vsl_public_read'
  ) then
    create policy "coach_vsl_public_read"
      on storage.objects
      for select
      to public
      using (bucket_id = 'coach-vsl');
  end if;

  -- Allow service-role uploads (some projects still enforce storage RLS).
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'coach_vsl_service_write'
  ) then
    create policy "coach_vsl_service_write"
      on storage.objects
      for all
      to service_role
      using (bucket_id = 'coach-vsl')
      with check (bucket_id = 'coach-vsl');
  end if;
end $$;
