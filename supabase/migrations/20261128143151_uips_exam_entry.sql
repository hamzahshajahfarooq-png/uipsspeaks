begin;

alter table uips.attempts drop constraint attempts_mime_type_check;
alter table uips.attempts add check (mime_type in ('audio/webm','audio/mp4','audio/ogg','audio/wav'));
alter table uips.exams alter column max_seconds set default 240;
update storage.buckets set allowed_mime_types = array['audio/webm','audio/mp4','audio/ogg','audio/wav']
where id = 'uips-speaking-recordings' and not public;

create table uips.code_limits (
    client_hash text primary key,
    window_start timestamptz not null,
    attempts integer not null
);
alter table uips.code_limits enable row level security;

create function public.uips_exam_info(p_exam uuid, p_section uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object('title', e.title, 'subject', e.subject,
        'instructions', e.instructions, 'opensAt', e.opens_at, 'closesAt', e.closes_at,
        'state', case when e.state = 'closed' or now() >= e.closes_at then 'closed'
                      when now() < e.opens_at then 'scheduled' else 'open' end)
    from uips.exams e join uips.exam_sections s on s.exam_id = e.id
    where e.id = p_exam and s.section_id = p_section and e.state <> 'draft'
$$;

create function public.uips_check_code(p_code bytea, p_client text, p_exam uuid, p_section uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    count_now integer;
    rec record;
begin
    insert into uips.code_limits values (p_client, date_trunc('minute', now()), 1)
    on conflict (client_hash) do update
    set window_start = excluded.window_start,
        attempts = case when code_limits.window_start = excluded.window_start
                        then least(code_limits.attempts + 1, 1000) else 1 end
    returning attempts into count_now;
    if count_now > 120 then return jsonb_build_object('error', 'limited'); end if;

    select r.student_name, r.grade_label, r.section_label, e.title, e.subject,
           e.opens_at, e.closes_at, e.state, e.id, r.section_id, r.id roster_id
    into rec
    from uips.access_codes c join uips.exam_roster r on r.id = c.roster_id
    join uips.exams e on e.id = r.exam_id
    where c.code_hash = p_code and c.revoked_at is null and c.expires_at > now()
        and (p_exam is null or e.id = p_exam) and (p_section is null or r.section_id = p_section);
    if not found then return jsonb_build_object('error', 'invalid'); end if;
    if rec.state = 'draft' or now() < rec.opens_at then return jsonb_build_object('error','scheduled'); end if;
    if rec.state = 'closed' or now() >= rec.closes_at then return jsonb_build_object('error','closed'); end if;
    if exists (select from uips.attempts where roster_id = rec.roster_id and official)
       and not exists (select from uips.attempts where roster_id = rec.roster_id and submitted_at is null)
    then return jsonb_build_object('error','submitted'); end if;
    return jsonb_build_object('name', rec.student_name, 'grade', rec.grade_label,
        'section', rec.section_label, 'title', rec.title, 'subject', rec.subject);
end
$$;

revoke all on function public.uips_exam_info(uuid,uuid) from public, anon, authenticated;
revoke all on function public.uips_check_code(bytea,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.uips_exam_info(uuid,uuid) to service_role;
grant execute on function public.uips_check_code(bytea,text,uuid,uuid) to service_role;

commit;
