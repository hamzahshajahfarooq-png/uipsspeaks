begin;

create or replace function public.uips_workspace_catalog()
returns jsonb language sql stable security definer set search_path='' as $$
with viewer as (select * from uips.staff where user_id=auth.uid() and active),
assignments as (
  select a.* from uips.teacher_assignments a join viewer v on a.teacher_id=v.teacher_id
),
permitted_sections as (
  select s.id,g.label as grade,s.label as section,g.sort_order
  from uips.sections s join uips.grades g on g.id=s.grade_id
  where exists(select from viewer where role='administrator') or exists(select from assignments a where a.section_id=s.id)
),
permitted_exams as (
  select e.id,e.title,e.subject,e.term,e.state,e.opens_at,e.closes_at,e.created_at,e.academic_year_id,y.label as year_label,
    (select coalesce(jsonb_agg(grades.label order by grades.sort_order,grades.label),'[]')
     from (select distinct g.label,g.sort_order
       from uips.exam_sections es join uips.sections s on s.id=es.section_id
       join uips.grades g on g.id=s.grade_id
       where es.exam_id=e.id and (exists(select from viewer where role='administrator') or
         exists(select from assignments a where a.section_id=es.section_id and
           a.academic_year_id=e.academic_year_id and a.subject=e.subject))
     ) grades) as grades,
    (select coalesce(jsonb_agg(es.section_id),'[]') from uips.exam_sections es
     where es.exam_id=e.id and (exists(select from viewer where role='administrator') or
       exists(select from assignments a where a.section_id=es.section_id and
         a.academic_year_id=e.academic_year_id and a.subject=e.subject))) as section_ids,
    (select coalesce(jsonb_agg(distinct a.teacher_id),'[]') from uips.exam_sections es
     join uips.teacher_assignments a on a.section_id=es.section_id and a.academic_year_id=e.academic_year_id
       and a.subject=e.subject
     where es.exam_id=e.id and exists(select from viewer v where v.role='administrator' or v.teacher_id=a.teacher_id))
       as assigned_teacher_ids
  from uips.exams e join uips.academic_years y on y.id=e.academic_year_id
  where exists(select from viewer where role='administrator') or
    (e.state<>'draft' and exists(select from assignments a join uips.exam_sections es on es.section_id=a.section_id
      where es.exam_id=e.id and a.academic_year_id=e.academic_year_id and a.subject=e.subject))
)
select jsonb_build_object(
 'years',(select coalesce(jsonb_agg(jsonb_build_object('id',y.id,'label',y.label) order by y.label),'[]')
   from uips.academic_years y where exists(select from viewer where role='administrator') or exists(select from assignments a where a.academic_year_id=y.id)),
 'sections',(select coalesce(jsonb_agg(to_jsonb(s) order by s.sort_order,s.section),'[]') from permitted_sections s),
 'exams',(select coalesce(jsonb_agg(to_jsonb(e) order by e.opens_at),'[]') from permitted_exams e),
 'assignments',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from assignments a),
 'teachers',(select coalesce(jsonb_agg(jsonb_build_object('id',t.teacher_id,'name',t.full_name) order by t.full_name),'[]')
   from uips.teacher_roster t where exists(select from viewer v where v.role='administrator' or v.teacher_id=t.teacher_id))
)
$$;

create function public.uips_section_results(p_exam uuid,p_section uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
    if not exists (
        select from uips.staff staff
        join uips.exams exam on exam.id=p_exam and exam.state<>'draft'
        join uips.exam_sections selected on selected.exam_id=exam.id and selected.section_id=p_section
        where staff.user_id=auth.uid() and staff.active and
          (staff.role='administrator' or exists (
              select from uips.teacher_assignments a where a.teacher_id=staff.teacher_id
                and a.academic_year_id=exam.academic_year_id and a.section_id=selected.section_id and a.subject=exam.subject
          ))
    ) then return jsonb_build_object('error','forbidden'); end if;

    insert into uips.audit_log(actor_id,action,entity_id,details)
    values(auth.uid(),'section_results_exported',p_exam,jsonb_build_object('section',p_section));

    return (
        select coalesce(jsonb_agg(jsonb_build_object(
            'Student ID',case when r.student_number like 'UIPS-TEST-%' then null else r.student_number end,
            'Name',s.full_name,'Grade',r.grade_label,'Section',r.section_label,
            'Exam',e.title,'Subject',e.subject,'Submission status',case when a.id is null then 'Missing'
                when m.finalized_at is not null then 'Marked' when m.attempt_id is not null then 'Draft Mark' else 'Submitted' end,
            'Submission time',a.submitted_at,'Duration (seconds)',a.duration_ms / 1000.0,
            'Mark',case when m.finalized_at is not null then m.mark end,
            'Maximum mark',e.max_mark,'Marking teacher',teacher.full_name
        ) order by s.full_name,r.student_number),'[]')
        from uips.exam_roster r
        join uips.students s on s.id=r.student_id
        join uips.exams e on e.id=r.exam_id
        left join uips.attempts a on a.roster_id=r.id and a.official
        left join uips.marks m on m.attempt_id=a.id
        left join uips.staff teacher on teacher.user_id=m.marker_id
        where r.exam_id=p_exam and r.section_id=p_section
    );
end
$$;
revoke all on function public.uips_section_results(uuid,uuid) from public,anon,authenticated;
grant execute on function public.uips_section_results(uuid,uuid) to authenticated;

commit;
