begin;

alter table uips.exams add column rubric jsonb not null default '[]'
    check (jsonb_typeof(rubric) = 'array');

create function public.uips_configure_rubric(p_exam uuid,p_rubric jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    max_mark numeric;
    total numeric;
begin
    if not exists (select from uips.staff where active and role='administrator' and user_id=auth.uid())
    then return jsonb_build_object('error','forbidden'); end if;
    select e.max_mark into max_mark from uips.exams e where id=p_exam and state='draft' for update;
    if not found or jsonb_typeof(p_rubric) <> 'array' or jsonb_array_length(p_rubric) > 20 then
        return jsonb_build_object('error','invalid');
    end if;
    if exists (select from jsonb_array_elements(p_rubric) c
        where jsonb_typeof(c->'max') is distinct from 'number'
            or coalesce(length(btrim(c->>'label')),0) not between 1 and 100
            or (c->>'max')::numeric <= 0) then return jsonb_build_object('error','invalid'); end if;
    select sum((c->>'max')::numeric) into total from jsonb_array_elements(p_rubric) c;
    if total is not null and total <> max_mark then return jsonb_build_object('error','invalid'); end if;
    update uips.exams set rubric=p_rubric where id=p_exam;
    insert into uips.audit_log(actor_id,action,entity_id) values(auth.uid(),'rubric_configured',p_exam);
    return jsonb_build_object('ok',true);
end
$$;

create function public.uips_attempt_rubric(p_attempt uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object('criteria',e.rubric,'scores',m.rubric_scores)
    from uips.attempts a join uips.exam_roster r on r.id=a.roster_id
    join uips.exams e on e.id=r.exam_id left join uips.marks m on m.attempt_id=a.id
    where a.id=p_attempt and uips.allowed_attempt(a.id)
$$;

create function public.uips_save_rubric_mark(
    p_attempt uuid,p_mark numeric,p_feedback text,p_final boolean,p_scores jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    criteria jsonb;
    before_scores jsonb;
    result jsonb;
    total numeric;
begin
    if not uips.allowed_attempt(p_attempt) then return jsonb_build_object('error','forbidden'); end if;
    select e.rubric into criteria from uips.attempts a join uips.exam_roster r on r.id=a.roster_id
        join uips.exams e on e.id=r.exam_id where a.id=p_attempt for update of a;
    if jsonb_array_length(criteria) > 0 then
        if p_scores is null or jsonb_typeof(p_scores) <> 'array'
           or jsonb_array_length(criteria) <> jsonb_array_length(p_scores) then
            return jsonb_build_object('error','invalid');
        end if;
        if exists (
            select from jsonb_array_elements(p_scores) with ordinality as score(value, position)
            join jsonb_array_elements(criteria) with ordinality as criterion(value, position) using (position)
            where jsonb_typeof(score.value) is distinct from 'number'
                or (score.value #>> '{}')::numeric not between 0 and (criterion.value->>'max')::numeric
        ) then return jsonb_build_object('error','invalid'); end if;
        select sum((value #>> '{}')::numeric) into total from jsonb_array_elements(p_scores);
    else
        total := p_mark;
        p_scores := null;
    end if;
    select rubric_scores into before_scores from uips.marks where attempt_id=p_attempt;
    result := public.uips_save_mark(p_attempt,total,p_feedback,p_final);
    if result->>'error' is null and jsonb_array_length(criteria) > 0 then
        update uips.marks set rubric_scores=p_scores where attempt_id=p_attempt;
        insert into uips.audit_log(actor_id,action,entity_id,details)
        values(auth.uid(),'rubric_saved',p_attempt,jsonb_build_object('before',before_scores,'after',p_scores));
    end if;
    return result;
end
$$;

revoke execute on function public.uips_save_mark(uuid,numeric,text,boolean) from authenticated;
revoke all on function public.uips_configure_rubric(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.uips_attempt_rubric(uuid) from public,anon,authenticated;
revoke all on function public.uips_save_rubric_mark(uuid,numeric,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.uips_configure_rubric(uuid,jsonb) to authenticated;
grant execute on function public.uips_attempt_rubric(uuid) to authenticated;
grant execute on function public.uips_save_rubric_mark(uuid,numeric,text,boolean,jsonb) to authenticated;

commit;
