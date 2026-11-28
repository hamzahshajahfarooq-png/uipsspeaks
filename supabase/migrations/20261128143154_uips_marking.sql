begin;

create function uips.allowed_attempt(p_attempt uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from uips.staff s join uips.attempts a on a.id = p_attempt
        join uips.exam_roster r on r.id = a.roster_id join uips.exams e on e.id = r.exam_id
        where s.user_id = auth.uid() and s.active and (
            s.role = 'administrator' or (e.state <> 'draft' and exists (
                select from uips.teacher_assignments t
                where t.teacher_id = s.teacher_id and t.academic_year_id = e.academic_year_id
                  and t.section_id = r.section_id and t.subject = e.subject
            ))
        )
    )
$$;

create function public.uips_attempt_detail(p_attempt uuid)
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
    from uips.attempts a join uips.exam_roster r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id
    join uips.staff viewer on viewer.user_id = auth.uid()
    left join uips.marks m on m.attempt_id = a.id
    left join uips.staff marker on marker.user_id = m.marker_id
    where a.id = p_attempt and a.submitted_at is not null and uips.allowed_attempt(a.id)
$$;

create function public.uips_save_mark(p_attempt uuid,p_mark numeric,p_feedback text,p_final boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    maximum numeric;
    old_mark uips.marks;
    new_mark uips.marks;
begin
    if not uips.allowed_attempt(p_attempt) then return jsonb_build_object('error','forbidden'); end if;
    select e.max_mark into maximum
    from uips.attempts a join uips.exam_roster r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id
    where a.id = p_attempt and a.submitted_at is not null for update of a;
    if not found or not uips.allowed_attempt(p_attempt) then return jsonb_build_object('error','forbidden'); end if;
    if p_mark is null or p_mark < 0 or p_mark > maximum or length(p_feedback) > 5000 then
        return jsonb_build_object('error','invalid');
    end if;
    select * into old_mark from uips.marks where attempt_id = p_attempt;
    if old_mark.finalized_at is not null and (not p_final or not exists (
        select from uips.staff where user_id = auth.uid() and active and role = 'administrator'
    )) then return jsonb_build_object('error','finalized'); end if;
    insert into uips.marks (attempt_id,marker_id,mark,maximum,feedback,updated_at,finalized_at)
    values (p_attempt,auth.uid(),p_mark,maximum,coalesce(p_feedback,''),now(),case when p_final then now() end)
    on conflict (attempt_id) do update set marker_id = excluded.marker_id, mark = excluded.mark,
        feedback = excluded.feedback, updated_at = excluded.updated_at, finalized_at = excluded.finalized_at
    returning * into new_mark;
    insert into uips.audit_log(actor_id,action,entity_id,details)
    values (auth.uid(),'mark_saved',p_attempt,jsonb_build_object('before',to_jsonb(old_mark),'after',to_jsonb(new_mark)));
    return jsonb_build_object('mark',new_mark.mark,'finalizedAt',new_mark.finalized_at);
end
$$;

create function public.uips_open_retake(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    roster uuid;
    retake uuid;
begin
    if not uips.allowed_attempt(p_attempt) then return jsonb_build_object('error','forbidden'); end if;
    select r.id into roster
    from uips.attempts a join uips.exam_roster r on r.id = a.roster_id
    join uips.exams e on e.id = r.exam_id join uips.staff s on s.user_id = auth.uid()
    where a.id = p_attempt and a.official and s.active
      and (s.role = 'administrator' or e.teacher_retakes)
    for update of r;
    if not found then return jsonb_build_object('error','forbidden'); end if;
    insert into uips.attempts(roster_id,attempt_number)
    select roster, max(attempt_number) + 1 from uips.attempts where roster_id = roster
    on conflict (roster_id) where submitted_at is null do nothing
    returning id into retake;
    if retake is not null then
        insert into uips.audit_log(actor_id,action,entity_id) values (auth.uid(),'retake_opened',retake);
    end if;
    return jsonb_build_object('opened',true);
end
$$;

revoke all on function uips.allowed_attempt(uuid) from public, anon, authenticated;
revoke all on function public.uips_attempt_detail(uuid) from public, anon, authenticated;
revoke all on function public.uips_save_mark(uuid,numeric,text,boolean) from public, anon, authenticated;
revoke all on function public.uips_open_retake(uuid) from public, anon, authenticated;
grant execute on function public.uips_attempt_detail(uuid) to authenticated;
grant execute on function public.uips_save_mark(uuid,numeric,text,boolean) to authenticated;
grant execute on function public.uips_open_retake(uuid) to authenticated;

commit;
