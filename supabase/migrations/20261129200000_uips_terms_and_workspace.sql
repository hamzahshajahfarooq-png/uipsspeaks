begin;
alter table uips.exams alter column opens_at drop not null, alter column closes_at drop not null;
alter table uips.exams add constraint exam_window_required
check (state = 'draft' or (opens_at is not null and closes_at is not null));
alter table uips.exams add column term smallint check (term between 1 and 3);

create unique index exams_year_term_subject on uips.exams(academic_year_id,term,subject) where term is not null;

alter function public.uips_admin(text,jsonb) rename to uips_admin_previous;
revoke all on function public.uips_admin_previous(text,jsonb) from public, anon, authenticated;

create function public.uips_admin(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  exam uips.exams;
  sections uuid[];
  starts date;
  ends date;
  opens timestamptz;
  closes timestamptz;
  min_length integer;
  max_length integer;
  mark numeric;
  term_number smallint;
  roster_count integer;
begin
  if not exists (select from uips.staff where user_id=auth.uid() and active and role='administrator')
  then return jsonb_build_object('error','forbidden'); end if;
  if p_action in ('create_year','update_year') then
    begin
      starts := nullif(p_data->>'startsOn','')::date;
      ends := nullif(p_data->>'endsOn','')::date;
    exception when data_exception then return jsonb_build_object('error','year_dates');
    end;
    if ends < starts then return jsonb_build_object('error','year_dates'); end if;
    if p_action='update_year' then
      update uips.academic_years set starts_on=starts,ends_on=ends where id=(p_data->>'id')::uuid returning id into target;
      if not found then return jsonb_build_object('error','exam_year'); end if;
    else
      if nullif(btrim(p_data->>'label'),'') is null then return jsonb_build_object('error','year_label'); end if;
      insert into uips.academic_years(label,starts_on,ends_on) values(btrim(p_data->>'label'),starts,ends)
      on conflict(label) do nothing returning id into target;
      if not found then return jsonb_build_object('error','year_exists'); end if;
    end if;
  elsif p_action in ('create_exam','update_exam') then
    begin
      opens := nullif(p_data->>'opensAt','')::timestamptz;
      closes := nullif(p_data->>'closesAt','')::timestamptz;
    exception when data_exception then return jsonb_build_object('error','exam_dates');
    end;
    if closes <= opens then return jsonb_build_object('error','exam_dates'); end if;
    begin
      min_length := (p_data->>'minimumSeconds')::integer;
      max_length := (p_data->>'maximumSeconds')::integer;
    exception when data_exception then return jsonb_build_object('error','exam_duration');
    end;
    if min_length is null or max_length is null or min_length<1 or max_length<min_length or max_length>360 then
      return jsonb_build_object('error','exam_duration');
    end if;
    if not exists(select from uips.academic_years where id::text=p_data->>'yearId') then
      return jsonb_build_object('error','exam_year');
    end if;
    if jsonb_typeof(p_data->'sections') is distinct from 'array' then return jsonb_build_object('error','exam_sections'); end if;
    select array_agg(distinct s.id) into sections from jsonb_array_elements_text(p_data->'sections') v(id)
      join uips.sections s on s.id::text=v.id join uips.grades g on g.id=s.grade_id
      where regexp_replace(lower(g.label),'[^a-z0-9]','','g') not in ('kg','kg1','kg2','kindergarten','kindergarten1','kindergarten2');
    if coalesce(cardinality(sections),0) <> jsonb_array_length(p_data->'sections') or sections is null then
      return jsonb_build_object('error','exam_sections');
    end if;
    begin
      term_number := nullif(p_data->>'term','')::smallint;
      mark := (p_data->>'maximumMark')::numeric;
    exception when data_exception then return jsonb_build_object('error','exam_fields');
    end;
    if nullif(btrim(p_data->>'title'),'') is null or coalesce(p_data->>'subject','') not in ('English','Arabic')
      or mark is null or mark<0.01 or mark>999999.99 or term_number not between 1 and 3
    then return jsonb_build_object('error','exam_fields'); end if;
    if p_action='create_exam' then
      insert into uips.exams(academic_year_id,title,term,subject,min_seconds,max_seconds,max_mark,max_bytes)
      values((p_data->>'yearId')::uuid,btrim(p_data->>'title'),term_number,p_data->>'subject',min_length,max_length,mark,max_length*16000+44)
      on conflict (academic_year_id,term,subject) where term is not null do nothing returning id into target;
      if not found then return jsonb_build_object('error','exam_exists'); end if;
    else
      select * into exam from uips.exams where id::text=p_data->>'id' and state='draft' for update;
      if not found then return jsonb_build_object('error','exam_not_draft'); end if;
      target := exam.id;
      if exists(select from uips.exams where academic_year_id::text=p_data->>'yearId' and term=term_number and subject=p_data->>'subject' and id<>target) then
        return jsonb_build_object('error','exam_exists');
      end if;
    end if;
    update uips.exams set academic_year_id=(p_data->>'yearId')::uuid,title=btrim(p_data->>'title'),subject=p_data->>'subject',
      term=term_number,instructions=coalesce(p_data->>'instructions',''),prompt=coalesce(p_data->>'prompt',''),
      opens_at=opens,closes_at=closes,min_seconds=min_length,max_seconds=max_length,max_mark=mark,max_bytes=max_length*16000+44,
      teacher_retakes=coalesce((p_data->>'teacherRetakes')::boolean,false)
      where id=target;
    delete from uips.exam_sections where exam_id=target;
    insert into uips.exam_sections(exam_id,section_id) select target,unnest(sections);
  elsif p_action='schedule_exam' then
    select * into exam from uips.exams where id::text=p_data->>'id' and state='draft' for update;
    if not found then return jsonb_build_object('error','exam_not_draft'); end if;
    if exam.opens_at is null or exam.closes_at is null or exam.closes_at<=now() then
      return jsonb_build_object('error','schedule_dates');
    end if;
    insert into uips.exam_roster(exam_id,section_id,student_id,student_number,student_name,grade_label,section_label)
    select exam.id,s.id,t.id,t.student_id,t.full_name,g.label,s.label
    from uips.exam_sections es join uips.sections s on s.id=es.section_id join uips.grades g on g.id=s.grade_id
    join uips.enrollments en on en.section_id=s.id and en.academic_year_id=exam.academic_year_id
    join uips.students t on t.id=en.student_id where es.exam_id=exam.id;
    get diagnostics roster_count = row_count;
    if roster_count=0 then return jsonb_build_object('error','exam_no_students'); end if;
    target:=exam.id;
    update uips.exams set state='scheduled' where id=target;
  else
    return public.uips_admin_previous(p_action,p_data);
  end if;
  insert into uips.audit_log(actor_id,action,entity_id) values(auth.uid(),p_action,target);
  return jsonb_build_object('id',target,'rosterCount',roster_count);
end
$$;
revoke all on function public.uips_admin(text,jsonb) from public,anon,authenticated;
grant execute on function public.uips_admin(text,jsonb) to authenticated;

create function public.uips_workspace_catalog()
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
  select e.id,e.title,e.subject,e.term,e.state,e.opens_at,e.closes_at,e.academic_year_id,y.label as year_label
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
revoke all on function public.uips_workspace_catalog() from public,anon,authenticated;
grant execute on function public.uips_workspace_catalog() to authenticated;

create or replace function public.uips_staff_roster()
returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object(
  'window_status',case when e.state='closed' or now()>=e.closes_at then 'Closed' when now()<e.opens_at then 'Upcoming' else 'Open' end,
  'term',e.term,'retake_open',r.retake_open and e.state='scheduled' and now()>=e.opens_at and now()<e.closes_at,
  'marking_teacher',marker.full_name,'marking_teacher_id',marker.teacher_id
) order by r.year_label desc,r.exam_title,r.grade_label,r.section_label,r.student_name),'[]')
from public.uips_staff_exam_roster() r join uips.exams e on e.id=r.exam_id
left join uips.marks m on m.attempt_id=r.official_attempt_id left join uips.staff marker on marker.user_id=m.marker_id
$$;
commit;
