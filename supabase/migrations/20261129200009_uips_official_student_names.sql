begin;

create view uips.exam_roster_display as
    select r.id,r.exam_id,r.section_id,r.student_id,r.student_number,s.full_name as student_name,
        r.grade_label,r.section_label
    from uips.exam_roster r join uips.students s on s.id=r.student_id;
revoke all on uips.exam_roster_display from public,anon,authenticated;

create or replace function public.uips_section_exam_entry(p_exam uuid,p_section uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
        'title',e.title,'subject',e.subject,'instructions',e.instructions,
        'opensAt',e.opens_at,'closesAt',e.closes_at,'grade',g.label,'section',s.label,
        'state',case when e.removed_at is not null or e.state='closed' or now()>=e.closes_at then 'closed'
            when e.state='draft' or now()<e.opens_at then 'scheduled' else 'open' end,
        'students',case when e.state='scheduled' and now()>=e.opens_at and now()<e.closes_at then
            (select coalesce(jsonb_agg(
                jsonb_build_object('id',r.id,'name',r.student_name)
                order by r.student_name,r.id),'[]'::jsonb)
             from uips.exam_roster_display r where r.exam_id=e.id and r.section_id=s.id)
          else '[]'::jsonb end
    )
    from uips.exams e join uips.exam_sections es on es.exam_id=e.id
    join uips.sections s on s.id=es.section_id join uips.grades g on g.id=s.grade_id
    where e.id=p_exam and s.id=p_section
$$;

create or replace function public.uips_staff_exam_roster()
returns table (
    roster_id uuid, year_label text, exam_id uuid, exam_title text,
    subject text, grade_label text, section_label text,
    student_number text, student_name text, submission_status text,
    official_attempt_id uuid, retake_open boolean
)
language sql stable security definer
set search_path = ''
as $$
    select r.id, y.label, e.id, e.title, e.subject, r.grade_label, r.section_label,
           r.student_number, r.student_name,
           case when m.finalized_at is not null then 'Marked'
                when m.attempt_id is not null then 'Draft Mark'
                when a.id is not null then 'Submitted'
                else 'Missing' end,
           a.id,
           a.id is not null and exists (
               select 1 from uips.attempts pending
               where pending.roster_id = r.id and pending.submitted_at is null
           )
    from uips.staff s
    join uips.exams e on s.role = 'administrator' or e.state <> 'draft'
    join uips.academic_years y on y.id = e.academic_year_id
    join uips.exam_roster_display r on r.exam_id = e.id
    left join uips.attempts a on a.roster_id = r.id and a.official
    left join uips.marks m on m.attempt_id = a.id
    where s.user_id = auth.uid() and s.active
      and (s.role = 'administrator' or exists (
          select 1 from uips.teacher_assignments t
          where t.teacher_id = s.teacher_id and t.academic_year_id = e.academic_year_id
            and t.section_id = r.section_id and t.subject = e.subject
      ))
    order by y.label desc, e.title, r.grade_label, r.section_label, r.student_name
$$;

create or replace function public.uips_attempt_detail(p_attempt uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object('id',a.id,'path',a.object_path,'student',r.student_name,
       'grade',r.grade_label,'section',r.section_label,'title',e.title,'maxMark',e.max_mark,
       'durationMs',a.duration_ms,'submittedAt',a.submitted_at,'official',a.official,
       'mark',m.mark,'feedback',m.feedback,'finalizedAt',m.finalized_at,
       'teacher',marker.full_name,'canRetake',e.teacher_retakes or viewer.role = 'administrator',
       'previous',coalesce((select jsonb_agg(jsonb_build_object(
           'id', former.id, 'number', former.attempt_number, 'official',former.official,
           'submittedAt', former.submitted_at) order by former.attempt_number)
           from uips.attempts former where former.roster_id = r.id
               and former.submitted_at is not null), '[]'::jsonb))
    from uips.attempts a join uips.exam_roster_display r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id
    join uips.staff viewer on viewer.user_id = auth.uid()
    left join uips.marks m on m.attempt_id = a.id
    left join uips.staff marker on marker.user_id = m.marker_id
    where a.id = p_attempt and a.submitted_at is not null and uips.allowed_attempt(a.id)
$$;

create or replace function public.uips_attempt_upload(p_session bytea)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object('path',a.object_path,'deadline',a.deadline,
        'minSeconds',e.min_seconds,'maxSeconds',least(e.max_seconds,360),'maxBytes',e.max_bytes,
        'submittedAt',a.submitted_at,'name',r.student_name,'section',r.section_label,'title',e.title)
    from uips.attempts a join uips.exam_roster_display r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id where a.session_hash = p_session
$$;

create or replace function public.uips_finish_attempt(p_session bytea,p_path text,p_bytes integer,p_ms integer)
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
    return jsonb_build_object('submittedAt',a.submitted_at,'name',(select s.full_name from uips.students s where s.id=r.student_id),
        'section',r.section_label,'title',e.title);
end
$$;

create function public.uips_exam_results(p_exam uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
    if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator') then
        return jsonb_build_object('error','forbidden');
    end if;

    return (
        select coalesce(jsonb_agg(jsonb_build_object(
            'Student ID',r.student_number,'Name',r.student_name,'Grade',r.grade_label,'Section',r.section_label,
            'Exam',e.title,'Subject',e.subject,'Submission status',case when a.id is null then 'Missing'
                when m.finalized_at is not null then 'Marked' when m.attempt_id is not null then 'Draft Mark' else 'Submitted' end,
            'Submission time',a.submitted_at,'Duration (seconds)',a.duration_ms / 1000.0,
            'Mark',m.mark,'Maximum mark',e.max_mark,'Marking teacher',marker.full_name
        ) order by r.grade_label,r.section_label,r.student_name),'[]'::jsonb)
        from uips.exam_roster_display r
        join uips.exams e on e.id=r.exam_id
        left join uips.attempts a on a.roster_id=r.id and a.official
        left join uips.marks m on m.attempt_id=a.id
        left join uips.staff marker on marker.user_id=m.marker_id
        where r.exam_id=p_exam
    );
end
$$;
revoke all on function public.uips_exam_results(uuid) from public,anon,authenticated;
grant execute on function public.uips_exam_results(uuid) to authenticated;

commit;
