-- One-time change for the currently active committee link only.
update public.profiles p
set role='admin'
from av_private.shared_access a
where a.singleton and a.user_id=p.user_id and a.expires_at>now() and p.role='editor'
returning p.role;
