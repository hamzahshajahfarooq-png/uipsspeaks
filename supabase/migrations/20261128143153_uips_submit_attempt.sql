begin;

create function public.uips_start_attempt(
    p_code bytea, p_exam uuid, p_section uuid, p_session bytea
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    e uips.exams;
    r uips.exam_roster;
    a uips.attempts;
    started timestamptz := clock_timestamp();
begin
    select roster.* into r
    from uips.access_codes c join uips.exam_roster roster on roster.id = c.roster_id
    where c.code_hash = p_code and c.expires_at > started and c.revoked_at is null
      and (p_exam is null or roster.exam_id = p_exam)
      and (p_section is null or roster.section_id = p_section)
    for update of roster;
    if not found then return jsonb_build_object('error','invalid'); end if;
    select * into e from uips.exams where id = r.exam_id for share;
    if e.state = 'draft' or started < e.opens_at then return jsonb_build_object('error','scheduled'); end if;
    if e.state = 'closed' or started >= e.closes_at then return jsonb_build_object('error','closed'); end if;
    select * into a from uips.attempts where roster_id = r.id and submitted_at is null for update;
    if found and a.deadline > started then
        if a.session_hash = p_session then
            return jsonb_build_object('path',a.object_path,'deadline',a.deadline,
                'minSeconds',e.min_seconds,'maxSeconds',least(e.max_seconds,360),
                'maxBytes',e.max_bytes,'prompt',e.prompt,'title',e.title);
        end if;
        return jsonb_build_object('error','in_progress');
    end if;
    if not found then
        if exists (select from uips.attempts where roster_id = r.id and official) then
            return jsonb_build_object('error','submitted');
        end if;
        insert into uips.attempts (roster_id, attempt_number) values (r.id,1) returning * into a;
    end if;
    -- A new random suffix ensures an expired browser credential cannot target the new session.
    update uips.attempts set session_hash = p_session, started_at = started,
        deadline = least(started + make_interval(secs => e.max_seconds + 180),
                         e.closes_at + make_interval(secs => e.max_seconds + 180)),
        object_path = e.id || '/' || a.id || '/' || gen_random_uuid() || '.wav'
    where id = a.id returning * into a;
    return jsonb_build_object('path',a.object_path,'deadline',a.deadline,
        'minSeconds',e.min_seconds,'maxSeconds',least(e.max_seconds,360),
        'maxBytes',e.max_bytes,'prompt',e.prompt,'title',e.title);
end
$$;

create function public.uips_attempt_upload(p_session bytea)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object('path',a.object_path,'deadline',a.deadline,
        'minSeconds',e.min_seconds,'maxSeconds',least(e.max_seconds,360),'maxBytes',e.max_bytes,
        'submittedAt',a.submitted_at,'name',r.student_name,'section',r.section_label,'title',e.title)
    from uips.attempts a join uips.exam_roster r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id where a.session_hash = p_session
$$;

create function public.uips_finish_attempt(p_session bytea,p_path text,p_bytes integer,p_ms integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    a uips.attempts;
    r uips.exam_roster;
    e uips.exams;
    finished timestamptz := clock_timestamp();
begin
    select roster.* into r from uips.exam_roster roster
    join uips.attempts attempt on attempt.roster_id = roster.id
    where attempt.session_hash = p_session for update of roster;
    if not found then return jsonb_build_object('error','expired'); end if;
    select * into a from uips.attempts where session_hash = p_session for update;
    if not found then return jsonb_build_object('error','expired'); end if;
    select * into e from uips.exams where id = r.exam_id;
    if a.submitted_at is null then
        if a.deadline < finished then return jsonb_build_object('error','expired'); end if;
        if a.object_path <> p_path or p_bytes > e.max_bytes
           or p_ms < e.min_seconds * 1000 or p_ms > least(e.max_seconds,360) * 1000
           or finished - a.started_at < make_interval(secs => e.min_seconds) then
            return jsonb_build_object('error','recording');
        end if;
        update uips.attempts set official = false where roster_id = r.id and official;
        update uips.attempts set submitted_at = finished, duration_ms = p_ms,
            mime_type = 'audio/wav', bytes = p_bytes, official = true
        where id = a.id returning * into a;
    end if;
    return jsonb_build_object('submittedAt',a.submitted_at,'name',r.student_name,
        'section',r.section_label,'title',e.title);
end
$$;

revoke all on function public.uips_start_attempt(bytea,uuid,uuid,bytea) from public, anon, authenticated;
revoke all on function public.uips_attempt_upload(bytea) from public, anon, authenticated;
revoke all on function public.uips_finish_attempt(bytea,text,integer,integer) from public, anon, authenticated;
grant execute on function public.uips_start_attempt(bytea,uuid,uuid,bytea) to service_role;
grant execute on function public.uips_attempt_upload(bytea) to service_role;
grant execute on function public.uips_finish_attempt(bytea,text,integer,integer) to service_role;

commit;
