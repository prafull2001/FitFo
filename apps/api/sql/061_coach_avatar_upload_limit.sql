-- Coach profile photos can be larger than the original 2.5 MB avatar cap (phone
-- camera originals). App code still enforces smaller limits for user profiles
-- and check-in photos; this only raises the storage bucket ceiling.

update storage.buckets
set file_size_limit = 52428800
where id = 'profile-avatars';
