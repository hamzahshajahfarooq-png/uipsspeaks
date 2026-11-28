begin;

create function public.uips_link_teacher(p_teacher text, p_user uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
    t uips.teacher_roster;
begin
    select * into t from uips.teacher_roster where teacher_id = p_teacher for update;
    if not found or not exists (
        select from auth.users where id = p_user and lower(email) = t.school_email
    ) then return false; end if;
    insert into uips.staff(user_id,teacher_id,full_name,school_email,role)
    values (p_user,t.teacher_id,t.full_name,t.school_email,'teacher')
    on conflict (user_id) do nothing;
    return exists (select from uips.staff where user_id=p_user and teacher_id=p_teacher);
end
$$;

create function public.uips_staff_email_exists(p_email text)
returns boolean language sql stable security definer set search_path = ''
as $$
   select exists(select from uips.staff where school_email = lower(btrim(p_email)) and active)
$$;

revoke all on function public.uips_link_teacher(text,uuid) from public, anon, authenticated;
revoke all on function public.uips_staff_email_exists(text) from public, anon, authenticated;
grant execute on function public.uips_link_teacher(text,uuid) to service_role;
grant execute on function public.uips_staff_email_exists(text) to service_role;

commit;
