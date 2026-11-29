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
  select e.id,e.title,e.subject,e.term,e.state,e.opens_at,e.closes_at,e.academic_year_id,y.label as year_label,
    (select coalesce(jsonb_agg(grades.label order by grades.sort_order,grades.label),'[]')
     from (select distinct g.label,g.sort_order
       from uips.exam_sections es join uips.sections s on s.id=es.section_id
       join uips.grades g on g.id=s.grade_id
       where es.exam_id=e.id and (exists(select from viewer where role='administrator') or
         exists(select from assignments a where a.section_id=es.section_id and
           a.academic_year_id=e.academic_year_id and a.subject=e.subject))
     ) grades) as grades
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
