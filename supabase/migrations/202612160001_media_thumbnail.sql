-- A replacement gets a fresh storage folder; the cue id and creator stay fixed.
begin;
set local lock_timeout = '4s';
alter table public.media
  add constraint media_thumbnail_matches_original check (
    thumbnail_path is null or
    thumbnail_path = split_part(storage_path,'/',1) || '/' || split_part(storage_path,'/',2) || '/thumb.jpg'
  ),
  drop constraint media_check1;
commit;
