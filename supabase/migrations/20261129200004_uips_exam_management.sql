begin;

alter table uips.exams add column created_at timestamptz;
update uips.exams e set created_at=history.created_at
from (
  select entity_id,min(occurred_at) as created_at from uips.audit_log
  where action='create_exam' and entity_id is not null group by entity_id
) history where e.id=history.entity_id;
alter table uips.exams alter column created_at set default now();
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

create function public.uips_delete_draft(p_exam uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_state text;
begin
  if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
  then return jsonb_build_object('error','forbidden'); end if;
  select state into current_state from uips.exams where id=p_exam for update;
  if not found or current_state<>'draft' or exists(select from uips.exam_roster where exam_id=p_exam)
  then return jsonb_build_object('error','delete_draft_only'); end if;
  delete from uips.exam_sections where exam_id=p_exam;
  delete from uips.exams where id=p_exam;
  insert into uips.audit_log(actor_id,action,entity_id) values(auth.uid(),'delete_exam_draft',p_exam);
  return jsonb_build_object('ok',true);
end
$$;
revoke all on function public.uips_delete_draft(uuid) from public,anon,authenticated;
grant execute on function public.uips_delete_draft(uuid) to authenticated;

create or replace function public.uips_audio_state(p_attempt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('deletedAt',a.audio_deleted_at,
    'canDelete',s.role='administrator' and a.audio_deleted_at is null and a.object_path is not null,
    'eligible',s.role='administrator' and a.audio_deleted_at is null and policy.id is not null
      and now()>=e.closes_at + make_interval(days=>policy.keep_days))
  from uips.attempts a join uips.exam_roster r on r.id=a.roster_id
  join uips.exams e on e.id=r.exam_id join uips.staff s on s.user_id=auth.uid()
  left join uips.retention_policy policy on policy.id
  where a.id=p_attempt and a.submitted_at is not null and uips.allowed_attempt(a.id)
$$;

create function public.uips_request_recording_delete(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare recording uips.attempts;
begin
  if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
  then return jsonb_build_object('error','forbidden'); end if;
  select * into recording from uips.attempts where id=p_attempt and submitted_at is not null for update;
  if not found or recording.object_path is null then return jsonb_build_object('error','invalid'); end if;
  if recording.audio_deleted_at is not null then return jsonb_build_object('deleted',true); end if;
  insert into uips.audit_log(actor_id,action,entity_id,details)
  values(auth.uid(),'audio_deletion_requested',recording.id,'{"manual":true}');
  return jsonb_build_object('path',recording.object_path);
end
$$;
revoke all on function public.uips_request_recording_delete(uuid) from public,anon,authenticated;
grant execute on function public.uips_request_recording_delete(uuid) to authenticated;

insert into uips.academic_years(label)
select upcoming.label
from (values ('2027-2028'),('2028-2029')) upcoming(label)
where not exists(select from uips.academic_years y where translate(y.label,'/–','--')=upcoming.label)
on conflict(label) do nothing;

commit;
