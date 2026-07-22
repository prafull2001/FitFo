-- Sales/VSL videos, live replays, and chat media share profile-avatars.
-- Allow common video/audio MIME types and raise the ceiling for VSL/replay uploads.
-- (App code still enforces per-feature size limits.)

update storage.buckets
set
  file_size_limit = 209715200,
  allowed_mime_types = array[
    'image/jpeg',
    'image/png',
    'image/webp',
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
where id = 'profile-avatars';
