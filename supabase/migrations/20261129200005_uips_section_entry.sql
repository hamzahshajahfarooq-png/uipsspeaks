begin;

create function public.uips_exam_section_links(p_exam uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
    if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
    then return jsonb_build_object('error','forbidden'); end if;
    return (select coalesce(jsonb_agg(es.section_id),'[]'::jsonb) from uips.exam_sections es
        join uips.exams e on e.id=es.exam_id where es.exam_id=p_exam and e.state in ('draft','scheduled'));
end
$$;

create function public.uips_section_exam_entry(p_exam uuid,p_section uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
        'title',e.title,'subject',e.subject,'instructions',e.instructions,
        'opensAt',e.opens_at,'closesAt',e.closes_at,'grade',g.label,'section',s.label,
        'state',case when e.state='closed' or now()>=e.closes_at then 'closed'
            when e.state='draft' or now()<e.opens_at then 'scheduled' else 'open' end,
        'students',case when e.state='scheduled' and now()>=e.opens_at and now()<e.closes_at then
            (select coalesce(jsonb_agg(
                jsonb_build_object('id',r.id,'name',r.student_name)
                order by r.student_name,r.id),'[]'::jsonb)
             from uips.exam_roster r where r.exam_id=e.id and r.section_id=s.id)
          else '[]'::jsonb end
    )
    from uips.exams e join uips.exam_sections es on es.exam_id=e.id
    join uips.sections s on s.id=es.section_id join uips.grades g on g.id=s.grade_id
    where e.id=p_exam and s.id=p_section
$$;

create function public.uips_start_section_attempt(p_roster uuid,p_exam uuid,p_section uuid,p_session bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    e uips.exams;
    r uips.exam_roster;
    a uips.attempts;
    started timestamptz;
begin
    select * into r from uips.exam_roster
    where id=p_roster and exam_id=p_exam and section_id=p_section for update;
    if not found then return jsonb_build_object('error','invalid'); end if;
    select * into e from uips.exams where id=r.exam_id for share;
    started:=clock_timestamp();
    if e.state='draft' or started<e.opens_at then return jsonb_build_object('error','scheduled'); end if;
    if e.state='closed' or started>=e.closes_at then return jsonb_build_object('error','closed'); end if;
    select * into a from uips.attempts where roster_id=r.id and submitted_at is null for update;
    if found and a.deadline>started then
        if a.session_hash=p_session then
            return jsonb_build_object('path',a.object_path,'deadline',a.deadline,
                'minSeconds',e.min_seconds,'maxSeconds',least(e.max_seconds,360),
                'maxBytes',e.max_bytes,'title',e.title);
        end if;
        return jsonb_build_object('error','in_progress');
    end if;
    if not found then
        if exists(select from uips.attempts where roster_id=r.id and official) then
            return jsonb_build_object('error','submitted');
        end if;
        insert into uips.attempts(roster_id,attempt_number) values(r.id,1) returning * into a;
    end if;
    update uips.attempts set session_hash=p_session,started_at=started,
        deadline=least(started+make_interval(secs=>e.max_seconds+180),
                       e.closes_at+make_interval(secs=>e.max_seconds+180)),
        object_path=e.id||'/'||a.id||'/'||gen_random_uuid()||'.wav'
    where id=a.id returning * into a;
    return jsonb_build_object('path',a.object_path,'deadline',a.deadline,
        'minSeconds',e.min_seconds,'maxSeconds',least(e.max_seconds,360),
        'maxBytes',e.max_bytes,'title',e.title);
end
$$;

-- Reuse the same attempt lifecycle for the legacy service-role entry point.
create or replace function public.uips_start_attempt(p_code bytea,p_exam uuid,p_section uuid,p_session bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare roster uips.exam_roster;
begin
    select r.* into roster from uips.access_codes c join uips.exam_roster r on r.id=c.roster_id
    where c.code_hash=p_code and c.expires_at>clock_timestamp() and c.revoked_at is null
      and (p_exam is null or r.exam_id=p_exam) and (p_section is null or r.section_id=p_section);
    if not found then return jsonb_build_object('error','invalid'); end if;
    return public.uips_start_section_attempt(roster.id,roster.exam_id,roster.section_id,p_session);
end
$$;

revoke all on function public.uips_exam_section_links(uuid) from public,anon,authenticated;
grant execute on function public.uips_exam_section_links(uuid) to authenticated;
revoke all on function public.uips_section_exam_entry(uuid,uuid),public.uips_start_section_attempt(uuid,uuid,uuid,bytea)
from public,anon,authenticated;
grant execute on function public.uips_section_exam_entry(uuid,uuid),public.uips_start_section_attempt(uuid,uuid,uuid,bytea)
to service_role;

commit;
