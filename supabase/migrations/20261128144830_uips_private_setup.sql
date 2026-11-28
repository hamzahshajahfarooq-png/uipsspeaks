begin;

create table uips.staff_setup_links (
    token_hash bytea primary key check (octet_length(token_hash) = 32),
    user_id uuid not null references uips.staff(user_id),
    expires_at timestamptz not null,
    used_at timestamptz
);
create index staff_setup_links_user on uips.staff_setup_links (user_id) where used_at is null;
alter table uips.staff_setup_links enable row level security;

create function public.uips_issue_setup(p_user uuid,p_hash bytea)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
    perform from uips.staff where user_id=p_user and active for update;
    if not found then return false; end if;
    update uips.staff_setup_links set used_at=now() where user_id=p_user and used_at is null;
    insert into uips.staff_setup_links(token_hash,user_id,expires_at) values(p_hash,p_user,now()+interval '24 hours');
    return true;
end
$$;

create function public.uips_claim_setup(p_hash bytea)
returns uuid language sql volatile security definer set search_path = ''
as $$
    update uips.staff_setup_links link set used_at=clock_timestamp()
    from uips.staff s
    where link.token_hash=p_hash and link.used_at is null and link.expires_at > clock_timestamp()
      and s.user_id=link.user_id and s.active
    returning link.user_id
$$;

create function public.uips_linked_teacher(p_teacher text)
returns uuid language sql stable security definer set search_path = ''
as $$
    select user_id from uips.staff where teacher_id=p_teacher and active and role='teacher'
$$;

revoke all on function public.uips_issue_setup(uuid,bytea) from public,anon,authenticated;
revoke all on function public.uips_claim_setup(bytea) from public,anon,authenticated;
revoke all on function public.uips_linked_teacher(text) from public,anon,authenticated;
grant execute on function public.uips_issue_setup(uuid,bytea) to service_role;
grant execute on function public.uips_claim_setup(bytea) to service_role;
grant execute on function public.uips_linked_teacher(text) to service_role;

commit;
