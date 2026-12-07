-- File replacement updates the file metadata as well as the cue settings.
-- Keep the existing media_update RLS policy (admin/editor only) and immutable
-- id, created_by, created_at, updated_at permissions unchanged.
begin;

grant update (
  storage_path, thumbnail_path, file_name, mime_type, file_size, duration, checksum
) on public.media to authenticated;

commit;
