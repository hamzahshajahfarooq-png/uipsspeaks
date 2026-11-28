begin;

alter table uips.attempts add column audio_deleted_at timestamptz;

create table uips.retention_policy (
    id boolean primary key default true check (id),
    keep_days integer not null check (keep_days between 1 and 3650),
    reference text not null check (length(btrim(reference)) between 1 and 200),
    approved_by uuid not null references uips.staff(user_id),
    approved_at timestamptz not null
);
alter table uips.retention_policy enable row level security;

create function public.uips_audio_state(p_attempt uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object('deletedAt',a.audio_deleted_at,'eligible',
        s.role='administrator' and a.audio_deleted_at is null and policy.id is not null
            and now() >= e.closes_at + make_interval(days=>policy.keep_days))
    from uips.attempts a join uips.exam_roster r on r.id=a.roster_id
    join uips.exams e on e.id=r.exam_id join uips.staff s on s.user_id=auth.uid()
    left join uips.retention_policy policy on policy.id
    where a.id=p_attempt and a.submitted_at is not null and uips.allowed_attempt(a.id)
$$;

create function public.uips_retention(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    attempt uips.attempts;
    decision jsonb;
    keep_days integer;
    reference text;
begin
    if not exists (select from uips.staff where user_id=auth.uid() and active and role='administrator')
    then return jsonb_build_object('error','forbidden'); end if;
    if p_action='get' then
        return coalesce((select to_jsonb(p)-'id'-'approved_by' from uips.retention_policy p),'{}'::jsonb);
    end if;
    if p_action='configure' then
        keep_days := (p_data->>'days')::integer;
        reference := btrim(p_data->>'reference');
        if p_data->>'approved' is distinct from 'true' or keep_days not between 1 and 3650
          or coalesce(length(reference),0) not between 1 and 200
        then return jsonb_build_object('error','invalid'); end if;
        insert into uips.retention_policy values(true,keep_days,reference,auth.uid(),now())
        on conflict(id) do update set keep_days=excluded.keep_days,reference=excluded.reference,
            approved_by=excluded.approved_by,approved_at=excluded.approved_at;
        insert into uips.audit_log(actor_id,action,details)
        values(auth.uid(),'retention_configured',jsonb_build_object('days',keep_days,'reference',reference));
        return jsonb_build_object('ok',true);
    end if;
    select * into attempt from uips.attempts where id=(p_data->>'id')::uuid for update;
    if not found then return jsonb_build_object('error','forbidden'); end if;
    if attempt.audio_deleted_at is not null then return jsonb_build_object('deleted',true); end if;
    if p_action='request' then
        decision := public.uips_audio_state(attempt.id);
        if decision->>'eligible' is distinct from 'true' then return jsonb_build_object('error','retention'); end if;
        insert into uips.audit_log(actor_id,action,entity_id) values(auth.uid(),'audio_deletion_requested',attempt.id);
        return jsonb_build_object('path',attempt.object_path);
    end if;
    if p_action='complete' then
        if exists(select from storage.objects where bucket_id='uips-speaking-recordings' and name=attempt.object_path)
            or not exists(select from uips.audit_log where entity_id=attempt.id and action='audio_deletion_requested')
        then return jsonb_build_object('error','retention'); end if;
        update uips.attempts set audio_deleted_at=now() where id=attempt.id;
        insert into uips.audit_log(actor_id,action,entity_id) values(auth.uid(),'audio_deleted',attempt.id);
        return jsonb_build_object('deleted',true);
    end if;
    return jsonb_build_object('error','invalid');
end
$$;

revoke all on function public.uips_audio_state(uuid) from public,anon,authenticated;
revoke all on function public.uips_retention(text,jsonb) from public,anon,authenticated;
grant execute on function public.uips_audio_state(uuid) to authenticated;
grant execute on function public.uips_retention(text,jsonb) to authenticated;

commit;
