begin;

create policy uips_recordings_server_only
on storage.objects as restrictive
for all to anon,authenticated
using (bucket_id <> 'uips-speaking-recordings')
with check (bucket_id <> 'uips-speaking-recordings');

create policy uips_recordings_bucket_server_only
on storage.buckets as restrictive
for all to anon,authenticated
using (id <> 'uips-speaking-recordings')
with check (id <> 'uips-speaking-recordings');

drop function public.uips_request_recording_delete(uuid);
revoke all on function public.uips_retention(text,jsonb) from public,anon,authenticated,service_role;

create or replace function public.uips_audio_state(p_attempt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('deletedAt',a.audio_deleted_at)
    from uips.attempts a
    where a.id=p_attempt and a.submitted_at is not null and uips.allowed_attempt(a.id)
$$;

commit;
