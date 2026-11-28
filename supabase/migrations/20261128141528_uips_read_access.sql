begin;

create function public.uips_staff_profile()
returns table (full_name text, role text)
language sql stable security definer
set search_path = ''
as $$
    select s.full_name, s.role
    from uips.staff s
    where s.user_id = auth.uid() and s.active
$$;

create function public.uips_staff_exam_roster()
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
    join uips.exam_roster r on r.exam_id = e.id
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

revoke all on function public.uips_staff_profile() from public, anon, authenticated;
revoke all on function public.uips_staff_exam_roster() from public, anon, authenticated;
grant execute on function public.uips_staff_profile() to authenticated;
grant execute on function public.uips_staff_exam_roster() to authenticated;

commit;
