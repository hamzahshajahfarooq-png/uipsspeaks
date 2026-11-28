begin;

create function public.uips_staff_roster()
returns jsonb
language sql stable security definer set search_path = ''
as $$
    select coalesce(jsonb_agg(to_jsonb(roster) || jsonb_build_object(
        'window_status', case
            when exams.state = 'closed' or now() >= exams.closes_at then 'Closed'
            when now() < exams.opens_at then 'Scheduled'
            else 'Open' end,
        'marking_teacher', marker.full_name
    ) order by roster.year_label desc, roster.exam_title, roster.grade_label,
        roster.section_label, roster.student_name), '[]'::jsonb)
    from public.uips_staff_exam_roster() roster
    join uips.exams exams on exams.id = roster.exam_id
    left join uips.marks mark on mark.attempt_id = roster.official_attempt_id
    left join uips.staff marker on marker.user_id = mark.marker_id
$$;

revoke all on function public.uips_staff_roster() from public, anon, authenticated;
grant execute on function public.uips_staff_roster() to authenticated;

commit;
