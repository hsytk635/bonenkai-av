begin;
alter table public.media
  drop constraint media_storage_path_key,
  drop constraint media_checksum_key,
  drop constraint media_valid_storage_path,
  add constraint media_valid_storage_path check (
    storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/original[.](mp3|wav|m4a|mp4|webm|png|jpg|jpeg|webp)$'
  );
create index media_storage_path_idx on public.media(storage_path);
create index media_checksum_idx on public.media(checksum);

create function public.reuse_audio_cue(source_id uuid, destination_id uuid)
returns uuid language sql security invoker set search_path = '' as $$
  insert into public.media (
    title, media_type, category_id, storage_path, file_name, mime_type, file_size,
    checksum, duration, volume, loop_enabled, ducking_enabled, fade_in_ms,
    fade_out_ms, sort_order, color, end_action, created_by
  )
  select title, media_type, destination_id, storage_path, file_name, mime_type,
    file_size, checksum, duration, volume, loop_enabled, ducking_enabled,
    fade_in_ms, fade_out_ms, sort_order, color, end_action, auth.uid()
  from public.media
  where id = source_id and media_type in ('bgm','entrance','effect')
    and public.av_role() in ('admin','editor')
  for share
  returning id;
$$;
revoke execute on function public.reuse_audio_cue(uuid,uuid) from public;
grant execute on function public.reuse_audio_cue(uuid,uuid) to authenticated;
commit;
