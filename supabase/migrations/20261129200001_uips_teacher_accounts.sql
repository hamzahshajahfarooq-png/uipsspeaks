begin;
alter table uips.staff_setup_links add column is_temporary_password boolean not null default false;

create function public.uips_teacher_login(p_teacher text,p_user uuid,p_login text)
returns boolean language plpgsql security definer set search_path='' as $$
declare t uips.teacher_roster;
begin
  select * into t from uips.teacher_roster where teacher_id=p_teacher for update;
  if not found or (t.school_email is not null and t.school_email<>p_login) or
    not exists(select from auth.users where id=p_user and lower(email)=p_login)
    or exists(select from uips.staff where teacher_id=p_teacher)
  then return false; end if;
  insert into uips.staff(user_id,teacher_id,full_name,school_email,role)
  values(p_user,t.teacher_id,t.full_name,p_login,'teacher');
  return true;
end
$$;

create function public.uips_teacher_accounts()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
  then return jsonb_build_object('error','forbidden'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',t.teacher_id,'email',t.school_email,
      'login',s.school_email,'status',case when s.user_id is null then 'No Login'
        when u.email_confirmed_at is null or exists(select from uips.staff_setup_links l
          where l.user_id=s.user_id and l.used_at is null and l.is_temporary_password) then 'Setup Pending'
        else 'Active' end)),'[]')
    from uips.teacher_roster t left join uips.staff s on s.teacher_id=t.teacher_id and s.active
    left join auth.users u on u.id=s.user_id);
end
$$;

create function public.uips_issue_teacher_password(p_user uuid,p_hash bytea)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.uips_issue_setup(p_user,p_hash) then return false; end if;
  update uips.staff_setup_links set is_temporary_password=true where token_hash=p_hash;
  return true;
end
$$;

create function public.uips_check_teacher_password(p_hash bytea)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from uips.staff_setup_links l join uips.staff s on s.user_id=l.user_id
    where l.token_hash=p_hash and l.is_temporary_password and l.used_at is null and l.expires_at>now()
      and s.active and s.role='teacher')
$$;

revoke all on function public.uips_teacher_login(text,uuid,text),public.uips_issue_teacher_password(uuid,bytea),
  public.uips_check_teacher_password(bytea) from public,anon,authenticated;
grant execute on function public.uips_teacher_login(text,uuid,text),public.uips_issue_teacher_password(uuid,bytea),
  public.uips_check_teacher_password(bytea) to service_role;
revoke all on function public.uips_teacher_accounts() from public,anon,authenticated;
grant execute on function public.uips_teacher_accounts() to authenticated;
commit;
