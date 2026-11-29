create or replace function public.uips_teacher_accounts()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from uips.staff where user_id=auth.uid() and active and role='administrator')
  then return jsonb_build_object('error','forbidden'); end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',t.teacher_id,'email',t.school_email,'login',s.school_email,
      'status',case when s.user_id is null then 'No Login'
        when u.email_confirmed_at is null then 'Needs Card'
        else 'Active' end
    )),'[]')
    from uips.teacher_roster t
    left join uips.staff s on s.teacher_id=t.teacher_id and s.active
    left join auth.users u on u.id=s.user_id
  );
end
$$;
