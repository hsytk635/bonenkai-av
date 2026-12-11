begin;
alter table public.media
  add column fade_in_curve text not null default 'linear' check (fade_in_curve in ('smooth','linear')),
  add column fade_out_curve text not null default 'smooth' check (fade_out_curve in ('smooth','linear'));
grant update (fade_in_curve,fade_out_curve) on public.media to authenticated;

create or replace function public.reuse_audio_cue(source_id uuid, destination_id uuid)
returns uuid language sql security invoker set search_path = '' as $$
  insert into public.media (
    title, media_type, category_id, storage_path, file_name, mime_type, file_size,
    checksum, duration, volume, loop_enabled, ducking_enabled, fade_in_ms,
    fade_out_ms, fade_in_curve, fade_out_curve, sort_order, color, end_action, created_by
  )
  select title, media_type, destination_id, storage_path, file_name, mime_type,
    file_size, checksum, duration, volume, loop_enabled, ducking_enabled,
    fade_in_ms, fade_out_ms, fade_in_curve, fade_out_curve, sort_order, color, end_action, auth.uid()
  from public.media
  where id = source_id and media_type in ('bgm','entrance','effect')
    and public.av_role() in ('admin','editor')
  for share
  returning id;
$$;
notify pgrst, 'reload schema';
commit;
