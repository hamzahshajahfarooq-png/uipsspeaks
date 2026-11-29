do $test$
declare
    administrator uuid := gen_random_uuid();
    teacher_a uuid := gen_random_uuid();
    teacher_b uuid := gen_random_uuid();
    y uuid;
    a uuid;
    b uuid;
    e uuid;
    arabic_exam uuid;
    arabic_roster uuid;
    arabic_attempt uuid;
    student_a uuid;
    student_b uuid;
    first_attempt uuid;
    official_count integer;
    started jsonb;
    done jsonb;
    outcome jsonb;
    code_a bytea := decode(repeat('aa',32),'hex');
    code_b bytea := decode(repeat('bb',32),'hex');
    session_a bytea := decode(repeat('cc',32),'hex');
    session_retake bytea := decode(repeat('dd',32),'hex');
    arabic_code bytea := decode(repeat('ee',32),'hex');
    arabic_session bytea := decode(repeat('ff',32),'hex');
begin
    insert into auth.users(id,email) values
        (administrator,'uips-fictional-admin@example.invalid'),
        (teacher_a,'uips-fictional-a@example.invalid'),
        (teacher_b,'uips-fictional-b@example.invalid');
    insert into uips.staff(user_id,full_name,school_email,role)
    values(administrator,'Fictional Administrator','uips-fictional-admin@example.invalid','administrator');
    perform set_config('request.jwt.claim.sub',administrator::text,true);
    y := (public.uips_admin('create_year','{"label":"Fictional UIPS Trial"}')->>'id')::uuid;
    select s.id into a from uips.sections s join uips.grades g on g.id=s.grade_id
    where g.label='Grade 1' and s.label='Section A';
    select s.id into b from uips.sections s join uips.grades g on g.id=s.grade_id
    where g.label='Grade 1' and s.label='Section B';
    perform public.uips_admin('import_teachers','[
        {"id":"FICTION-A","name":"Teacher A","email":"uips-fictional-a@example.invalid"},
        {"id":"FICTION-B","name":"Teacher B","email":"uips-fictional-b@example.invalid"}]');
    if not public.uips_link_teacher('FICTION-A',teacher_a) or not public.uips_link_teacher('FICTION-B',teacher_b)
    then raise exception 'Teacher link failed'; end if;
    perform public.uips_admin('assign',jsonb_build_object('teacherId','FICTION-A','yearId',y,'sectionId',a,'subject','English'));
    perform public.uips_admin('assign',jsonb_build_object('teacherId','FICTION-B','yearId',y,'sectionId',b,'subject','English'));
    perform public.uips_admin('import_students','[
        {"id":"FICTION-01","name":"Student A","year":"Fictional UIPS Trial","grade":"Grade 1","section":"Section A"},
        {"id":"FICTION-02","name":"Student B","year":"Fictional UIPS Trial","grade":"Grade 1","section":"Section B"}]');
    e := (public.uips_admin('create_exam',jsonb_build_object(
        'title','Fictional English Speaking Exam','yearId',y,'subject','English',
        'opensAt',now()-interval '1 hour','closesAt',now()+interval '1 hour',
        'minimumSeconds',120,'maximumSeconds',240,'maximumMark',20,'sections',jsonb_build_array(a,b)
    ))->>'id')::uuid;
    if public.uips_configure_rubric(e,'[{"label":"Clarity","max":10},{"label":"Fluency","max":10}]')->>'ok' is distinct from 'true'
    then raise exception 'Rubric configuration failed'; end if;
    perform public.uips_admin('schedule_exam',jsonb_build_object('id',e));
    select id into student_a from uips.exam_roster where exam_id=e and section_id=a;
    select id into student_b from uips.exam_roster where exam_id=e and section_id=b;
    if student_a is null or student_b is null then raise exception 'Expected both section rosters'; end if;
    if public.uips_section_exam_entry(e,a)->'students' is distinct from
       jsonb_build_array(jsonb_build_object('id',student_a,'name','Student A'))
       or public.uips_section_exam_entry(e,b)->'students' is distinct from
       jsonb_build_array(jsonb_build_object('id',student_b,'name','Student B'))
       or has_function_privilege('anon','public.uips_section_exam_entry(uuid,uuid)','EXECUTE')
    then raise exception 'Section entry returned the wrong roster or allowed anonymous access'; end if;
    perform public.uips_admin('issue_codes',jsonb_build_object('id',e,'codes',jsonb_build_array(
        jsonb_build_object('id',student_a,'hash',encode(code_a,'hex')),
        jsonb_build_object('id',student_b,'hash',encode(code_b,'hex')))));
    if public.uips_exam_info(e,b)->>'state' is distinct from 'open' or
       public.uips_check_code(code_a,'fictional',e,a)->>'name' is distinct from 'Student A' or
       public.uips_check_code(code_a,'fictional',e,b)->>'error' is distinct from 'invalid' or
       public.uips_check_code(session_a,'fictional',null,null)->>'error' is distinct from 'invalid'
    then raise exception 'Exam link or code validation failed'; end if;
    update uips.exam_roster set student_name='Previous spelling' where id=student_a;
    if public.uips_section_exam_entry(e,a)->'students'->0->>'name' is distinct from 'Student A'
       or public.uips_exam_results(e)->0->>'Name' is distinct from 'Student A'
    then raise exception 'The official name did not override the stored roster display name'; end if;

    if public.uips_start_section_attempt(student_b,e,a,session_a)->>'error' is distinct from 'invalid'
    then raise exception 'A section accepted a student from the wrong roster'; end if;
    started := public.uips_start_section_attempt(student_a,e,a,session_a);
    if started->>'path' is null or public.uips_start_section_attempt(student_a,e,a,session_a)->>'path' is distinct from started->>'path'
    then raise exception 'Recording start was not idempotent'; end if;
    update uips.attempts set started_at=now()-interval '130 seconds' where roster_id=student_a;
    if public.uips_finish_attempt(session_a,started->>'path',1600044,100000)->>'error' is distinct from 'recording'
    then raise exception 'Under-minimum recording accepted'; end if;
    done := public.uips_finish_attempt(session_a,started->>'path',2080044,130000);
    if done->>'submittedAt' is null or done->>'name' is distinct from 'Student A' or
       public.uips_finish_attempt(session_a,started->>'path',2080044,130000) is distinct from done
    then raise exception 'Finalization was not idempotent'; end if;
    select id into first_attempt from uips.attempts where roster_id=student_a and official;

    arabic_exam := (public.uips_admin('create_exam',jsonb_build_object(
        'title','Fictional Arabic Speaking Exam','yearId',y,'subject','Arabic','term',1,
        'opensAt',now()-interval '1 hour','closesAt',now()+interval '1 hour',
        'minimumSeconds',120,'maximumSeconds',240,'maximumMark',20,'sections',jsonb_build_array(a)
    ))->>'id')::uuid;
    perform public.uips_admin('schedule_exam',jsonb_build_object('id',arabic_exam));
    select id into strict arabic_roster from uips.exam_roster where exam_id=arabic_exam;
    perform public.uips_admin('issue_codes',jsonb_build_object('id',arabic_exam,'codes',jsonb_build_array(
        jsonb_build_object('id',arabic_roster,'hash',encode(arabic_code,'hex')))));
    started := public.uips_start_attempt(arabic_code,arabic_exam,a,arabic_session);
    update uips.attempts set started_at=now()-interval '130 seconds' where roster_id=arabic_roster;
    done := public.uips_finish_attempt(arabic_session,started->>'path',2080044,130000);
    if done->>'submittedAt' is null then raise exception 'Arabic recording fixture failed'; end if;
    select id into strict arabic_attempt from uips.attempts where roster_id=arabic_roster and official;

    perform set_config('request.jwt.claim.sub',teacher_a::text,true);
    if (select count(*) from public.uips_staff_exam_roster()) <> 1 or public.uips_attempt_detail(first_attempt) is null
    then raise exception 'Assigned teacher could not view the correct roster or audio metadata'; end if;
    if (select student_name from public.uips_staff_exam_roster() where roster_id=student_a) is distinct from 'Student A'
       or public.uips_attempt_detail(first_attempt)->>'student' is distinct from 'Student A'
       or public.uips_attempt_upload(session_a)->>'name' is distinct from 'Student A'
       or public.uips_exam_results(e)->>'error' is distinct from 'forbidden'
       or (select student_name from uips.exam_roster where id=student_a) is distinct from 'Previous spelling'
    then raise exception 'Official display names changed roster history or export permissions'; end if;
    if public.uips_attempt_detail(arabic_attempt) is not null
       or public.uips_save_rubric_mark(arabic_attempt,10,'',true,'[]')->>'error' is distinct from 'forbidden'
    then raise exception 'English assignment exposed Arabic audio or marking for the same section'; end if;
    outcome := public.uips_save_rubric_mark(first_attempt,null,'Fictional draft',false,'[8,8]');
    if outcome->>'mark' is null or outcome->>'finalizedAt' is not null then raise exception 'Draft failed'; end if;
    if public.uips_save_rubric_mark(first_attempt,null,'Fictional final',true,'[9,8]')->>'finalizedAt' is null
    then raise exception 'Mark finalization failed'; end if;
    outcome:=public.uips_section_results(e,a);
    if jsonb_array_length(outcome)<>1 or outcome->0->>'Name' is distinct from 'Student A'
       or (outcome->0->>'Mark')::numeric is distinct from 17::numeric
       or public.uips_section_results(e,b)->>'error' is distinct from 'forbidden'
       or public.uips_section_results(arabic_exam,a)->>'error' is distinct from 'forbidden'
    then raise exception 'Class export scope or finalized mark failed'; end if;
    if public.uips_open_retake(first_attempt)->>'error' is distinct from 'forbidden'
    then raise exception 'Teacher retake should be disabled'; end if;

    perform set_config('request.jwt.claim.sub',teacher_b::text,true);
    if (select count(*) from public.uips_staff_exam_roster()) <> 1
       or public.uips_attempt_detail(first_attempt) is not null
       or public.uips_save_rubric_mark(first_attempt,null,'',true,'[10,10]')->>'error' is distinct from 'forbidden'
       or public.uips_admin('catalog')->>'error' is distinct from 'forbidden'
    then raise exception 'Unassigned teacher obtained prohibited access'; end if;

    perform set_config('request.jwt.claim.sub',administrator::text,true);
    if public.uips_open_retake(first_attempt)->>'opened' is distinct from 'true'
    then raise exception 'Admin retake failed'; end if;
    started := public.uips_start_attempt(code_a,e,a,session_retake);
    update uips.attempts set started_at=now()-interval '130 seconds' where roster_id=student_a and not official;
    if public.uips_finish_attempt(session_retake,started->>'path',2080044,130000)->>'submittedAt' is null
    then raise exception 'Retake finalization failed'; end if;
    select count(*) into official_count from uips.attempts where roster_id=student_a and official;
    if official_count <> 1 or not exists (
        select from uips.marks where attempt_id=first_attempt and mark=17 and finalized_at is not null
    ) then raise exception 'Retake overwrote an existing mark'; end if;
    if public.uips_open_retake((select id from uips.attempts where roster_id=student_a and official))->>'opened'
       is distinct from 'true'
    then raise exception 'Open exam could not accept another retake'; end if;
    perform public.uips_admin('close_exam',jsonb_build_object('id',e));
    if public.uips_section_exam_entry(e,a)->'students' is distinct from '[]'::jsonb
       or public.uips_start_section_attempt(student_b,e,b,session_a)->>'error' is distinct from 'closed'
    then raise exception 'A closed section listed students or allowed a new attempt'; end if;
    if public.uips_open_retake((select id from uips.attempts where roster_id=student_a and official))->>'error'
       is distinct from 'retake_closed'
    then raise exception 'Closed exam accepted a new retake'; end if;
    if exists (select from jsonb_array_elements(public.uips_staff_roster()) item
             where item->>'roster_id'=student_a::text and item->>'retake_open'='true')
    then raise exception 'Closed exam still displays the pending retake as open'; end if;
    if public.uips_start_attempt(code_b,e,b,session_a)->>'error' is distinct from 'closed'
       or public.uips_attempt_detail(first_attempt) is null
       or jsonb_array_length(public.uips_admin('export',jsonb_build_object('id',e))) <> 2
    then raise exception 'Archive or close failed'; end if;
    if has_function_privilege('authenticated','public.uips_retention(text,jsonb)','EXECUTE')
       or to_regprocedure('public.uips_request_recording_delete(uuid)') is not null
       or public.uips_audio_state(first_attempt)->>'deletedAt' is not null
       or not exists(select from uips.marks where attempt_id=first_attempt and mark=17)
    then raise exception 'Recording protection or historical mark check failed'; end if;

    perform set_config('request.jwt.claim.sub',teacher_b::text,true);
    if public.uips_remove_teacher_assignment('FICTION-A',y,a,'English')->>'error' is distinct from 'forbidden'
    then raise exception 'Teacher could remove an assignment'; end if;
    perform set_config('request.jwt.claim.sub',administrator::text,true);
    if public.uips_remove_teacher_assignment('FICTION-A',y,a,'English')->>'ok' is distinct from 'true'
    then raise exception 'Administrator could not remove an assignment'; end if;
    perform set_config('request.jwt.claim.sub',teacher_a::text,true);
    if exists (select from public.uips_staff_exam_roster()) or public.uips_attempt_detail(first_attempt) is not null
    then raise exception 'Removed assignment still grants archived access'; end if;
    if public.uips_exam_lifecycle('remove_exam',e)->>'error' is distinct from 'forbidden'
    then raise exception 'Teacher could remove an exam'; end if;

    perform set_config('request.jwt.claim.sub',administrator::text,true);
    if public.uips_exam_lifecycle('update_exam_window',e,jsonb_build_object('opensAt',now()+interval '1 hour',
       'closesAt',now()+interval '2 hours','reopen',true))->>'ok' is distinct from 'true'
    then raise exception 'Editing the exam window failed'; end if;
    outcome:=public.uips_exam_lifecycle('remove_exam',e);
    if outcome->>'ok' is distinct from 'true'
       or not exists(select from uips.exams where id=e and removed_at is not null and state='closed')
       or jsonb_array_length(public.uips_section_results(e,a))<>1
       or not exists(select from uips.marks where attempt_id=first_attempt and mark=17)
    then raise exception 'Removing an exam did not preserve submitted history'; end if;
    outcome:=public.uips_exam_lifecycle('restore_exam',e);
    if outcome->>'ok' is distinct from 'true'
       or not exists(select from uips.exams where id=e and removed_at is null and state='closed')
    then raise exception 'Restoring the exam did not return it as closed'; end if;
end
$test$;
