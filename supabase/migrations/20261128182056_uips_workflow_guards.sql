begin;

create or replace function public.uips_open_retake(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    roster uuid;
    exam_id uuid;
    retake uuid;
begin
    if not uips.allowed_attempt(p_attempt) then return jsonb_build_object('error','forbidden'); end if;
    select r.id, e.id into roster, exam_id
    from uips.attempts a join uips.exam_roster r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id join uips.staff s on s.user_id = auth.uid()
    where a.id = p_attempt and a.official and s.active
      and (s.role = 'administrator' or e.teacher_retakes)
    for update of r;
    if not found then return jsonb_build_object('error','forbidden'); end if;
    perform from uips.exams e where e.id = exam_id and e.state = 'scheduled'
      and clock_timestamp() >= e.opens_at and clock_timestamp() < e.closes_at for share;
    if not found then return jsonb_build_object('error','retake_closed'); end if;
    insert into uips.attempts(roster_id,attempt_number)
    select roster, max(attempt_number) + 1 from uips.attempts where roster_id = roster
    on conflict (roster_id) where submitted_at is null do nothing
    returning id into retake;
    if retake is not null then
        insert into uips.audit_log(actor_id,action,entity_id) values (auth.uid(),'retake_opened',retake);
    end if;
    return jsonb_build_object('opened',true);
end
$$;

create or replace function public.uips_staff_roster()
returns jsonb
language sql stable security definer set search_path = ''
as $$
    select coalesce(jsonb_agg(to_jsonb(roster) || jsonb_build_object(
        'window_status', case
            when exams.state = 'closed' or now() >= exams.closes_at then 'Closed'
            when now() < exams.opens_at then 'Scheduled'
            else 'Open' end,
        'retake_open', roster.retake_open and exams.state = 'scheduled'
            and now() >= exams.opens_at and now() < exams.closes_at,
        'marking_teacher', marker.full_name
    ) order by roster.year_label desc, roster.exam_title, roster.grade_label,
        roster.section_label, roster.student_name), '[]'::jsonb)
    from public.uips_staff_exam_roster() roster
    join uips.exams exams on exams.id = roster.exam_id
    left join uips.marks mark on mark.attempt_id = roster.official_attempt_id
    left join uips.staff marker on marker.user_id = mark.marker_id
$$;

create function public.uips_remove_teacher_assignment(p_teacher text,p_year uuid,p_section uuid,p_subject text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
    if not exists (select from uips.staff where user_id=auth.uid() and active and role='administrator')
    then return jsonb_build_object('error','forbidden'); end if;
    delete from uips.teacher_assignments
    where teacher_id=p_teacher and academic_year_id=p_year and section_id=p_section and subject=p_subject;
    if found then
        insert into uips.audit_log(actor_id,action,details)
        values(auth.uid(),'teacher_assignment_removed',jsonb_build_object(
            'teacherId',p_teacher,'yearId',p_year,'sectionId',p_section,'subject',p_subject));
    end if;
    return jsonb_build_object('ok',true);
end
$$;

revoke all on function public.uips_remove_teacher_assignment(text,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.uips_remove_teacher_assignment(text,uuid,uuid,text) to authenticated;

commit;
