-- Allow Instagram handles to start or end with an underscore (e.g. _max.morgan_).
alter table public.profiles
  drop constraint if exists profiles_instagram_handle_format_check;

alter table public.profiles
  add constraint profiles_instagram_handle_format_check
  check (
    instagram_handle is null
    or instagram_handle ~ '^[a-z0-9_]([a-z0-9._]{0,28}[a-z0-9_])?$'
  );
