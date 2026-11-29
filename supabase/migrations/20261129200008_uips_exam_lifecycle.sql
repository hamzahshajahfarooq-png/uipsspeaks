begin;

alter table uips.exams add column removed_at timestamptz;
drop index uips.exams_year_term_subject;
create unique index exams_year_term_subject on uips.exams(academic_year_id,term,subject)
where term is not null and removed_at is null;

create or replace function public.uips_admin(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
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
  if p_action='catalog' then
    result:=public.uips_admin_previous(p_action,p_data);
    return jsonb_set(result,'{exams}',(
      with totals as (
        select r.exam_id,count(*) as submitted
        from uips.attempts a join uips.exam_roster r on r.id=a.roster_id
        where a.official and a.submitted_at is not null group by r.exam_id
      )
      select coalesce(jsonb_agg(v.exam||jsonb_build_object('submitted_count',coalesce(t.submitted,0)) order by v.position),'[]')
      from jsonb_array_elements(result->'exams') with ordinality v(exam,position)
      left join totals t on t.exam_id=(v.exam->>'id')::uuid
    ));
  elsif p_action in ('create_year','update_year') then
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
      on conflict (academic_year_id,term,subject) where term is not null and removed_at is null do nothing returning id into target;
      if not found then return jsonb_build_object('error','exam_exists'); end if;
    else
      select * into exam from uips.exams where id::text=p_data->>'id' and state='draft' and removed_at is null for update;
      if not found then return jsonb_build_object('error','exam_not_draft'); end if;
      target := exam.id;
      if exists(select from uips.exams where academic_year_id::text=p_data->>'yearId' and term=term_number and subject=p_data->>'subject' and id<>target and removed_at is null) then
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
    select * into exam from uips.exams where id::text=p_data->>'id' and state='draft' and removed_at is null for update;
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
  select e.id,e.title,e.subject,e.term,e.state,e.opens_at,e.closes_at,e.created_at,e.removed_at,e.academic_year_id,y.label as year_label,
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

create or replace function public.uips_exam_section_links(p_exam uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
    if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
    then return jsonb_build_object('error','forbidden'); end if;
    return (select coalesce(jsonb_agg(es.section_id),'[]'::jsonb) from uips.exam_sections es
        join uips.exams e on e.id=es.exam_id where es.exam_id=p_exam and e.state in ('draft','scheduled') and e.removed_at is null);
end
$$;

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
             from uips.exam_roster r where r.exam_id=e.id and r.section_id=s.id)
          else '[]'::jsonb end
    )
    from uips.exams e join uips.exam_sections es on es.exam_id=e.id
    join uips.sections s on s.id=es.section_id join uips.grades g on g.id=s.grade_id
    where e.id=p_exam and s.id=p_section
$$;

create function public.uips_exam_lifecycle(p_action text,p_exam uuid,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  exam uips.exams;
  opens timestamptz;
  closes timestamptz;
  reopen boolean;
begin
  if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
  then return jsonb_build_object('error','forbidden'); end if;
  select * into exam from uips.exams where id=p_exam for update;
  if not found then return jsonb_build_object('error','invalid'); end if;

  if p_action='remove_exam' then
    if exam.removed_at is not null then return jsonb_build_object('ok',true); end if;
    update uips.exams set removed_at=now(),state=case when state='scheduled' then 'closed' else state end
    where id=p_exam;
  elsif p_action='restore_exam' then
    if exam.removed_at is null then return jsonb_build_object('ok',true); end if;
    begin
      update uips.exams set removed_at=null where id=p_exam;
    exception when unique_violation then
      return jsonb_build_object('error','exam_exists');
    end;
  elsif p_action='update_exam_window' then
    if exam.removed_at is not null then return jsonb_build_object('error','exam_removed'); end if;
    begin
      opens := (p_data->>'opensAt')::timestamptz;
      closes := (p_data->>'closesAt')::timestamptz;
    exception when data_exception then
      return jsonb_build_object('error','exam_dates');
    end;
    reopen:=p_data->'reopen'='true'::jsonb;
    if opens is null or closes is null or not isfinite(opens) or not isfinite(closes) or closes<=opens
       or (reopen and (exam.state<>'closed' or closes<=now()))
    then return jsonb_build_object('error','exam_dates'); end if;
    update uips.exams set opens_at=opens,closes_at=closes,
      state=case when reopen then 'scheduled' else exam.state end where id=p_exam;
  else
    return jsonb_build_object('error','invalid');
  end if;

  insert into uips.audit_log(actor_id,action,entity_id) values(auth.uid(),p_action,p_exam);
  return jsonb_build_object('ok',true);
end
$$;
revoke all on function public.uips_exam_lifecycle(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.uips_exam_lifecycle(text,uuid,jsonb) to authenticated;

commit;
