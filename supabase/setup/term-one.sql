begin;
do $setup$
declare
  school_year uuid;
  section_ids uuid[];
  target uuid;
  school_subject text;
  result jsonb;
begin
  select id into strict school_year from uips.academic_years where label in ('2026-2027','2026–2027');
  select array_agg(s.id order by g.sort_order,s.label) into section_ids
  from uips.sections s join uips.grades g on g.id=s.grade_id
  where regexp_replace(lower(g.label),'[^a-z0-9]','','g') not in ('kg','kg1','kg2','kindergarten','kindergarten1','kindergarten2');
  perform set_config('request.jwt.claim.sub',(select user_id::text from uips.staff where role='administrator' and active order by user_id limit 1),true);
  foreach school_subject in array array['English','Arabic'] loop
    select id into target from uips.exams where academic_year_id=school_year and subject=school_subject and
      (term=1 or (term is null and state='draft' and title in ('Speaking Test Term One', school_subject || ' Speaking Test')));
    if target is null then
      result := public.uips_admin('create_exam',jsonb_build_object('yearId',school_year,'term',1,
        'title',school_subject || ' Speaking Test','subject',school_subject,'sections',section_ids,
        'maximumMark',5,'minimumSeconds',120,'maximumSeconds',240));
      if result ? 'error' then raise exception 'Term One setup failed: %',result->>'error'; end if;
    else
      update uips.exams set term=1 where id=target and state='draft' and term is null;
      if exists (select from uips.exams where id=target and state='draft') then
        insert into uips.exam_sections select target,unnest(section_ids) on conflict do nothing;
        delete from uips.exam_sections where exam_id=target and section_id <> all(section_ids);
      end if;
    end if;
  end loop;
end
$setup$;
commit;
