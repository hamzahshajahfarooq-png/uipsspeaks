begin;

create function public.uips_admin(p_action text, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    result jsonb;
    row_data jsonb;
    e uips.exams;
    year_id uuid;
    section_id uuid;
    student_pk uuid;
    roster_ids uuid[];
begin
    if not exists (
        select from uips.staff where user_id = auth.uid() and active and role = 'administrator'
    ) then return jsonb_build_object('error','forbidden'); end if;
    case p_action
    when 'catalog' then
        return jsonb_build_object(
          'years',(select coalesce(jsonb_agg(y order by y.label desc),'[]') from uips.academic_years y),
          'sections',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'grade',g.label,'section',s.label)
             order by g.sort_order,s.label),'[]') from uips.sections s join uips.grades g on g.id = s.grade_id),
          'teachers',(select coalesce(jsonb_agg(jsonb_build_object('id',t.teacher_id,'name',t.full_name,
             'email',t.school_email,'linked',s.user_id is not null) order by t.full_name),'[]')
             from uips.teacher_roster t left join uips.staff s on s.teacher_id = t.teacher_id),
          'exams',(select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('sections',
             (select coalesce(jsonb_agg(s.section_id),'[]') from uips.exam_sections s where s.exam_id=x.id))
             order by x.opens_at desc),'[]') from uips.exams x),
          'assignments',(select coalesce(jsonb_agg(a),'[]') from uips.teacher_assignments a),
          'students',(select coalesce(jsonb_agg(jsonb_build_object('number',s.student_id,'name',s.full_name,
             'year',en.academic_year_id,'section',en.section_id) order by s.full_name),'[]')
             from uips.enrollments en join uips.students s on s.id=en.student_id)
        );
    when 'create_year' then
        insert into uips.academic_years(label,starts_on,ends_on)
        values (btrim(p_data->>'label'),nullif(p_data->>'startsOn','')::date,nullif(p_data->>'endsOn','')::date)
        returning id into year_id;
        result := jsonb_build_object('id',year_id);
    when 'add_section' then
        insert into uips.grades(label,sort_order) values(btrim(p_data->>'grade'),(p_data->>'sortOrder')::integer)
        on conflict(label) do nothing;
        insert into uips.sections(grade_id,label)
        select id,btrim(p_data->>'section') from uips.grades where label=btrim(p_data->>'grade')
        on conflict(grade_id,label) do nothing;
    when 'assign' then
        insert into uips.teacher_assignments(teacher_id,academic_year_id,section_id,subject)
        values (p_data->>'teacherId',(p_data->>'yearId')::uuid,(p_data->>'sectionId')::uuid,p_data->>'subject')
        on conflict do nothing;
    when 'import_teachers' then
        if jsonb_array_length(p_data) not between 1 and 1000 then return jsonb_build_object('error','invalid'); end if;
        for row_data in select value from jsonb_array_elements(p_data)
        loop
            insert into uips.teacher_roster(teacher_id,full_name,school_email)
            values (btrim(row_data->>'id'),btrim(row_data->>'name'),lower(btrim(row_data->>'email')))
            on conflict(teacher_id) do update set full_name=excluded.full_name,school_email=excluded.school_email;
        end loop;
    when 'import_students' then
        if jsonb_array_length(p_data) not between 1 and 1000 then return jsonb_build_object('error','invalid'); end if;
        for row_data in select value from jsonb_array_elements(p_data)
        loop
            select y.id into strict year_id from uips.academic_years y where y.label = row_data->>'year';
            select s.id into strict section_id from uips.sections s join uips.grades g on g.id=s.grade_id
            where g.label = row_data->>'grade' and s.label = row_data->>'section';
            insert into uips.students (student_id,full_name)
            values (btrim(row_data->>'id'),btrim(row_data->>'name'))
            on conflict (student_id) do update set full_name=excluded.full_name returning id into student_pk;
            insert into uips.enrollments (academic_year_id,student_id,section_id)
            values (year_id,student_pk,section_id)
            on conflict on constraint enrollments_pkey do update set section_id = excluded.section_id;
        end loop;
    when 'create_exam' then
        if jsonb_array_length(p_data->'sections') < 1
            or (p_data->>'maximumSeconds')::integer > 360 then return jsonb_build_object('error','invalid'); end if;
        insert into uips.exams(academic_year_id,title,subject,instructions,prompt,opens_at,closes_at,
                              min_seconds,max_seconds,max_mark,max_bytes,teacher_retakes)
        values ((p_data->>'yearId')::uuid,btrim(p_data->>'title'),p_data->>'subject',
          coalesce(p_data->>'instructions',''),coalesce(p_data->>'prompt',''),(p_data->>'opensAt')::timestamptz,
          (p_data->>'closesAt')::timestamptz,(p_data->>'minimumSeconds')::integer,
          (p_data->>'maximumSeconds')::integer,(p_data->>'maximumMark')::numeric,
          (p_data->>'maximumSeconds')::integer * 16000 + 44,coalesce((p_data->>'teacherRetakes')::boolean,false))
        returning * into e;
        insert into uips.exam_sections (exam_id,section_id)
        select e.id,value::uuid from jsonb_array_elements_text(p_data->'sections');
        result := jsonb_build_object('id',e.id);
    when 'schedule_exam' then
        select x.* into e from uips.exams x where x.id=(p_data->>'id')::uuid and x.state='draft' for update;
        if not found or e.closes_at <= now() then return jsonb_build_object('error','invalid'); end if;
        insert into uips.exam_roster(exam_id,section_id,student_id,student_number,student_name,grade_label,section_label)
        select e.id,s.id,t.id,t.student_id,t.full_name,g.label,s.label
        from uips.exam_sections es join uips.sections s on s.id=es.section_id
        join uips.grades g on g.id=s.grade_id
        join uips.enrollments en on en.section_id=s.id and en.academic_year_id=e.academic_year_id
        join uips.students t on t.id=en.student_id where es.exam_id=e.id;
        update uips.exams set state='scheduled' where id=e.id;
    when 'close_exam' then
        update uips.exams set state='closed' where id=(p_data->>'id')::uuid and state='scheduled';
        if not found then return jsonb_build_object('error','invalid'); end if;
    when 'code_targets' then
        return (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.student_name,'number',r.student_number,
            'grade',r.grade_label,'section',r.section_label) order by r.grade_label,r.section_label,r.student_name),'[]')
            from uips.exam_roster r join uips.exams x on x.id=r.exam_id
            where r.exam_id=(p_data->>'id')::uuid and x.state='scheduled' and now() < x.closes_at);
    when 'issue_codes' then
        select array_agg((value->>'id')::uuid) into roster_ids from jsonb_array_elements(p_data->'codes');
        select x.* into e from uips.exams x where x.id=(p_data->>'id')::uuid and x.state='scheduled'
            and now() < x.closes_at for update;
        if not found or roster_ids is null or exists (
            select from unnest(roster_ids) as ids(id) where not exists
            (select from uips.exam_roster r where r.exam_id=e.id and r.id=ids.id)
        ) then return jsonb_build_object('error','invalid'); end if;
        update uips.access_codes set revoked_at = now()
        where roster_id=any(roster_ids) and revoked_at is null;
        insert into uips.access_codes(code_hash,roster_id,expires_at)
        select decode(value->>'hash','hex'),(value->>'id')::uuid,e.closes_at from jsonb_array_elements(p_data->'codes');
    when 'export' then
        return (select coalesce(jsonb_agg(jsonb_build_object(
             'Student ID',r.student_number,'Name',r.student_name,'Grade',r.grade_label,'Section',r.section_label,
             'Exam',x.title,'Subject',x.subject,'Submission status',case when a.id is null then 'Missing'
              when m.finalized_at is not null then 'Marked' when m.attempt_id is not null then 'Draft Mark' else 'Submitted' end,
             'Submission time',a.submitted_at,'Duration (seconds)',a.duration_ms / 1000.0,
             'Mark',m.mark,'Maximum mark',x.max_mark,'Marking teacher',s.full_name)
             order by r.grade_label,r.section_label,r.student_name),'[]')
             from uips.exam_roster r join uips.exams x on x.id=r.exam_id
             left join uips.attempts a on a.roster_id=r.id and a.official
             left join uips.marks m on m.attempt_id=a.id left join uips.staff s on s.user_id=m.marker_id
             where x.id=(p_data->>'id')::uuid);
    else return jsonb_build_object('error','invalid');
    end case;
    insert into uips.audit_log(actor_id,action,entity_id)
    values(auth.uid(),p_action,coalesce((result->>'id')::uuid, case
        when p_action in ('schedule_exam','close_exam','issue_codes') then (p_data->>'id')::uuid end));
    return coalesce(result,jsonb_build_object('ok',true));
end
$$;

revoke all on function public.uips_admin(text,jsonb) from public, anon, authenticated;
grant execute on function public.uips_admin(text,jsonb) to authenticated;

commit;
